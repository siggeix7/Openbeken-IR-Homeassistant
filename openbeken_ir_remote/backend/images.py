import io
import ipaddress
import socket
from urllib.parse import urljoin, urlsplit

import urllib3
from fastapi import HTTPException
from PIL import Image, ImageOps
from pillow_heif import register_heif_opener

register_heif_opener()
LIMIT = 16 * 1024 * 1024
TOO_LARGE = "La foto supera il limite di 16 MB."


def download(url: str) -> bytes:
    """Resolve and pin a public IP on each HTTPS hop, keeping TLS verification."""
    try:
        for _ in range(4):
            parts = urlsplit(url)
            if (parts.scheme != "https" or not parts.hostname or parts.port not in (443, None)
                    or parts.username is not None or len(url) > 4096):
                raise ValueError
            host = parts.hostname.encode("idna").decode("ascii")
            addresses = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
            ips = [ipaddress.ip_address(row[4][0]) for row in addresses]
            if not ips or any(not ip.is_global or ip.is_multicast for ip in ips):
                raise ValueError
            ip = min(ips, key=lambda a: a.version)
            with urllib3.HTTPSConnectionPool(
                str(ip), port=443, server_hostname=host, assert_hostname=host,
                cert_reqs="CERT_REQUIRED", timeout=urllib3.Timeout(connect=4, read=8)
            ) as pool:
                target = (parts.path or "/") + ("?" + parts.query if parts.query else "")
                with pool.urlopen("GET", target, headers={"Host": host, "Accept": "image/*"},
                                  redirect=False, retries=False, preload_content=False) as response:
                    location = response.get_redirect_location()
                    if location:
                        url = urljoin(url, location)
                        continue
                    if response.status != 200 or response.headers.get("Content-Encoding", "identity") != "identity":
                        raise ValueError
                    data = response.read(LIMIT + 1, decode_content=False)
                    if len(data) > LIMIT:
                        raise HTTPException(413, TOO_LARGE)
                    return data
    except (ValueError, OSError, urllib3.exceptions.HTTPError):
        pass
    raise HTTPException(400, "Usa un link HTTPS diretto a una foto pubblica oppure caricala dal telefono.")


def prepare(data: bytes):
    """Normalize orientation, strip metadata and store both sizes locally."""
    try:
        with Image.open(io.BytesIO(data), formats=["JPEG", "PNG", "WEBP", "HEIF", "AVIF"]) as image:
            if image.width * image.height > 50_000_000:
                raise HTTPException(413, "Foto troppo grande. Riducila a meno di 50 megapixel.")
            image.draft("RGB", (2400, 2400))
            image.thumbnail((2400, 2400), Image.Resampling.LANCZOS)
            ImageOps.exif_transpose(image, in_place=True)
            rgb = Image.new("RGB", image.size, "white")
            if image.has_transparency_data:
                rgba = image.convert("RGBA")
                rgb.paste(rgba, mask=rgba.getchannel("A"))
            else:
                rgb.paste(image.convert("RGB"))
            photo, thumb = io.BytesIO(), io.BytesIO()
            rgb.save(photo, "JPEG", quality=93)
            rgb.thumbnail((480, 480), Image.Resampling.LANCZOS)
            rgb.save(thumb, "JPEG", quality=86)
            return photo.getvalue(), thumb.getvalue()
    except (Image.DecompressionBombError, OSError, ValueError, SyntaxError) as exc:
        raise HTTPException(400, "Foto non valida. Usa JPEG, PNG, WebP, HEIC o AVIF.") from exc
