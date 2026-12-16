import asyncio
import json
import logging
import os
import ssl
from contextlib import suppress
from pathlib import Path
from time import monotonic
from urllib.request import ProxyHandler, Request, build_opener

import aiomqtt
from fastapi import HTTPException

from .models import RawCode, Transmission, decode_ir

log = logging.getLogger("uvicorn.error")
LEARN_SECONDS = 20
BURST_SILENCE = 0.16


def connection_options(path: Path):
    options = json.loads(path.read_text()) if path.exists() else {}
    if options.get("mqtt_host"):
        config = {k.removeprefix("mqtt_"): v for k, v in options.items()}
    else:
        token = os.environ.get("SUPERVISOR_TOKEN")
        if not token:
            return None
        request = Request("http://supervisor/services/mqtt", headers={"Authorization": f"Bearer {token}"})
        with build_opener(ProxyHandler({})).open(request, timeout=5) as response:
            config = json.load(response)["data"]
    if not config or not config.get("host"):
        return None
    return {
        "hostname": config["host"],
        "port": int(config.get("port", 1883)),
        "username": config.get("username") or None,
        "password": config.get("password") or None,
        "tls_context": ssl.create_default_context() if config.get("tls") or config.get("ssl") else None,
    }


class Capture:
    """Keep the short burst from one press together, including its silent gaps."""

    def __init__(self, device):
        self.loop = asyncio.get_running_loop()
        self.result = self.loop.create_future()
        self.raw: RawCode | None = None
        self.last_frame = 0
        # The deadline applies to the first frame. A press near the end of
        # the countdown must still have time to deliver its remaining frames.
        self.timer = self.loop.call_later(LEARN_SECONDS, self.finish, {
            "error": f"Nessun segnale ricevuto. Verifica {device}/infrared/recv (IR_Proxy) "
                     f"o {device}/ir/get (IR con flag 14)."
        })

    def close(self):
        self.timer.cancel()
        self.result.cancel()

    def finish(self, message):
        self.timer.cancel()
        if not self.result.done():
            self.result.set_result(message)

    def receive_raw(self, payload):
        now = monotonic()
        try:
            data = json.loads(payload)
        except (ValueError, RecursionError):
            return
        timings = data.get("timings") if isinstance(data, dict) else None
        # Ignore isolated noise and short repeat frames without a leading code.
        if not isinstance(timings, list) or len(timings) < (3 if self.raw else 7):
            return
        try:
            frame = RawCode.model_validate(data)
            if self.raw:
                # IR_Proxy reports frames after they end, without timestamps.
                # Estimate the gap, allowing for MQTT jitter and the firmware's
                # minimum 8 ms of silence between frames (50 µs sampling).
                gap_us = round((now - self.last_frame) * 1_000_000) - frame.duration_us
                gap_us = max(8000, round(gap_us / 50) * 50)
                frame = RawCode(
                    modulation=frame.modulation,
                    timings=[*self.raw.timings, -gap_us, *frame.timings],
                )
        except ValueError:
            self.finish({"error": "Impulsi non validi o troppo lunghi per IR_Proxy. Premi brevemente e riprova."})
            return
        self.timer.cancel()
        self.raw = frame
        self.last_frame = now
        self.timer = self.loop.call_later(BURST_SILENCE, self.finish, {"code": frame.model_dump()})


class Broker:
    """One MQTT session, with at most one waiting learner per physical receiver."""

    def __init__(self, path: Path):
        self.path = path
        self.task = None
        self.client = None
        self.devices = {}
        self.waiting: dict[str, Capture] = {}
        self.busy_until = {}
        self.reason = "Connessione in corso…"

    async def stop(self):
        if self.task:
            self.task.cancel()
            with suppress(asyncio.CancelledError):
                await self.task

    async def start(self, topics):
        await self.stop()
        self.devices = dict.fromkeys(topics, "unknown")
        self.task = asyncio.create_task(self.run())

    async def run(self):
        delay = 2
        while True:
            try:
                options = await asyncio.to_thread(connection_options, self.path)
                if options is None:
                    self.reason = "Configura un broker MQTT nelle opzioni dell’app o avvia Mosquitto."
                else:
                    async with aiomqtt.Client(**options, timeout=6, max_queued_incoming_messages=128) as client:
                        topics = [(f"{topic}/{field}", 0) for topic in self.devices
                                  for field in ("connected", "ir/get", "ir", "infrared/recv")]
                        granted = await client.subscribe(topics)
                        if 128 in granted:
                            raise aiomqtt.MqttError("Subscription denied")
                        self.client = client
                        self.reason = ""
                        delay = 2
                        log.info("MQTT connesso, dispositivi: %d", len(self.devices))
                        async for message in client.messages:
                            self.receive(str(message.topic), message.payload, message.retain)
            except (OSError, KeyError, ValueError, aiomqtt.MqttError) as exc:
                self.reason = "Controlla il servizio MQTT e le opzioni del broker. Riprovo automaticamente."
                log.warning("MQTT non disponibile (%s), nuovo tentativo tra %ds", type(exc).__name__, delay)
            finally:
                self.client = None
                for device in self.devices:
                    self.devices[device] = "unknown"
                    self.finish(device, {"error": "Connessione MQTT interrotta. Riprova."})
            await asyncio.sleep(delay)
            delay = min(30, delay * 2)

    def finish(self, device, result):
        if device in self.waiting:
            self.waiting[device].finish(result)

    def end(self, device):
        self.waiting.pop(device).close()

    def receive(self, topic, payload, retained):
        device, _, field = topic.partition("/")
        limit = 4096 if field == "infrared/recv" else 256
        if device not in self.devices or not payload or len(payload) > limit:
            return
        if field == "connected":
            state = payload.decode("ascii", errors="ignore").strip().lower()
            if state in ("online", "offline"):
                self.devices[device] = state
                if state == "offline":
                    self.finish(device, {"error": f"{device} è offline."})
            return
        if retained or field not in ("ir/get", "ir", "infrared/recv"):
            return
        self.devices[device] = "online"
        capture = self.waiting.get(device)
        if not capture or capture.result.done():
            return
        if field == "infrared/recv":
            capture.receive_raw(payload)
        elif capture.raw is None:
            try:
                code = decode_ir(payload)
                if code:
                    self.finish(device, {"code": code.model_dump()})
            except ValueError as exc:
                self.finish(device, {"error": str(exc)})

    def check(self, device):
        if device not in self.devices:
            raise HTTPException(404, "Dispositivo non presente.")
        if self.client is None:
            raise HTTPException(503, self.reason or "MQTT disconnesso.")
        if self.devices[device] == "offline":
            raise HTTPException(503, f"{device} è offline.")
        if device in self.waiting:
            raise HTTPException(409, f"Apprendimento già in corso su {device}.")

    def begin(self, device):
        self.check(device)
        capture = Capture(device)
        self.waiting[device] = capture
        return capture.result

    async def send(self, tx: Transmission):
        self.check(tx.device)
        now = monotonic()
        if now < self.busy_until.get(tx.device, 0):
            raise HTTPException(429, "Attendi un istante prima del prossimo comando.")
        topic, delay = f"cmnd/{tx.device}/IRSend", 0.13
        if isinstance(tx.code, RawCode):
            topic = f"{tx.device}/infrared/send"
            delay = max(delay, tx.code.duration_us / 1_000_000 + 0.02)
        self.busy_until[tx.device] = now + delay
        try:
            await self.client.publish(topic, tx.code.payload(), qos=0, retain=False, timeout=3)
        except aiomqtt.MqttError as exc:
            raise HTTPException(503, "Invio MQTT non riuscito.") from exc
