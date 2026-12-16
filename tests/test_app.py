import io

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from openbeken_ir_remote.backend.app import create_app


@pytest.fixture
def application(tmp_path, monkeypatch):
    monkeypatch.delenv("SUPERVISOR_TOKEN", raising=False)
    return create_app(tmp_path, peer="testclient")


def test_mobile_photo_and_layout_survive_restart(application):
    photo = io.BytesIO()
    exif = Image.Exif()
    exif[274] = 6  # Landscape JPEG with portrait orientation.
    Image.new("RGB", (380, 150)).save(photo, "JPEG", exif=exif)
    with TestClient(application) as client:
        created = client.post(
            "/api/remotes?name=TV&device=IR-01", content=photo.getvalue()
        )
        assert created.status_code == 201
        url = "/api/remotes/" + created.json()["id"]
        image = Image.open(io.BytesIO(client.get(f"{url}/image").content))
        assert image.size == (150, 380)
        assert not image.getexif()
        key = {
            "name": "Volume +", "x": 0.1, "y": 0.3, "w": 0.2, "h": 0.12,
            "code": {"protocol": "NEC", "bits": 32, "command": 11, "address": 7},
        }
        raw_key = {
            **key, "name": "Volume −", "x": 0.6,
            "code": {"protocol": "RAW", "modulation": 38000,
                     "timings": [1200, -1200, 450, -550, 450, -850, 450]},
        }
        data = {"name": "TV", "device": "IR-01", "revision": 1, "buttons": [key, raw_key]}
        assert client.put(url, json=data).status_code == 204
        assert client.put(url, json={**data, "buttons": []}).status_code == 409
        assert client.delete(f"{url}?revision=1").status_code == 409
    with TestClient(application) as client:
        remote, = client.get("/api/remotes").json()
        assert remote["buttons"][0]["code"] == key["code"]
        assert remote["buttons"][1]["code"] == raw_key["code"]
        assert remote["revision"] == 2
        key["x"] = 0.9
        assert client.put(url, json={**data, "revision": 2}).status_code == 422
        assert client.delete(f"{url}?revision=2").status_code == 204
        assert client.get(f"{url}/image").status_code == 404


def test_reject_invalid_images_and_local_links(application):
    with TestClient(application) as client:
        url = "/api/remotes?name=TV&device=IR-01"
        assert client.post(url, content=b"not an image").status_code == 400
        res = client.post(url, content=b"https://127.0.0.1/photo", headers={"Content-Type": "text/plain"})
        assert res.status_code == 400
        assert client.get("/api/remotes").json() == []


def test_ingress_does_not_trust_forwarded_client_address(tmp_path):
    client = TestClient(create_app(tmp_path, peer="172.30.32.2"))
    assert client.get("/", headers={"X-Forwarded-For": "172.30.32.2"}).status_code == 403
