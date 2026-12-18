"""Use the same validated send path for macros, the editor and MQTT buttons."""

import asyncio
import json
import logging
from time import monotonic

import aiomqtt
from fastapi import HTTPException

from .models import Transmission

log = logging.getLogger("uvicorn.error")


class MacroRunner:
    def __init__(self, store, broker):
        self.store = store
        self.broker = broker
        self.task = None
        self.devices = set()
        self.status = None

    def start(self, uid, action=None):
        if self.task:
            raise HTTPException(409, "Una macro è già in corso.")
        macro = next((m for m in self.store.macros() if m["id"] == uid), None)
        if action:
            self.store.check_activity(action, macro_id=uid)
            self.store.require_current(macro and macro["revision"], action.revision)
        if not macro:
            raise HTTPException(404, "Macro non trovata.")
        # Resolve the entire sequence before emitting anything. A later edit
        # cannot switch the targets of an already running sequence.
        steps = self.store.resolve(macro["steps"], action)
        devices = {tx.device for tx, _ in steps}
        for device in devices:
            self.broker.check(device)
        self.devices = devices
        self.status = {"name": macro["name"], "step": 0, "total": len(steps), "state": "running",
                       "devices": sorted(devices)}
        self.task = asyncio.create_task(self._run(steps))
        self.task.add_done_callback(self._finished)

    def _finished(self, task):
        self.devices.clear()
        self.task = None
        if task.cancelled():
            self.status["state"] = "stopped"
        elif error := task.exception():
            self.status.update(state="error", error=error.detail if isinstance(error, HTTPException)
                               else "Invio interrotto.")
        else:
            self.status["state"] = "done"

    async def _run(self, steps):
        for index, (tx, delay) in enumerate(steps, start=1):
            wait = self.broker.busy_until.get(tx.device, 0) - monotonic()
            if wait > 0:
                await asyncio.sleep(wait)
            self.status["step"] = index
            await self.broker.send(tx)
            if index < len(steps) and delay:
                await asyncio.sleep(delay)

    async def stop(self):
        if self.task:
            self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)


class Discovery:
    """Retain only discovery metadata. Never put IR payloads in the catalog."""

    def __init__(self, store, broker):
        self.store = store
        self.broker = broker
        self.prefix = store.instance
        self.availability = f"{self.prefix}/status"
        self.command = f"{self.prefix}/press/"
        self.changed = asyncio.Event()
        self.error = ""
        self.force = True
        self.sent = {}
        self.targets = {}

    def refresh(self, force=False):
        self.force |= force
        self.changed.set()

    def _catalog(self):
        configs, targets = {}, {}

        def add(group, title, key, name, target):
            object_id = f"{group}_{key}"
            configs[object_id] = json.dumps({
                "name": name, "unique_id": f"{self.prefix}_{object_id}",
                "device": {"identifiers": [f"{self.prefix}_{group}"], "name": title,
                           "manufacturer": "OpenBeken", "model": "IR Remote"},
                "command_topic": self.command + object_id, "payload_press": "PRESS",
                "availability_topic": self.availability, "retain": False, "icon": "mdi:remote",
            })
            targets[object_id] = target

        for remote in self.store.remotes():
            for key in remote["buttons"]:
                if key.get("expose") and key.get("code"):
                    add(remote["id"], remote["name"], key["id"], key["name"],
                        Transmission(device=remote["device"], **key))
        for macro in self.store.macros():
            if macro["expose"]:
                add("macro", "OpenBeken IR · Macro", macro["id"], macro["name"], macro["id"])
        self.targets = targets
        return configs

    async def sync(self, client):
        configs = self._catalog()
        force, self.force = self.force, False
        known = self.store.published()
        for uid in known | configs.keys():
            payload = configs.get(uid, "")
            if payload and not force and self.sent.get(uid) == payload:
                continue
            if uid not in known:
                self.store.track(uid, True)
            topic = f"homeassistant/button/{self.prefix}/{uid}/config"
            await client.publish(topic, payload, qos=1, retain=True)
            if payload:
                self.sent[uid] = payload
            else:
                self.store.track(uid, False)
                self.sent.pop(uid, None)

    async def run(self, client):
        self.refresh(force=True)
        while True:
            await self.changed.wait()
            self.changed.clear()
            try:
                await self.sync(client)
                await client.publish(self.availability, "online", qos=1, retain=True)
                self.error = ""
            except aiomqtt.MqttError:
                self.error = "Pubblicazione entità non riuscita. Controlla i permessi MQTT."
                await asyncio.sleep(15)
                self.refresh(force=True)

    async def handle(self, topic, payload, retained):
        if topic == "homeassistant/status":
            if payload == b"online":
                self.refresh(force=True)
            return
        if retained or payload != b"PRESS" or not topic.startswith(self.command):
            return
        if self.changed.is_set():
            self._catalog()
        target = self.targets.get(topic.removeprefix(self.command))
        try:
            if isinstance(target, Transmission):
                await self.broker.send(target)
            elif target:
                self.broker.runner.start(target)
        except HTTPException as exc:
            log.warning("Comando Home Assistant: %s", exc.detail)
            self.broker.report("HA", "Home Assistant", exc.detail)
