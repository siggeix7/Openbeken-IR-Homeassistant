import asyncio
import io
import json
import sqlite3
from unittest.mock import AsyncMock
from zipfile import ZipFile

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from PIL import Image

from openbeken_ir_remote.backend.app import create_app
from openbeken_ir_remote.backend.models import Macro, Remote, Transmission
from openbeken_ir_remote.backend.mqtt import Broker
from openbeken_ir_remote.backend.store import Store

NEC = {"protocol": "NEC", "bits": 32, "address": 7, "command": 11}
FRAME = [1200, -1200, 450, -550, 450, -850, 450]
RAW = {"protocol": "RAW", "modulation": 38000, "timings": FRAME + [-9000] + FRAME}


def key(code, **options):
    return dict(name="Luce", x=.2, y=.1, w=.1, h=.1, code=code, **options)


def photo():
    file = io.BytesIO()
    Image.new("RGB", (320, 480), "orange").save(file, format="JPEG")
    return file.getvalue()


def test_upgrade_assigns_stable_ids_without_changing_original_data(tmp_path):
    path = tmp_path / "remotes.sqlite"
    original = [key(RAW), key(NEC)]
    with sqlite3.connect(path) as db:
        db.execute("CREATE TABLE devices (topic TEXT PRIMARY KEY)")
        db.execute("INSERT INTO devices VALUES ('Camera')")
        db.execute("CREATE TABLE remotes (id TEXT PRIMARY KEY, name TEXT, device TEXT, "
                   "revision INTEGER, buttons TEXT, photo BLOB, thumb BLOB)")
        db.execute("INSERT INTO remotes VALUES (?,?,?,?,?,?,?)",
                   ("a" * 32, "TV", "Camera", 8, json.dumps(original), b"jpeg", b"thumb"))
    store = Store(path)
    remote, = store.remotes()
    ids = [b.pop("id") for b in remote["buttons"]]
    assert ids[0] != ids[1] and remote["buttons"] == original
    store.db.close()
    store = Store(path)
    current, = store.remotes()
    assert [b["id"] for b in current["buttons"]] == ids
    assert current["revision"] == 8 and store.devices() == ["Camera"]
    assert store.image(current["id"], False) == b"jpeg"
    assert store.image(current["id"], True) == b"thumb"
    store.db.close()


def test_backup_restore_and_portable_import(tmp_path, monkeypatch):
    monkeypatch.delenv("SUPERVISOR_TOKEN", raising=False)
    (tmp_path / "options.json").write_text('{"mqtt_password":"private-credential"}')
    with TestClient(create_app(tmp_path, peer="testclient")) as client:
        rid = client.post("/api/remotes?name=Lampada&device=IR-01", content=photo()).json()["id"]
        url = f"/api/remotes/{rid}"
        image = client.get(url + "/image").content
        layout = {"name": "Lampada", "device": "IR-01", "revision": 1,
                  "buttons": [key(RAW, favorite=True, expose=True, gap_ms=22, repeats=1, color="#aabbcc")]}
        assert client.put(url, json=layout).status_code == 204
        original, = client.get("/api/remotes").json()
        button_id = original["buttons"][0]["id"]
        macro = {"name": "Sera", "expose": True, "steps": [{"remote_id": rid, "button_id": button_id}]}
        mid = client.post("/api/macros", json=macro).json()["id"]
        assert client.delete(url + "?revision=2").status_code == 409
        assert client.put(url, json={**layout, "revision": 2, "buttons": []}).status_code == 409
        backup = client.get("/api/archive").content
        single = client.get("/api/archive?uid=" + rid).content
        assert b"private-credential" not in backup
        assert b"Sera" not in single
        assert client.post("/api/devices", json={"device": "IR-02"}).status_code == 204
        assert client.post("/api/archive?mode=import&device=IR-02", content=single).status_code == 204
        copy, kept = client.get("/api/remotes").json()
        assert kept == original and copy["id"] != rid and copy["device"] == "IR-02"
        copied_key, = copy["buttons"]
        assert copied_key["code"] == RAW and copied_key["id"] != button_id
        assert not copied_key["expose"] and not copied_key["favorite"]
        assert client.get(f"/api/remotes/{copy['id']}/image").content == image

        # A partial archive and broken references must never erase the library.
        bad = io.BytesIO()
        with ZipFile(io.BytesIO(backup)) as source, ZipFile(bad, "w") as dest:
            data = json.loads(source.read("manifest.json"))
            data["macros"][0]["steps"][0]["button_id"] = "0" * 32
            dest.writestr("manifest.json", json.dumps(data))
            dest.writestr(f"{rid}.jpg", image)
        for invalid in [single, backup[:-20], bad.getvalue()]:
            assert client.post("/api/archive?mode=restore", content=invalid).status_code == 400
            assert client.get("/api/remotes").json() == [copy, original]
        assert client.delete(f"/api/macros/{mid}?revision=1").status_code == 204
        assert client.delete(url + "?revision=2").status_code == 204
        assert client.post("/api/archive?mode=restore", content=backup).status_code == 204
        restored, = client.get("/api/remotes").json()
        assert restored["buttons"] == original["buttons"]
        assert client.put(url, json={k: v for k, v in original.items() if k != "id"}).status_code == 409
        assert client.get(url + "/image").content == image
        assert client.get("/api/macros").json()[0]["id"] == mid
        assert client.get("/api/status").json()["devices"] == {"IR-01": "unknown"}
        assert "private-credential" in (tmp_path / "options.json").read_text()


