import asyncio
import json
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException

from openbeken_ir_remote.backend import mqtt
from openbeken_ir_remote.backend.models import Transmission, decode_ir
from openbeken_ir_remote.backend.mqtt import Broker


@pytest.mark.parametrize(
    "received, expected",
    [
        (b"IR_NEC 0x7 0x2 0 (32 bits)", "NEC-7-2-0-20"),
        (b"IR_Sony 0x1A 0xE 0 (12 bits)", "SONY-1A-E-0-C"),
        (b"IR_Samsung 0xF0 0x1 0 (32 bits)", "SAMSUNG-F0-1-0-20"),
        (b"IR_RC5 0x0 0x0 0 (13 bits)", "RC5-0-0-0-D"),
    ],
)
def test_received_frame_to_hex_irsend(received, expected):
    assert decode_ir(received).payload() == expected


def test_one_fresh_frame_from_selected_device_only(tmp_path):
    async def scenario():
        broker = Broker(tmp_path / "options.json")
        broker.client = AsyncMock()
        broker.devices = {"IR-01": "online", "IR-02": "online"}
        result = broker.begin("IR-01")
        with pytest.raises(HTTPException) as busy:
            broker.begin("IR-01")
        assert busy.value.status_code == 409
        frame = b"IR_NEC 0xFF 0xAA 0 (32 bits)"
        broker.receive("IR-02/ir/get", frame, False)
        broker.receive("IR-01/ir/get", frame, True)
        broker.receive("IR-01/ir/get", b"IR_NEC 0xFF 0xAA 1 (32 bits)", False)
        broker.receive("IR-01/ir/get", b"IR_NEC 0xFF 0xAA 2 (32 bits)", False)
        broker.receive("IR-01/RESULT", b'{"IrReceived":{}}', False)
        assert not result.done()
        broker.receive("IR-01/ir/get", frame, False)
        broker.receive("IR-01/ir/get", b"IR_NEC 0xEE 0xBB 0 (32 bits)", False)
        tx = Transmission(device="IR-02", code=result.result()["code"])
        await broker.send(tx)
        broker.client.publish.assert_awaited_once_with(
            "cmnd/IR-02/IRSend", "NEC-FF-AA-0-20", qos=0, retain=False, timeout=3
        )
        broker.receive("IR-02/connected", b"offline", False)
        with pytest.raises(HTTPException) as offline:
            await broker.send(tx)
        assert offline.value.status_code == 503
        assert broker.client.publish.await_count == 1

    asyncio.run(scenario())


def test_hashes_and_unsupported_frames_are_not_replayed():
    with pytest.raises(ValueError):
        decode_ir(b"IR_UNKNOWN 0x81AA0000 0")
    with pytest.raises(ValueError):
        decode_ir(b"IR_PulseDistance 0x0 0x0 0 (48 bits)")
    assert decode_ir(b"IR_NEC 0x7 0x2 0 (32 bits); Extra") is None


def raw(timings):
    return json.dumps({"timings": timings, "modulation": 38000}).encode()


def test_proxy_learns_a_whole_press_and_sends_one_non_retained_message(tmp_path, monkeypatch):
    async def scenario():
        broker = Broker(tmp_path / "options.json")
        broker.client = AsyncMock()
        broker.devices = {"IR-01": "online", "IR-02": "online"}
        topic = "IR-01/infrared/recv"
        first = [9000, -4500] + [550, -550] * 32 + [550]
        repeat = [9000, -2250, 550]
        result = broker.begin("IR-01")
        broker.receive(topic, raw(first), True)
        broker.receive("IR-02/infrared/recv", raw(first), False)
        broker.receive(topic, b'{"timings":', False)
        broker.receive(topic, raw(repeat), False)

        # A long initial frame followed by two short repeats 100 ms apart.
        clock = iter([10, 10.1, 10.2, 11, 11.15])
        monkeypatch.setattr(mqtt, "monotonic", lambda: next(clock))
        broker.receive(topic, raw(first), False)
        broker.receive(topic, raw(repeat), False)
        broker.receive(topic, raw(repeat), False)
        learned = await asyncio.wait_for(result, 1)
        broker.end("IR-01")
        expected = first + [-88200] + repeat + [-88200] + repeat
        assert learned["code"] == {"protocol": "RAW", "modulation": 38000, "timings": expected}
        tx = Transmission(device="IR-01", code=learned["code"])
        await broker.send(tx)
        with pytest.raises(HTTPException) as busy:
            await broker.send(tx)
        assert busy.value.status_code == 429
        broker.client.publish.assert_awaited_once()
        args, kwargs = broker.client.publish.await_args
        assert args[0] == "IR-01/infrared/send"
        assert json.loads(args[1]) == {"timings": expected, "modulation": 38000}
        assert not kwargs["retain"] and kwargs["qos"] == 0

    asyncio.run(scenario())


def test_proxy_cancel_offline_and_timeout_do_not_reuse_partial_signals(tmp_path, monkeypatch):
    async def scenario():
        broker = Broker(tmp_path / "options.json")
        broker.client = AsyncMock()
        broker.devices = {"IR-01": "online"}
        frame = raw([1200, -1200, 450, -550, 450, -850, 450])
        cancelled = broker.begin("IR-01")
        broker.receive("IR-01/infrared/recv", frame, False)
        broker.end("IR-01")
        assert cancelled.cancelled()
        pending = broker.begin("IR-01")
        broker.receive("IR-01/infrared/recv", frame, False)
        broker.receive("IR-01/connected", b"offline", False)
        assert "offline" in pending.result()["error"]
        broker.end("IR-01")
        broker.receive("IR-01/connected", b"online", False)
        monkeypatch.setattr(mqtt, "LEARN_SECONDS", 0)
        timed_out = await asyncio.wait_for(broker.begin("IR-01"), 1)
        assert "IR-01/infrared/recv" in timed_out["error"]
        broker.end("IR-01")

    asyncio.run(scenario())


def test_proxy_rejects_bursts_exceeding_the_firmware_mqtt_buffer(tmp_path):
    async def scenario():
        broker = Broker(tmp_path / "options.json")
        broker.client = AsyncMock()
        broker.devices = {"IR-01": "online"}
        result = broker.begin("IR-01")
        frame = raw([500, -500] * 120 + [500])
        broker.receive("IR-01/infrared/recv", frame, False)
        assert not result.done()
        broker.receive("IR-01/infrared/recv", frame, False)
        assert "error" in result.result()
        broker.end("IR-01")

    asyncio.run(scenario())


@pytest.mark.parametrize("timings", [
    [500, 500, 500], [500, -500, "500"], [500, -500, 500, -500],
    [50000, -200000, 50000, -200000, 50000],
])
def test_invalid_raw_codes_cannot_be_sent(timings):
    with pytest.raises(ValueError):
        Transmission(device="IR-01", code={"protocol": "RAW", "timings": timings, "modulation": 38000})
