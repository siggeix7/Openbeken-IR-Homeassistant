import asyncio
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException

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