def test_virtual_and_photo_library_round_trip(tmp_path, monkeypatch):
    monkeypatch.delenv("SUPERVISOR_TOKEN", raising=False)
    app = create_app(tmp_path, peer="testclient")
    with TestClient(app) as client:
        tv = client.post("/api/remotes?name=TV&device=IR-01", content=photo()).json()["id"]
        jpeg = client.get(f"/api/remotes/{tv}/image").content
        layout = {"name": "Stereo", "device": "IR-01", "revision": 1,
                  "display": {"room": "Studio", "icon": "amp", "alias": "Hi-Fi", "category": "Audio"},
                  "buttons": [key(NEC, favorite=True, repeat=True, group="Volume", icon="plus"),
                              key(RAW, span=2, column=2, tall=True, confirm=True, alias="CD", expose=True),
                              key(None)]}
        uid = client.post("/api/virtual", json=layout).json()["id"]
        url = f"/api/remotes/{uid}"
        remote = client.get(url).json()
        assert remote["display"]["virtual"] and remote["display"]["room"] == "Studio"
        assert client.get(url + "/image").status_code == 404
        summary, _ = client.get("/api/remotes?summary=true").json()
        assert summary["count"] == 3 and summary["ready"] == 2
        assert summary["favorites"] == remote["buttons"][:1] and "buttons" not in summary
        assert "timings" not in json.dumps(summary)
        # A stale or incomplete editor must never convert a photo into a virtual remote or vice versa.
        assert client.put(url, json=layout).status_code == 409
        body = {k: v for k, v in remote.items() if k != "id"}
        assert client.put(f"/api/remotes/{tv}", json=body).status_code == 409
        body["buttons"].reverse()
        assert client.put(url, json=body).status_code == 204
        macro = {"name": "Musica", "steps": [{"remote_id": uid, "button_id": body["buttons"][1]["id"]}]}
        assert client.post("/api/macros", json=macro).status_code == 201
        backup = client.get("/api/archive").content
        single = client.get("/api/archive?uid=" + uid).content
        with ZipFile(io.BytesIO(backup)) as archive:
            assert set(archive.namelist()) == {"manifest.json", f"{tv}.jpg"}
        duplicate = client.post(url + "/duplicate").json()["id"]
        assert client.post("/api/archive?mode=import&device=IR-01", content=single).status_code == 204
        imported, copy, *_ = client.get("/api/remotes").json()
        assert copy["id"] == duplicate
        for item in (imported, copy):
            assert item["display"] == body["display"] and item["buttons"][1]["code"] == RAW
            assert not item["buttons"][1]["expose"] and not item["buttons"][2]["favorite"]
        assert client.post("/api/archive?mode=restore", content=backup).status_code == 204
    with TestClient(app) as client:
        restored, _ = client.get("/api/remotes").json()
        assert restored["buttons"] == body["buttons"] and restored["display"] == body["display"]
        assert client.get(f"/api/remotes/{tv}/image").content == jpeg
        assert client.get("/api/macros").json()[0]["steps"][0]["button_id"] == body["buttons"][1]["id"]


