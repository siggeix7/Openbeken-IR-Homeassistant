import json
import sqlite3
from pathlib import Path

from fastapi import HTTPException

from .models import Activity, Macro, Remote, Transmission, new_id


class Store:
    """Single event-loop connection. Never hold a transaction across an await."""

    def __init__(self, path: Path):
        self.db = sqlite3.connect(path, isolation_level=None)
        self.db.row_factory = sqlite3.Row
        self.db.executescript("""
            PRAGMA foreign_keys=ON;
            CREATE TABLE IF NOT EXISTS devices (topic TEXT PRIMARY KEY);
            INSERT INTO devices SELECT 'IR-01' WHERE NOT EXISTS (SELECT 1 FROM devices);
            CREATE TABLE IF NOT EXISTS remotes (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                device TEXT NOT NULL REFERENCES devices(topic),
                revision INTEGER NOT NULL DEFAULT 1,
                buttons TEXT NOT NULL DEFAULT '[]',
                photo BLOB NOT NULL,
                thumb BLOB NOT NULL
            );
            CREATE TABLE IF NOT EXISTS macros (
                id TEXT PRIMARY KEY, name TEXT NOT NULL, revision INTEGER NOT NULL,
                steps TEXT NOT NULL, expose INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS activities (
                id TEXT PRIMARY KEY, name TEXT NOT NULL, revision INTEGER NOT NULL,
                room TEXT NOT NULL, kind TEXT NOT NULL, macro_id TEXT REFERENCES macros(id),
                controls TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS discovery (object_id TEXT PRIMARY KEY);
            CREATE TABLE IF NOT EXISTS installation (id TEXT PRIMARY KEY);
        """)
        self.db.execute("INSERT INTO installation SELECT ? WHERE NOT EXISTS (SELECT 1 FROM installation)",
                        (new_id(),))
        self.instance = "obkir_" + self.db.execute("SELECT id FROM installation").fetchone()[0]
        # Layouts from 0.1/0.2 used a button's index. Assign permanent IDs once,
        # without touching the photo, recorded codes or the user's revision.
        with self.db:
            self.db.execute("BEGIN")
            if "display" not in {r["name"] for r in self.db.execute("PRAGMA table_info(remotes)")}:
                self.db.execute("ALTER TABLE remotes ADD COLUMN display TEXT NOT NULL DEFAULT '{}'")
            for remote in self.remotes():
                if any("id" not in b for b in remote["buttons"]):
                    for button in remote["buttons"]:
                        button.setdefault("id", new_id())
                    self.db.execute("UPDATE remotes SET buttons=? WHERE id=?",
                                    (json.dumps(remote["buttons"]), remote["id"]))

    def devices(self):
        return [r[0] for r in self.db.execute("SELECT topic FROM devices ORDER BY topic")]

    def add_device(self, topic):
        if not self.db.execute("INSERT OR IGNORE INTO devices VALUES (?)", (topic,)).rowcount:
            raise HTTPException(409, "Il dispositivo è già presente.")

    def remove_device(self, topic):
        if len(self.devices()) == 1:
            raise HTTPException(409, "Aggiungi prima un altro dispositivo.")
        try:
            self.db.execute("DELETE FROM devices WHERE topic=?", (topic,))
        except sqlite3.IntegrityError as exc:
            raise HTTPException(409, "Questo dispositivo è assegnato a un telecomando.") from exc

    def require_device(self, topic):
        if topic not in self.devices():
            raise HTTPException(404, "Dispositivo non trovato.")

    def remotes(self, uid=None, summary=False):
        query = "SELECT id, name, device, revision, buttons, display FROM remotes"
        rows = self.db.execute(query + " ORDER BY rowid DESC") if uid is None else self.db.execute(
            query + " WHERE id=?", (uid,))
        result = []
        for row in rows:
            buttons = json.loads(row["buttons"])
            remote = {**row, "display": json.loads(row["display"]), "buttons": buttons}
            if summary:
                # The gallery only needs full IR data for immediately playable favorites.
                ready = [key for key in buttons if key.get("code")]
                remote.update(count=len(buttons), ready=len(ready),
                              confirm_ids=[key["id"] for key in ready if key.get("confirm")],
                              favorites=[key for key in ready if key.get("favorite")])
                del remote["buttons"]
            result.append(remote)
        return result

    def create(self, name, device, photo, thumb):
        self.require_device(device)
        uid = new_id()
        self.db.execute(
            "INSERT INTO remotes (id, name, device, photo, thumb) VALUES (?, ?, ?, ?, ?)",
            (uid, name, device, photo, thumb),
        )
        return uid

    def create_virtual(self, remote: Remote):
        self.require_device(remote.device)
        uid = new_id()
        remote.display.virtual = True
        self.db.execute(
            "INSERT INTO remotes (id, name, device, buttons, display, photo, thumb) VALUES (?,?,?,?,?,X'',X'')",
            (uid, remote.name, remote.device, json.dumps(remote.model_dump()["buttons"]),
             remote.display.model_dump_json()),
        )
        return uid

    def image(self, uid, thumbnail):
        column = "thumb" if thumbnail else "photo"
        row = self.db.execute(f"SELECT {column} FROM remotes WHERE id=?", (uid,)).fetchone()
        if not row or not row[0]:
            raise HTTPException(404, "Immagine non trovata.")
        return row[0]

    def update(self, uid, remote: Remote, images=(None, None)):
        self.require_device(remote.device)
        if remote.display.virtual and images[0] is not None:
            raise HTTPException(400, "Un telecomando virtuale non ha una fotografia.")
        self.check_references(uid, {button.id for button in remote.buttons if button.code})
        result = self.db.execute(
            "UPDATE remotes SET name=?, device=?, buttons=?, display=?, revision=revision+1, "
            "photo=coalesce(?,photo), thumb=coalesce(?,thumb) "
            "WHERE id=? AND revision=? AND (length(photo)=0)=?",
            (remote.name, remote.device, json.dumps(remote.model_dump(include={"buttons"})["buttons"]),
             remote.display.model_dump_json(), *images, uid, remote.revision, remote.display.virtual),
        )
        self._check_revision(result)

    def duplicate(self, uid):
        row = self.db.execute("SELECT buttons FROM remotes WHERE id=?", (uid,)).fetchone()
        if not row:
            raise HTTPException(404, "Telecomando non trovato.")
        buttons = json.loads(row[0])
        for button in buttons:
            button.update(id=new_id(), favorite=False, expose=False)
        copy_id = new_id()
        self.db.execute(
            "INSERT INTO remotes (id, name, device, buttons, photo, thumb, display) "
            "SELECT ?, substr(name, 1, 56) || ' (copia)', device, ?, photo, thumb, display "
            "FROM remotes WHERE id=?",
            (copy_id, json.dumps(buttons), uid),
        )
        return copy_id

    def recover(self, uid, remote, images):
        """Insert a local draft as an independent copy. Never replace the shared remote."""
        self.require_device(remote.device)
        if remote.display.virtual:
            if images[0] is not None:
                raise HTTPException(400, "Un telecomando virtuale non ha una fotografia.")
            images = (b"", b"")
        elif images[0] is None:
            images = self.image(uid, False), self.image(uid, True)
        if remote.display.alias:
            remote.display.alias = remote.display.alias[:32] + " (bozza)"
        for key in remote.buttons:
            key.id, key.expose, key.favorite = new_id(), False, False
        copy_id = new_id()
        self.db.execute(
            "INSERT INTO remotes (id,name,device,buttons,display,photo,thumb) VALUES (?,?,?,?,?,?,?)",
            (copy_id, remote.name[:56] + " (bozza)", remote.device,
             json.dumps(remote.model_dump(include={"buttons"})["buttons"]), remote.display.model_dump_json(), *images),
        )
        return copy_id

    def delete(self, uid, revision):
        self.check_references(uid, set())
        self._check_revision(self.db.execute(
            "DELETE FROM remotes WHERE id=? AND revision=?", (uid, revision)
        ))

    def check_references(self, uid, remaining):
        for macro in self.macros():
            if any(s["remote_id"] == uid and s["button_id"] not in remaining for s in macro["steps"]):
                raise HTTPException(409, f"Un tasto è usato dalla macro “{macro['name']}”. Modificala prima.")
        for activity in self.activities():
            if any(c["remote_id"] == uid and c["button_id"] not in remaining for c in activity["controls"]):
                raise HTTPException(409, f"Un tasto è usato dall’attività “{activity['name']}”. Modificala prima.")

    def activities(self):
        return [{**row, "controls": json.loads(row["controls"])}
                for row in self.db.execute("SELECT * FROM activities ORDER BY rowid")]

    def save_activity(self, activity: Activity, uid=None):
        controls = activity.model_dump()["controls"]
        commands = self.commands()
        if any((c["remote_id"], c["button_id"]) not in commands for c in controls):
            raise HTTPException(409, "Tasto non disponibile. Riapri l’attività e scegli un tasto programmato.")
        if activity.macro_id and not self.db.execute("SELECT 1 FROM macros WHERE id=?", (activity.macro_id,)).fetchone():
            raise HTTPException(409, "Macro non disponibile. Riapri l’attività.")
        fields = (activity.name, activity.room, activity.kind, activity.macro_id, json.dumps(controls))
        if not uid:
            uid = new_id()
            self.db.execute("INSERT INTO activities (name,room,kind,macro_id,controls,id,revision) "
                            "VALUES (?,?,?,?,?,?,1)", (*fields, uid))
        else:
            self._check_revision(self.db.execute(
                "UPDATE activities SET name=?, room=?, kind=?, macro_id=?, controls=?, revision=revision+1 "
                "WHERE id=? AND revision=?", (*fields, uid, activity.revision)))
        return uid

    def delete_activity(self, uid, revision):
        self._check_revision(self.db.execute("DELETE FROM activities WHERE id=? AND revision=?", (uid, revision)))

    @staticmethod
    def require_current(current, expected):
        if current is None or current != expected:
            raise HTTPException(412, "Dati aggiornati altrove. Invio annullato. Controlla prima di riprovare.")

    def check_activity(self, action, macro_id=None):
        if not action.activity_id:
            return
        row = self.db.execute("SELECT revision,macro_id,controls FROM activities WHERE id=?",
                              (action.activity_id,)).fetchone()
        self.require_current(row and row["revision"], action.activity_revision)
        if macro_id:
            linked = row["macro_id"] == macro_id
        else:
            linked = any(c["remote_id"] == action.remote_id and c["button_id"] == action.button_id
                         for c in json.loads(row["controls"]))
        if not linked:
            raise HTTPException(409, "Il comando non appartiene all’attività.")

    def check_remote(self, uid, revision):
        row = self.db.execute("SELECT revision FROM remotes WHERE id=?", (uid,)).fetchone()
        self.require_current(row and row[0], revision)

    def press(self, action):
        self.check_activity(action)
        remote = next(iter(self.remotes(action.remote_id)), None)
        self.require_current(remote and remote["revision"], action.revision)
        key = next((b for b in remote["buttons"] if b["id"] == action.button_id and b.get("code")), None)
        if not key:
            raise HTTPException(409, "Tasto non disponibile.")
        if key.get("confirm") and not action.confirmed:
            raise HTTPException(409, "Questo tasto richiede conferma.")
        return Transmission(device=remote["device"], **key)

    def macros(self):
        return [{**row, "expose": bool(row["expose"]), "steps": json.loads(row["steps"])}
                for row in self.db.execute("SELECT * FROM macros ORDER BY rowid DESC")]

    def commands(self):
        return {(remote["id"], b["id"]): (remote["device"], b)
                for remote in self.remotes() for b in remote["buttons"] if b.get("code")}

    def resolve(self, steps, action=None):
        commands = self.commands()
        result = []
        for step in steps:
            if action:
                self.check_remote(step["remote_id"], action.remotes.get(step["remote_id"]))
            target = commands.get((step["remote_id"], step["button_id"]))
            if not target:
                raise HTTPException(409, "Tasto non disponibile. Riapri la macro e seleziona un altro tasto.")
            device, button = target
            if action and button.get("confirm") and not action.confirmed:
                raise HTTPException(409, "Questa macro richiede conferma.")
            result.append((Transmission(device=device, **button), step["delay_ms"] / 1000))
        return result

    def save_macro(self, macro: Macro, uid=None):
        steps = macro.model_dump()["steps"]
        self.resolve(steps)
        fields = (macro.name, json.dumps(steps), macro.expose)
        if not uid:
            uid = new_id()
            self.db.execute("INSERT INTO macros (name,steps,expose,id,revision) VALUES (?,?,?,?,1)",
                            (*fields, uid))
        else:
            self._check_revision(self.db.execute(
                "UPDATE macros SET name=?, steps=?, expose=?, revision=revision+1 WHERE id=? AND revision=?",
                (*fields, uid, macro.revision),
            ))
        return uid

    def delete_macro(self, uid, revision):
        activity = self.db.execute("SELECT name FROM activities WHERE macro_id=?", (uid,)).fetchone()
        if activity:
            raise HTTPException(409, f"Macro usata dall’attività “{activity[0]}”. Modificala prima.")
        self._check_revision(self.db.execute("DELETE FROM macros WHERE id=? AND revision=?", (uid, revision)))

    def published(self):
        return {row[0] for row in self.db.execute("SELECT object_id FROM discovery")}

    def track(self, object_id, active):
        query = "INSERT OR IGNORE INTO discovery VALUES (?)" if active else "DELETE FROM discovery WHERE object_id=?"
        self.db.execute(query, (object_id,))

    @staticmethod
    def _check_revision(result):
        if not result.rowcount:
            raise HTTPException(409, "Modifiche da un'altra sessione. Riapri per aggiornare i dati.")
