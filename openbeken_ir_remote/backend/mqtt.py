import asyncio
import json
import logging
import os
import ssl
from collections import deque
from contextlib import suppress
from pathlib import Path
from time import monotonic, time
from urllib.request import ProxyHandler, Request, build_opener

import aiomqtt
from fastapi import HTTPException

from .actions import Discovery, MacroRunner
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
        self.monitors = set()
        self.activity = deque(maxlen=20)
        self.discovery = self.runner = None

    def attach(self, store):
        self.runner = MacroRunner(store, self)
        self.discovery = Discovery(store, self)

    def report(self, direction, device, detail, code=None):
        self.activity.appendleft({"time": time(), "direction": direction, "device": device, "detail": detail})
        for queue in self.monitors:
            if queue.full():
                queue.get_nowait()
            queue.put_nowait({"direction": direction, "device": device, "detail": detail, "code": code})

    async def stop(self):
        if self.runner:
            await self.runner.stop()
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
                    if self.discovery:
                        options["will"] = aiomqtt.Will(self.discovery.availability, "offline", qos=1, retain=True)
                    async with aiomqtt.Client(**options, timeout=6, max_queued_incoming_messages=128) as client:
                        topics = [(f"{topic}/{field}", 0) for topic in self.devices
                                  for field in ("connected", "ir/get", "ir", "infrared/recv")]
                        granted = await client.subscribe(topics)
                        if 128 in granted:
                            raise aiomqtt.MqttError("Subscription denied")
                        sync = None
                        if self.discovery:
                            granted = await client.subscribe([(self.discovery.command + "+", 0),
                                                              ("homeassistant/status", 0)])
                            if 128 in granted:
                                self.discovery.error = "Accesso ai topic Home Assistant negato dal broker."
                            else:
                                sync = asyncio.create_task(self.discovery.run(client))
                        self.client = client
                        self.reason = ""
                        delay = 2
                        log.info("MQTT connesso, dispositivi: %d", len(self.devices))
                        try:
                            async for message in client.messages:
                                topic = str(message.topic)
                                if sync and (topic == "homeassistant/status" or topic.startswith(self.discovery.command)):
                                    await self.discovery.handle(topic, message.payload, message.retain)
                                else:
                                    self.receive(topic, message.payload, message.retain)
                        finally:
                            self.client = None
                            if self.runner:
                                await self.runner.stop()
                            if sync:
                                sync.cancel()
                                await asyncio.gather(sync, return_exceptions=True)
                                with suppress(aiomqtt.MqttError):
                                    await client.publish(self.discovery.availability, "offline", qos=1,
                                                         retain=True, timeout=1)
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
                self.report("MQTT", device, state)
                if state == "offline":
                    self.finish(device, {"error": f"{device} è offline."})
                    if self.runner and device in self.runner.devices:
                        self.runner.task.cancel()
            return
        if retained or field not in ("ir/get", "ir", "infrared/recv"):
            return
        self.devices[device] = "online"
        if self.monitors:
            try:
                code = RawCode.model_validate_json(payload) if field == "infrared/recv" else decode_ir(payload)
                self.report("RX", device, field if code else "Ripetizione o segnale ignorato",
                            code.model_dump() if code else None)
            except ValueError:
                self.report("RX", device, f"{field} · Segnale non riproducibile")
        else:
            self.report("RX", device, field)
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
        if self.runner and device in self.runner.devices and asyncio.current_task() != self.runner.task:
            raise HTTPException(409, f"Macro in corso su {device}.")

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
        code = tx.adjusted(tx.code)
        topic, delay = f"cmnd/{tx.device}/IRSend", 0.13 * (1 + tx.repeats)
        if isinstance(code, RawCode):
            topic = f"{tx.device}/infrared/send"
            delay = max(0.13, code.duration_us / 1_000_000 + 0.02)
            payload = code.payload()
        else:
            payload = code.payload(tx.repeats)
        self.busy_until[tx.device] = now + delay
        try:
            await self.client.publish(topic, payload, qos=0, retain=False, timeout=3)
            self.report("TX", tx.device, f"{topic} · MQTT" + (f" · +{tx.repeats}" if tx.repeats else ""),
                        code.model_dump())
        except aiomqtt.MqttError as exc:
            self.report("TX", tx.device, "Invio MQTT non riuscito")
            raise HTTPException(503, "Invio MQTT non riuscito.") from exc
