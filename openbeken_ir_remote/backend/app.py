import asyncio
import os
from contextlib import asynccontextmanager, suppress
from pathlib import Path

from fastapi import (
    FastAPI,
    HTTPException,
    Request,
    Response,
    WebSocket,
    WebSocketDisconnect,
)
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from . import images
from .models import Device, Name, Remote, Topic, Transmission
from .mqtt import Broker
from .store import Store

FRONTEND = Path(__file__).resolve().parents[1] / "frontend"
LEARN_SECONDS = 20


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
        return {"mqtt": broker.client is not None, "reason": broker.reason, "devices": broker.devices}

    @app.post("/api/devices", status_code=204)
    async def add_device(body: Device):
        async with devices_lock:
            store.add_device(body.device)
            await broker.start(store.devices())

    @app.delete("/api/devices/{device}", status_code=204)
    async def remove_device(device: Topic):
        async with devices_lock:
            store.remove_device(device)
            await broker.start(store.devices())

    @app.get("/api/remotes")
    async def remotes():
        return store.remotes()

    @app.post("/api/remotes", status_code=201)
    async def create(request: Request, name: Name, device: Topic):
        store.require_device(device)
        from_url = request.headers.get("content-type", "").startswith("text/plain")
        data = bytearray()
        async for part in request.stream():
            if len(data) + len(part) > (4096 if from_url else images.LIMIT):
                raise HTTPException(413, "Link troppo lungo." if from_url else images.TOO_LARGE)
            data.extend(part)
        async with image_lock:
            if from_url:
                data = await asyncio.to_thread(images.download, data.decode(errors="replace").strip())
            photo, thumb = await asyncio.to_thread(images.prepare, data)
        return {"id": store.create(name, device, photo, thumb)}

    @app.get("/api/remotes/{uid}/image")
    async def image(uid: str, thumb: bool = False):
        return Response(store.image(uid, thumb), media_type="image/jpeg",
                        headers={"Cache-Control": "private, max-age=86400"})

    @app.put("/api/remotes/{uid}", status_code=204)
    async def update(uid: str, remote: Remote):
        store.update(uid, remote)

    @app.post("/api/remotes/{uid}/duplicate", status_code=201)
    async def duplicate(uid: str):
        return {"id": store.duplicate(uid)}

    @app.delete("/api/remotes/{uid}", status_code=204)
    async def delete(uid: str, revision: int):
        store.delete(uid, revision)

    @app.post("/api/send", status_code=204)
    async def send(body: Transmission):
        await broker.send(body)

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
            done, _ = await asyncio.wait([result, closed], timeout=LEARN_SECONDS,
                                         return_when=asyncio.FIRST_COMPLETED)
            if closed in done:
                return
            message = result.result() if result in done else {
                "error": "Nessun segnale ricevuto. Verifica il topic e il flag 14 di OpenBeken."
            }
            await ws.send_json(message)
            await ws.close()
        except WebSocketDisconnect:
            pass
        finally:
            broker.waiting.pop(device, None)
            closed.cancel()
            with suppress(asyncio.CancelledError):
                await closed

    app.mount("/static", StaticFiles(directory=FRONTEND))
    return app


app = create_app(Path(os.getenv("DATA_DIR", "/data")), os.getenv("INGRESS_IP", "172.30.32.2"))
