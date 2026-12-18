import asyncio
import base64
import os
from contextlib import asynccontextmanager, suppress
from pathlib import Path
from tempfile import SpooledTemporaryFile
from typing import Literal

from fastapi import (
    FastAPI,
    HTTPException,
    Request,
    Response,
    WebSocket,
    WebSocketDisconnect,
)
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from starlette.background import BackgroundTask

from . import archives, images
from .models import (
    Activity,
    Device,
    Id,
    Macro,
    Name,
    Press,
    Remote,
    RemoteEdit,
    RunMacro,
    TestSignal,
    Topic,
)
from .mqtt import LEARN_SECONDS, Broker
from .store import Store

FRONTEND = Path(__file__).resolve().parents[1] / "frontend"
VERSION = "0.5.0"


class IngressOnly:
    """Trust the TCP peer, not the forwarded client address."""

    def __init__(self, app, peer):
        self.app, self.peer = app, peer

    async def __call__(self, scope, receive, send):
        if scope["type"] in ("http", "websocket") and scope["client"][0] != self.peer:
            if scope["type"] == "websocket":
                await send({"type": "websocket.close", "code": 1008})
            else:
                await Response(status_code=403)(scope, receive, send)
            return
        await self.app(scope, receive, send)


def create_app(directory: Path, peer: str):
    broker = Broker(directory / "options.json")
    image_lock = asyncio.Lock()
    devices_lock = asyncio.Lock()

    @asynccontextmanager
    async def lifespan(app):
        nonlocal store
        directory.mkdir(exist_ok=True, parents=True)
        store = Store(directory / "remotes.sqlite")
        broker.attach(store)
        await broker.start(store.devices())
        try:
            yield
        finally:
            await broker.stop()
            store.db.close()

    store = None
    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(IngressOnly, peer=peer)

    @app.get("/")
    async def index():
        return FileResponse(FRONTEND / "index.html", headers={"Cache-Control": "no-cache"})

    @app.get("/api/status")
    async def status():
        return {"mqtt": broker.client is not None, "reason": broker.reason, "devices": broker.devices,
                "macro": broker.runner.status, "discovery_error": broker.discovery.error}

    @app.get("/api/diagnostics")
    async def diagnostics():
        return {"version": VERSION, "activity": list(broker.activity)}

    def require_idle():
        if broker.waiting or broker.runner.task:
            raise HTTPException(409, "Termina prima la macro o l’apprendimento in corso.")

    @app.post("/api/devices", status_code=204)
    async def add_device(body: Device):
        async with devices_lock:
            require_idle()
            store.add_device(body.device)
            await broker.start(store.devices())

    @app.delete("/api/devices/{device}", status_code=204)
    async def remove_device(device: Topic):
        async with devices_lock:
            require_idle()
            store.remove_device(device)
            await broker.start(store.devices())

    @app.get("/api/remotes")
    async def remotes(summary: bool = False):
        return store.remotes(summary=summary)

    @app.get("/api/remotes/{uid}")
    async def remote(uid: Id):
        found = store.remotes(uid)
        if not found:
            raise HTTPException(404, "Telecomando non trovato.")
        return found[0]

    @app.post("/api/virtual", status_code=201)
    async def create_virtual(remote: Remote):
        return {"id": store.create_virtual(remote)}

    async def upload(request: Request):
        from_url = request.headers.get("content-type", "").startswith("text/plain")
        data = bytearray()
        async for part in request.stream():
            if len(data) + len(part) > (4096 if from_url else images.LIMIT):
                raise HTTPException(413, "Link troppo lungo." if from_url else images.TOO_LARGE)
            data.extend(part)
        async with image_lock:
            if from_url:
                data = await asyncio.to_thread(images.download, data.decode(errors="replace").strip())
            return await asyncio.to_thread(images.prepare, data)

    @app.post("/api/photo")
    async def preview(request: Request):
        photo, _ = await upload(request)
        return Response(photo, media_type="image/jpeg")

    @app.post("/api/remotes", status_code=201)
    async def create(request: Request, name: Name, device: Topic):
        store.require_device(device)
        photo, thumb = await upload(request)
        return {"id": store.create(name, device, photo, thumb)}

    @app.get("/api/remotes/{uid}/image")
    async def image(uid: str, thumb: bool = False):
        return Response(store.image(uid, thumb), media_type="image/jpeg",
                        headers={"Cache-Control": "private, no-cache"})

    async def edited_image(remote):
        prepared = (None, None)
        if remote.photo is not None:
            async with image_lock:
                try:
                    data = base64.b64decode(remote.photo, validate=True)
                except ValueError as exc:
                    raise HTTPException(400, "Foto non valida.") from exc
                if len(data) > images.LIMIT:
                    raise HTTPException(413, images.TOO_LARGE)
                prepared = await asyncio.to_thread(images.prepare, data)
        return prepared

    @app.put("/api/remotes/{uid}", status_code=204)
    async def update(uid: str, remote: RemoteEdit):
        store.update(uid, remote, await edited_image(remote))
        broker.discovery.refresh()

    @app.post("/api/remotes/{uid}/recover", status_code=201)
    async def recover(uid: Id, remote: RemoteEdit):
        return {"id": store.recover(uid, remote, await edited_image(remote))}

    @app.post("/api/remotes/{uid}/duplicate", status_code=201)
    async def duplicate(uid: str):
        return {"id": store.duplicate(uid)}

    @app.delete("/api/remotes/{uid}", status_code=204)
    async def delete(uid: str, revision: int):
        store.delete(uid, revision)
        broker.discovery.refresh()

    @app.get("/api/activities")
    async def activities():
        return store.activities()

    @app.post("/api/activities", status_code=201)
    async def add_activity(activity: Activity):
        return {"id": store.save_activity(activity)}

    @app.put("/api/activities/{uid}", status_code=204)
    async def edit_activity(uid: Id, activity: Activity):
        store.save_activity(activity, uid)

    @app.delete("/api/activities/{uid}", status_code=204)
    async def delete_activity(uid: Id, revision: int):
        store.delete_activity(uid, revision)

    @app.get("/api/macros")
    async def macros():
        return store.macros()

    @app.post("/api/macros", status_code=201)
    async def add_macro(body: Macro):
        uid = store.save_macro(body)
        broker.discovery.refresh()
        return {"id": uid}

    @app.put("/api/macros/{uid}", status_code=204)
    async def edit_macro(uid: Id, body: Macro):
        store.save_macro(body, uid)
        broker.discovery.refresh()

    @app.delete("/api/macros/{uid}", status_code=204)
    async def delete_macro(uid: Id, revision: int):
        store.delete_macro(uid, revision)
        broker.discovery.refresh()

    @app.post("/api/macros/{uid}/run", status_code=204)
    async def start_macro(uid: Id, action: RunMacro):
        broker.runner.start(uid, action)

    @app.post("/api/macros/stop", status_code=204)
    async def stop_macro():
        await broker.runner.stop()

    @app.get("/api/archive")
    async def backup(uid: Id | None = None):
        file = archives.export(store, uid)
        filename = "telecomando.zip" if uid else "openbeken-backup.zip"
        return StreamingResponse(iter(lambda: file.read(65536), b""), media_type="application/zip",
                                 headers={"Content-Disposition": f'attachment; filename="{filename}"',
                                          "Cache-Control": "no-store"}, background=BackgroundTask(file.close))

    @app.post("/api/archive", status_code=204)
    async def restore(request: Request, mode: Literal["import", "restore"], device: Topic | None = None):
        async with image_lock:
            with SpooledTemporaryFile(max_size=4 * 1024 * 1024) as file:
                async for part in request.stream():
                    if file.tell() + len(part) > archives.LIMIT:
                        raise HTTPException(413, archives.TOO_LARGE)
                    file.write(part)
                library, photos = await asyncio.to_thread(archives.read, file)
            async with devices_lock:
                if mode == "restore":
                    require_idle()
                archives.apply(store, library, photos, mode, device)
                if mode == "restore":
                    broker.runner.status = None
                    await broker.start(store.devices())
                broker.discovery.refresh()

    @app.post("/api/send", status_code=204)
    async def send(body: Press):
        await broker.send(store.press(body))

    @app.post("/api/test", status_code=204)
    async def test(body: TestSignal):
        store.check_remote(body.remote_id, body.revision)
        await broker.send(body)

    @app.websocket("/api/monitor")
    async def monitor(ws: WebSocket):
        await ws.accept()
        queue = asyncio.Queue(maxsize=40)
        broker.monitors.add(queue)
        closed = asyncio.create_task(ws.receive())
        try:
            while True:
                event = asyncio.create_task(queue.get())
                done, _ = await asyncio.wait([closed, event], return_when=asyncio.FIRST_COMPLETED)
                if closed in done:
                    break
                await ws.send_json(event.result())
        except WebSocketDisconnect:
            pass
        finally:
            broker.monitors.remove(queue)
            closed.cancel()
            event.cancel()
            await asyncio.gather(closed, event, return_exceptions=True)

    @app.websocket("/api/learn/{device}")
    async def learn(ws: WebSocket, device: Topic):
        await ws.accept()
        try:
            result = broker.begin(device)
        except HTTPException as exc:
            await ws.send_json({"error": exc.detail})
            await ws.close()
            return
        closed = asyncio.create_task(ws.receive())
        try:
            await ws.send_json({"listening": LEARN_SECONDS})
            done, _ = await asyncio.wait([result, closed], return_when=asyncio.FIRST_COMPLETED)
            if closed in done:
                return
            await ws.send_json(result.result())
            await ws.close()
        except WebSocketDisconnect:
            pass
        finally:
            broker.end(device)
            closed.cancel()
            with suppress(asyncio.CancelledError):
                await closed

    app.mount("/static", StaticFiles(directory=FRONTEND))
    return app


app = create_app(Path(os.getenv("DATA_DIR", "/data")), os.getenv("INGRESS_IP", "172.30.32.2"))
