import asyncio
import json
import logging
import os
import ssl
import time
from contextlib import suppress
from pathlib import Path
from urllib.request import ProxyHandler, Request, build_opener

import aiomqtt
from fastapi import HTTPException

from .models import Transmission, decode_ir

log = logging.getLogger("uvicorn.error")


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


class Broker:
    """One MQTT session, with at most one waiting learner per physical receiver."""

    def __init__(self, path: Path):
        self.path = path
        self.task = None
        self.client = None
        self.devices = {}
        self.waiting: dict[str, asyncio.Future] = {}
        self.last_sent = {}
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
                                  for field in ("connected", "ir/get", "ir")]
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
        future = self.waiting.get(device)
        if future and not future.done():
            future.set_result(result)

    def receive(self, topic, payload, retained):
        device, _, field = topic.partition("/")
        if device not in self.devices or not payload or len(payload) > 256:
            return
        if field == "connected":
            state = payload.decode("ascii", errors="ignore").strip().lower()
            if state in ("online", "offline"):
                self.devices[device] = state
                if state == "offline":
                    self.finish(device, {"error": f"{device} è offline."})
            return
        if retained or field not in ("ir/get", "ir"):
            return
        self.devices[device] = "online"
        if device in self.waiting:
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
        future = asyncio.get_running_loop().create_future()
        self.waiting[device] = future
        return future

    async def send(self, tx: Transmission):
        self.check(tx.device)
        now = time.monotonic()
        if now - self.last_sent.get(tx.device, 0) < 0.13:
            raise HTTPException(429, "Attendi un istante prima del prossimo comando.")
        self.last_sent[tx.device] = now
        try:
            await self.client.publish(f"cmnd/{tx.device}/IRSend", tx.code.payload(),
                                      qos=0, retain=False, timeout=3)
        except aiomqtt.MqttError as exc:
            raise HTTPException(503, "Invio MQTT non riuscito.") from exc