def test_bad_command_grid_rejected_before_creation(tmp_path, monkeypatch):
    monkeypatch.delenv("SUPERVISOR_TOKEN", raising=False)
    with TestClient(create_app(tmp_path, peer="testclient")) as client:
        for invalid in [{"column": 3, "span": 2}, {"span": 0}, {"icon": "../file"}]:
            layout = {"name": "TV", "device": "IR-01", "revision": 1, "buttons": [key(NEC, **invalid)]}
            assert client.post("/api/virtual", json=layout).status_code == 422
        assert not client.get("/api/remotes").json()


def test_stale_pages_cannot_send_keys_tests_or_macros(tmp_path, monkeypatch):
    monkeypatch.delenv("SUPERVISOR_TOKEN", raising=False)
    send = AsyncMock()
    monkeypatch.setattr(Broker, "send", send)
    with TestClient(create_app(tmp_path, peer="testclient")) as client:
        body = {"name": "TV", "device": "IR-01", "revision": 1, "buttons": [key(NEC)]}
        uid = client.post("/api/virtual", json=body).json()["id"]
        url = f"/api/remotes/{uid}"
        layout = client.get(url).json()
        layout.pop("id")
        button = layout["buttons"][0]
        ref = {"remote_id": uid, "button_id": button["id"]}
        action = {**ref, "revision": 1}
        macro = client.post("/api/macros", json={"name": "Cinema", "steps": [ref]}).json()["id"]
        start = f"/api/macros/{macro}/run"
        # A stale 0.4.0 tab must not be able to submit an old packet directly.
        packet = {"device": "IR-01", "code": NEC}
        assert client.post("/api/send", json=packet).status_code == 422
        assert client.post("/api/send", json={**action, "code": RAW}).status_code == 204
        assert send.await_args.args[0].code.model_dump() == NEC
        send.reset_mock()
        button.update(confirm=True, code=RAW)
        assert client.put(url, json=layout).status_code == 204
        assert client.post("/api/send", json=action).status_code == 412
        assert client.post("/api/test", json={**action, **packet}).status_code == 412
        assert client.post(start, json={"revision": 1, "remotes": {uid: 1}}).status_code == 412
        assert client.post(start, json={"revision": 1, "remotes": {uid: 2}}).status_code == 409
        assert client.post(start, json={"revision": 2, "remotes": {uid: 2}}).status_code == 412
        assert client.post("/api/send", json={**action, "revision": 2}).status_code == 409
        send.assert_not_awaited()
        assert client.post("/api/send", json={**action, "revision": 2, "confirmed": True}).status_code == 204
        assert send.await_args.args[0].code.model_dump() == RAW


