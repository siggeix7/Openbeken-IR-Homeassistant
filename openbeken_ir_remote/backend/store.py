import json
import sqlite3
from pathlib import Path
from uuid import uuid4

from fastapi import HTTPException

from .models import Remote


class Store:
    """Single event-loop connection. Each mutation is one atomic statement."""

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
        """)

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

    def remotes(self):
        rows = self.db.execute("SELECT id, name, device, revision, buttons FROM remotes ORDER BY rowid DESC")
        return [{**row, "buttons": json.loads(row["buttons"])} for row in rows]

    def create(self, name, device, photo, thumb):
        self.require_device(device)
        uid = uuid4().hex
        self.db.execute(
            "INSERT INTO remotes (id, name, device, photo, thumb) VALUES (?, ?, ?, ?, ?)",
            (uid, name, device, photo, thumb),
        )
        return uid

    def image(self, uid, thumbnail):
        column = "thumb" if thumbnail else "photo"
        row = self.db.execute(f"SELECT {column} FROM remotes WHERE id=?", (uid,)).fetchone()
        if row is None:
            raise HTTPException(404, "Immagine non trovata.")
        return row[0]

    def update(self, uid, remote: Remote):
        self.require_device(remote.device)
        result = self.db.execute(
            "UPDATE remotes SET name=?, device=?, buttons=?, revision=revision+1 "
            "WHERE id=? AND revision=?",
            (remote.name, remote.device, json.dumps(remote.model_dump()["buttons"]), uid, remote.revision),
        )
        self._check_revision(result)

    def duplicate(self, uid):
        new_id = uuid4().hex
        result = self.db.execute(
            "INSERT INTO remotes (id, name, device, buttons, photo, thumb) "
            "SELECT ?, substr(name, 1, 56) || ' (copia)', device, buttons, photo, thumb "
            "FROM remotes WHERE id=?",
            (new_id, uid),
        )
        if not result.rowcount:
            raise HTTPException(404, "Telecomando non trovato.")
        return new_id

    def delete(self, uid, revision):
        self._check_revision(self.db.execute(
            "DELETE FROM remotes WHERE id=? AND revision=?", (uid, revision)
        ))

    @staticmethod
    def _check_revision(result):
        if not result.rowcount:
            raise HTTPException(409, "Telecomando modificato da un'altra sessione. Riaprilo per aggiornarlo.")
