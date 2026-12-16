"""Local helper (`micrograsp serve`): converts raw files sent by the web app and serves the Bundles.

The web app cannot read raw formats (ADR 0001), so it posts a dropped raw file here. The helper
converts it with the same entry point as `micrograsp convert` and caches the Bundle under a key
made of the source file's hash and the microGRASP version, so an upgrade never serves a stale one.

API, on 127.0.0.1 only:
- POST /convert?name=<file name>, body the raw file: answers JSON
  {"bundle": "/bundles/<key>/", "cached": bool}, or 422 with the reason as text.
- GET /bundles/<key>/<grains.json | ids.bin | scene.glb>: a file of a converted Bundle.

Only pages of the web app itself may use it: a request from any other page the user has open
(its Origin header not in ALLOWED_ORIGINS) is refused with 403 and gets no CORS headers, so it
can neither have files converted nor read the Bundles. Requests without an Origin (curl, the
desktop app's own core) are served.
"""

import hashlib
import json
import os
import re
import socket
import sys
import tempfile
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import cast
from urllib.parse import parse_qs, urlsplit

from micrograsp.convert import convert

# Fixed, so the web app knows where to look; web/src/helper.ts uses the same port.
DEFAULT_PORT = 8737
BUNDLE_FILES = {
    "grains.json": "application/json",
    "ids.bin": "application/octet-stream",
    "scene.glb": "model/gltf-binary",
}
# The web app on GitHub Pages, and on localhost or 127.0.0.1 at any port (vite dev and preview).
ALLOWED_ORIGINS = re.compile(
    r"^(https://nhgowtham\.github\.io|http://(localhost|127\.0\.0\.1)(:\d+)?)$"
)
_BUNDLE_PATH = re.compile(r"^/bundles/([0-9a-f]{64})/([a-z.]+)$")
_CHUNK_BYTES = 1 << 20


class HelperServer(ThreadingHTTPServer):
    """The helper's HTTP server: holds the Bundle cache folder and the version keying it."""

    # On Windows SO_REUSEADDR lets a second process take a port already in use, so the helper
    # asks for the port alone there; on Linux it only lets a restart reuse a closing port.
    allow_reuse_address = sys.platform != "win32"

    def __init__(self, cache_dir: Path, micrograsp_version: str, port: int) -> None:
        cache_dir.mkdir(parents=True, exist_ok=True)
        self.cache_dir = cache_dir
        self.micrograsp_version = micrograsp_version
        super().__init__(("127.0.0.1", port), _Handler)

    def server_bind(self) -> None:
        """Bind the socket; on Windows, so that no other socket can bind the same port."""
        if sys.platform == "win32":
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def make_server(cache_dir: Path, micrograsp_version: str, port: int = DEFAULT_PORT) -> HelperServer:
    """Make the helper's server on 127.0.0.1:port (0 picks a free port); call serve_forever()."""
    return HelperServer(cache_dir, micrograsp_version, port)


def default_cache_dir() -> Path:
    """The per-user cache folder for converted Bundles."""
    if sys.platform == "win32" and "LOCALAPPDATA" in os.environ:
        return Path(os.environ["LOCALAPPDATA"]) / "micrograsp" / "bundles"
    return Path(os.environ.get("XDG_CACHE_HOME", Path.home() / ".cache")) / "micrograsp" / "bundles"


class _Handler(BaseHTTPRequestHandler):
    @property
    def helper(self) -> HelperServer:
        """The server this request came to."""
        return cast(HelperServer, self.server)

    def do_OPTIONS(self) -> None:  # noqa: N802 (name set by BaseHTTPRequestHandler)
        # The web app runs on another origin, so the browser asks before posting a file.
        if self._refused():
            return
        self.send_response(HTTPStatus.NO_CONTENT)
        self.send_header("Access-Control-Allow-Methods", "GET, POST")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        # Chrome's Private Network Access: a public page may reach localhost only if allowed.
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_POST(self) -> None:  # noqa: N802
        if self._refused():
            return
        url = urlsplit(self.path)
        name = Path(parse_qs(url.query).get("name", [""])[0]).name
        if url.path != "/convert" or name in ("", ".", ".."):
            self._send_text(HTTPStatus.NOT_FOUND, "POST a raw file to /convert?name=<file name>")
            return
        cache_dir = self.helper.cache_dir
        with tempfile.TemporaryDirectory(dir=cache_dir, prefix=".upload-") as work:
            source = Path(work) / name
            file_hash = self._receive(source)
            key = hashlib.sha256(
                f"{file_hash}\0{self.helper.micrograsp_version}".encode()
            ).hexdigest()
            bundle_dir = cache_dir / key
            cached = bundle_dir.is_dir()
            if not cached:
                converted = Path(work) / "bundle"
                try:
                    convert(source, converted)
                except (OSError, ValueError) as error:
                    # The user knows the file by its name, not by the helper's upload folder.
                    reason = str(error).replace(str(source), name)
                    self._send_text(HTTPStatus.UNPROCESSABLE_ENTITY, reason)
                    return
                except Exception as error:
                    # Answered, not dropped: a dropped connection would read as "not running".
                    self._send_text(HTTPStatus.INTERNAL_SERVER_ERROR, f"{name}: {error!r}")
                    return
                # Renamed in only once complete, so a failed conversion never becomes a hit.
                try:
                    converted.rename(bundle_dir)
                except OSError:
                    if not bundle_dir.is_dir():  # not a concurrent conversion of the same file
                        raise
        body = json.dumps({"bundle": f"/bundles/{key}/", "cached": cached}).encode()
        self._send(HTTPStatus.OK, "application/json", body)

    def do_GET(self) -> None:  # noqa: N802
        if self._refused():
            return
        match = _BUNDLE_PATH.match(urlsplit(self.path).path)
        if match is None or match[2] not in BUNDLE_FILES:
            self._send_text(HTTPStatus.NOT_FOUND, "no such Bundle file")
            return
        path = self.helper.cache_dir / match[1] / match[2]
        if not path.is_file():
            self._send_text(HTTPStatus.NOT_FOUND, "no such Bundle file")
            return
        self._send(HTTPStatus.OK, BUNDLE_FILES[match[2]], path.read_bytes())

    def _refused(self) -> bool:
        """Refuse a request from a page that is not the web app; whether it was refused."""
        origin = self.headers.get("Origin")
        if origin is None or ALLOWED_ORIGINS.match(origin):
            return False
        self._send_text(HTTPStatus.FORBIDDEN, f"pages on {origin} may not use the helper")
        return True

    def _receive(self, destination: Path) -> str:
        """Write the request body to destination; return its sha256 as hex."""
        remaining = int(self.headers.get("Content-Length", "0"))
        digest = hashlib.sha256()
        with destination.open("wb") as file:
            while remaining > 0:
                chunk = self.rfile.read(min(remaining, _CHUNK_BYTES))
                if not chunk:
                    break
                digest.update(chunk)
                file.write(chunk)
                remaining -= len(chunk)
        return digest.hexdigest()

    def _send_text(self, status: HTTPStatus, text: str) -> None:
        self._send(status, "text/plain; charset=utf-8", text.encode())

    def _send(self, status: HTTPStatus, content_type: str, body: bytes) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def end_headers(self) -> None:
        # On every answer to the web app, errors included, or the browser hides it from the page.
        origin = self.headers.get("Origin")
        if origin is not None and ALLOWED_ORIGINS.match(origin):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        super().end_headers()