def test_activities_keep_references_and_survive_restore(tmp_path, monkeypatch):
    monkeypatch.delenv("SUPERVISOR_TOKEN", raising=False)
    app = create_app(tmp_path, peer="testclient")
    with TestClient(app) as client:
        for name in ("TV", "Audio"):
            client.post("/api/virtual", json={"name": name, "device": "IR-01", "revision": 1,
                                              "buttons": [key(NEC), key(None)]}).raise_for_status()
        audio, tv = client.get("/api/remotes").json()
        refs = [{"remote_id": r["id"], "button_id": r["buttons"][0]["id"]} for r in (tv, audio)]
        mid = client.post("/api/macros", json={"name": "Film", "steps": refs[:1]}).json()["id"]
        old = client.get("/api/archive").content
        controls = [dict(refs[0], slot="ok"), dict(refs[1], slot="plus")]
        activity = {"name": "Cinema", "room": "Sala", "kind": "cinema", "controls": controls, "macro_id": mid}
        path = "/api/activities"
        assert client.post(path, json={**activity, "controls": controls * 2}).status_code == 422
        controls[1]["button_id"] = audio["buttons"][1]["id"]
        assert client.post(path, json=activity).status_code == 409
        controls[1]["button_id"] = refs[1]["button_id"]
        uid = client.post(path, json=activity).json()["id"]
        backup = client.get("/api/archive").content
        unrelated = client.post("/api/macros", json={"name": "Altro", "steps": refs[1:]}).json()["id"]
        action = {"revision": 1, "activity_id": uid, "activity_revision": 1, "remotes": {audio["id"]: 1}}
        assert client.post(f"/api/macros/{unrelated}/run", json=action).status_code == 409
        assert client.delete(f"/api/macros/{mid}?revision=1").status_code == 409
        assert client.delete(f"/api/remotes/{audio['id']}?revision=1").status_code == 409
        assert client.put(f"{path}/{uid}", json=activity).status_code == 204
        assert client.put(f"{path}/{uid}", json=activity).status_code == 409
        assert client.post("/api/send", json={**refs[0], "revision": 1, "activity_id": uid,
                                             "activity_revision": 1}).status_code == 412
        bad = io.BytesIO()
        with ZipFile(io.BytesIO(backup)) as src, ZipFile(bad, "w") as dest:
            data = json.loads(src.read("manifest.json"))
            data["activities"][0]["controls"][1]["button_id"] = "0" * 32
            dest.writestr("manifest.json", json.dumps(data))
        assert client.post("/api/archive?mode=restore", content=bad.getvalue()).status_code == 400
        assert client.get(path).json()[0]["revision"] == 2
        assert client.post("/api/archive?mode=restore", content=old).status_code == 204
        assert client.get(path).json() == []
        assert client.post("/api/archive?mode=restore", content=backup).status_code == 204
    with TestClient(app) as client:
        restored, = client.get(path).json()
        revision = restored.pop("revision")
        assert restored == {**activity, "id": uid}
        assert client.delete(f"{path}/{uid}?revision=2").status_code == 409
        assert client.delete(f"{path}/{uid}?revision={revision}").status_code == 204


def test_draft_recovery_does_not_replace_newer_layout(tmp_path, monkeypatch):
    monkeypatch.delenv("SUPERVISOR_TOKEN", raising=False)
    with TestClient(create_app(tmp_path, peer="testclient")) as client:
        uid = client.post("/api/remotes?name=TV&device=IR-01", content=photo()).json()["id"]
        path = f"/api/remotes/{uid}"
        saved = {"name": "TV", "device": "IR-01", "revision": 1, "display": {"alias": "Smart TV"},
                 "buttons": [key(NEC, favorite=True, expose=True)]}
        assert client.put(path, json=saved).status_code == 204
        current = client.get(path).json()
        saved["buttons"][0].update(code=RAW, id=current["buttons"][0]["id"])
        result = client.post(path + "/recover", json=saved)
        copy, kept = client.get("/api/remotes").json()
        assert kept == current and copy["id"] == result.json()["id"] != uid
        assert copy["display"]["alias"] != current["display"]["alias"]
        assert client.get(f"/api/remotes/{copy['id']}/image").content == client.get(path + "/image").content
        recovered, = copy["buttons"]
        assert recovered["id"] != current["buttons"][0]["id"] and recovered["code"] == RAW
        assert not recovered["favorite"] and not recovered["expose"]


def test_playback_validates_the_expanded_packet():
    tx = Transmission(device="IR-01", code=RAW, gap_ms=25, repeats=1)
    assert tx.adjusted(tx.code).timings == FRAME + ([-25000] + FRAME) * 3
    assert tx.code.timings == RAW["timings"]
    with pytest.raises(ValueError):
        Transmission(device="IR-01", code=RAW, gap_ms=200, repeats=1)
    with pytest.raises(ValueError):
        Transmission(device="IR-01", code=NEC, repeats=5)


