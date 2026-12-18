"""Portable remotes and full library backups. Never archive broker credentials."""

import io
import json
from tempfile import SpooledTemporaryFile
from time import time_ns
from typing import Literal
from zipfile import ZIP_STORED, BadZipFile, ZipFile

from fastapi import HTTPException
from PIL import Image
from pydantic import BaseModel, Field

from . import images
from .models import Activity, Id, Macro, Remote, Topic, new_id

LIMIT = 128 * 1024 * 1024
MANIFEST_LIMIT = 12 * 1024 * 1024
TOO_LARGE = "Archivio troppo grande. Esporta i telecomandi singolarmente (limite 128 MB)."


class SavedRemote(Remote):
    id: Id


class SavedMacro(Macro):
    id: Id


class SavedActivity(Activity):
    id: Id


class Library(BaseModel):
    format: Literal["openbeken-ir/1"]
    kind: Literal["remote", "backup"]
    devices: list[Topic] = Field(min_length=1)
    remotes: list[SavedRemote]
    macros: list[SavedMacro]
    activities: list[SavedActivity] = Field(default_factory=list)


def export(store, uid=None):
    remotes = [r for r in store.remotes() if uid is None or r["id"] == uid]
    if uid and not remotes:
        raise HTTPException(404, "Telecomando non trovato.")
    if uid:
        for key in remotes[0]["buttons"]:
            key.update(expose=False, favorite=False)
    data = json.dumps({
        "format": "openbeken-ir/1", "kind": "remote" if uid else "backup",
        "devices": [remotes[0]["device"]] if uid else store.devices(),
        "remotes": remotes, "macros": [] if uid else store.macros(),
        "activities": [] if uid else store.activities(),
    }, ensure_ascii=False, separators=(",", ":")).encode()
    if len(data) > MANIFEST_LIMIT:
        raise HTTPException(413, TOO_LARGE)
    file = SpooledTemporaryFile(max_size=4 * 1024 * 1024)  # noqa: SIM115 - streamed by the HTTP response
    try:
        with ZipFile(file, "w") as archive:
            archive.writestr("manifest.json", data)
            for remote in remotes:
                if remote["display"].get("virtual"):
                    continue
                rid = remote["id"]
                archive.writestr(f"{rid}.jpg", store.image(rid, False))
        if file.tell() > LIMIT:
            raise HTTPException(413, TOO_LARGE)
        file.seek(0)
        return file
    except Exception:
        file.close()
        raise


def read(file):
    """Only read named, uncompressed entries. No paths are extracted to disk."""
    try:
        file.seek(0)
        with ZipFile(file) as archive:
            if any(info.compress_type != ZIP_STORED or info.flag_bits & 1 for info in archive.infolist()):
                raise ValueError
            if archive.getinfo("manifest.json").file_size > MANIFEST_LIMIT:
                raise ValueError
            library = Library.model_validate_json(archive.read("manifest.json"))
            if library.kind == "remote" and (len(library.remotes) != 1 or library.macros or library.activities):
                raise ValueError
            if len(set(library.devices)) != len(library.devices):
                raise ValueError
            if len({r.id for r in library.remotes}) != len(library.remotes):
                raise ValueError
            macro_ids = {m.id for m in library.macros}
            if len(macro_ids) != len(library.macros):
                raise ValueError
            if len({a.id for a in library.activities}) != len(library.activities):
                raise ValueError
            valid = {(r.id, b.id) for r in library.remotes for b in r.buttons if b.code}
            if any((s.remote_id, s.button_id) not in valid for m in library.macros for s in m.steps):
                raise ValueError
            for activity in library.activities:
                if activity.macro_id and activity.macro_id not in macro_ids:
                    raise ValueError
                if any((c.remote_id, c.button_id) not in valid for c in activity.controls):
                    raise ValueError
            photos = {}
            for remote in library.remotes:
                name = f"{remote.id}.jpg"
                if remote.device not in library.devices:
                    raise ValueError
                if remote.display.virtual:
                    if name in archive.NameToInfo:
                        raise ValueError
                    photos[remote.id] = (b"", b"")
                    continue
                if archive.getinfo(name).file_size > images.LIMIT:
                    raise ValueError
                photo = archive.read(name)
                with Image.open(io.BytesIO(photo), formats=["JPEG"]) as image:
                    if max(image.size) > 2400:
                        raise ValueError
                    image.load()
                    image.thumbnail((480, 480), Image.Resampling.LANCZOS)
                    thumb = io.BytesIO()
                    image.convert("RGB").save(thumb, "JPEG", quality=86)
                photos[remote.id] = (photo, thumb.getvalue())
            return library, photos
    except (ValueError, KeyError, BadZipFile, OSError, RuntimeError, EOFError, Image.DecompressionBombError) as exc:
        raise HTTPException(400, "Archivio OpenBeken non valido o danneggiato.") from exc


def apply(store, library, photos, mode, device=None):
    if mode == "import":
        if library.kind != "remote" or not device:
            raise HTTPException(400, "Scegli un dispositivo e un singolo telecomando.")
        store.require_device(device)
    elif mode != "restore" or library.kind != "backup":
        raise HTTPException(400, "Seleziona un backup completo.")

    db = store.db
    with db:
        db.execute("BEGIN")
        if mode == "restore":
            # Invalidate outstanding editors, even when restoring the same IDs.
            revision = db.execute(
                "SELECT coalesce(max(revision),0)+1 FROM "
                "(SELECT revision FROM remotes UNION ALL SELECT revision FROM macros "
                "UNION ALL SELECT revision FROM activities)"
            ).fetchone()[0]
            revision = max(revision, time_ns() // 1_000_000)
            db.execute("DELETE FROM activities")
            db.execute("DELETE FROM macros")
            db.execute("DELETE FROM remotes")
            db.execute("DELETE FROM devices")
            db.executemany("INSERT INTO devices VALUES (?)", [(t,) for t in library.devices])
        else:
            revision = 1
        for remote in reversed(library.remotes):
            photo, thumb = photos[remote.id]
            if mode == "import":
                remote.id, remote.device = new_id(), device
                for key in remote.buttons:
                    key.id, key.expose, key.favorite = new_id(), False, False
            db.execute("INSERT INTO remotes (id,name,device,revision,buttons,photo,thumb,display) "
                       "VALUES (?,?,?,?,?,?,?,?)",
                       (remote.id, remote.name, remote.device, revision,
                        json.dumps(remote.model_dump()["buttons"]), photo, thumb, remote.display.model_dump_json()))
        for macro in reversed(library.macros):
            db.execute("INSERT INTO macros (id,name,revision,steps,expose) VALUES (?,?,?,?,?)",
                       (macro.id, macro.name, revision, json.dumps(macro.model_dump()["steps"]), macro.expose))
        for activity in library.activities:
            db.execute("INSERT INTO activities (id,name,revision,room,kind,macro_id,controls) VALUES (?,?,?,?,?,?,?)",
                       (activity.id, activity.name, revision, activity.room, activity.kind,
                        activity.macro_id, json.dumps(activity.model_dump()["controls"])))