def setup_actions(path):
    store = Store(path / "data.sqlite")
    store.add_device("IR-02")
    steps = []
    for device, code in (("IR-01", NEC), ("IR-02", RAW)):
        rid = store.create(device, device, photo(), photo())
        remote = Remote(name=device, device=device, revision=1,
                        buttons=[key(code, expose=True, repeats=1)])
        store.update(rid, remote)
        steps.append({"remote_id": rid, "button_id": remote.buttons[0].id})
    broker = Broker(path / "options.json")
    broker.attach(store)
    broker.client = AsyncMock()
    broker.devices = dict.fromkeys(store.devices(), "online")
    return store, broker, steps


def test_discovery_press_rename_and_cleanup_across_restart(tmp_path):
    async def scenario():
        store, broker, steps = setup_actions(tmp_path)
        discovery = broker.discovery
        await discovery.sync(broker.client)
        records = broker.client.publish.await_args_list
        assert len(records) == 2 and all(r.kwargs["retain"] for r in records)
        topic, config = next(call.args for call in records if steps[0]["button_id"] in call.args[0])
        config = json.loads(config)
        assert topic.startswith("homeassistant/button/") and not config["retain"]
        assert config["payload_press"] == "PRESS"
        broker.client.publish.reset_mock()
        await discovery.handle(config["command_topic"], b"PRESS", True)
        await discovery.handle(config["command_topic"], b"other", False)
        broker.client.publish.assert_not_called()
        events = asyncio.Queue()
        broker.monitors.add(events)
        await discovery.handle(config["command_topic"], b"PRESS", False)
        broker.client.publish.assert_awaited_once_with("cmnd/IR-01/IRSend", "NEC-7-B-1-20",
                                                       qos=0, retain=False, timeout=3)
        assert events.get_nowait()["direction"] == "TX"
        broker.receive("IR-02/infrared/recv", json.dumps(RAW).encode(), False)
        assert events.get_nowait()["code"] == RAW
        remote = store.remotes()[-1]
        rid = remote.pop("id")
        remote["buttons"][0]["name"] = "Accendi"
        store.update(rid, Remote(**remote))
        await discovery.sync(broker.client)
        new_topic, changed = broker.client.publish.await_args.args
        assert new_topic == topic and json.loads(changed)["unique_id"] == config["unique_id"]
        assert json.loads(changed)["name"] == "Accendi"
        store.delete(rid, 3)
        store.db.close()
        reopened = Store(tmp_path / "data.sqlite")
        broker.attach(reopened)
        await broker.discovery.sync(broker.client)
        broker.client.publish.assert_any_await(topic, "", qos=1, retain=True)
        assert len(reopened.published()) == 1
        reopened.db.close()

    asyncio.run(scenario())


def test_macro_checks_all_devices_and_cancels_pending_steps(tmp_path):
    async def scenario():
        store, broker, steps = setup_actions(tmp_path)
        macro = Macro(name="Cinema", steps=steps, expose=True)
        mid = store.save_macro(macro)
        broker.devices["IR-02"] = "offline"
        with pytest.raises(HTTPException):
            broker.runner.start(mid)
        broker.client.publish.assert_not_called()
        broker.devices["IR-02"] = "online"
        await broker.discovery.sync(broker.client)
        config = next(json.loads(call.args[1]) for call in broker.client.publish.await_args_list
                      if mid in call.args[0])
        broker.client.publish.reset_mock()
        await broker.discovery.handle(config["command_topic"], b"PRESS", False)
        with pytest.raises(HTTPException):
            broker.begin("IR-02")
        await broker.runner.task
        assert [c.args[0] for c in broker.client.publish.await_args_list] == [
            "cmnd/IR-01/IRSend", "IR-02/infrared/send"]
        assert broker.runner.status["state"] == "done"
        macro.steps[0].delay_ms = 5000
        store.save_macro(macro, mid)
        broker.client.publish.reset_mock()
        sent = asyncio.Event()
        broker.client.publish.side_effect = lambda *a, **k: sent.set()
        broker.runner.start(mid)
        await asyncio.wait_for(sent.wait(), 1)
        await broker.runner.stop()
        assert broker.client.publish.await_count == 1 and broker.runner.status["state"] == "stopped"
        store.db.close()

    asyncio.run(scenario())
