"""Local helper (`micrograsp serve`): converts raw files sent by the web app and serves the Bundles.

The web app cannot read raw formats (ADR 0001), so it posts a dropped raw file or EBSD slice
stack here. The helper converts it with the same entry point as `micrograsp convert` and caches
the Bundle under a key made of the source files' hash and the microGRASP version, so an upgrade
never serves a stale one.

API, on 127.0.0.1 only:
- POST /convert?name=<file name>, body the raw file: answers JSON
  {"bundle": "/bundles/<key>/", "cached": bool}, or 422 with the reason as text. An h5ebsd
  file of EBSD scans (which the web app cannot tell from a DAMASK .hdf5) is not converted: the
  answer {"slice_stack": true} asks for it again on /reconstruct, with the settings.
- POST /reconstruct, body a one-line JSON manifest {"name": <folder name>, "files": [{"name",
  "size"}, ...], "slice_spacing_um", "threshold_deg"} followed by those files' bytes in order:
  reconstructs the EBSD slice stack (the slices, or one h5ebsd file holding a scan per slice).
  Answers JSON lines as it goes: {"step": "reconstructing"}, {"step": "meshing"},
  {"step": "bundle"}, then {"bundle": "/bundles/<key>/", "cached": bool} or
  {"error": <reason>}; a malformed upload gets 400 with the reason as text. Cached by the hash of
  every slice file, the settings and the microGRASP version.
- GET /bundles/<key>/<grains.json | ids.bin | scene.glb | scene_light.glb>: a file of a
  converted Bundle.

Only pages of the web app itself may use it: a request from any other page the user has open
(its Origin header not in ALLOWED_ORIGINS) is refused with 403 and gets no CORS headers, so it
can neither have files converted nor read the Bundles. Requests without an Origin (curl, the
desktop app's own core) are served.
"""

import hashlib
import json
import math
import os
import re
import socket
import sys
import tempfile
from dataclasses import dataclass
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BufferedIOBase
from pathlib import Path
from typing import cast
from urllib.parse import parse_qs, urlsplit

from micrograsp.convert import convert
from micrograsp.reconstruction import (
    DEFAULT_THRESHOLD_DEG,
    H5EBSD_SUFFIXES,
    is_slice_stack,
    reconstruction_key,
)

# Fixed, so the web app knows where to look; web/src/helper.ts uses the same port.
DEFAULT_PORT = 8737
BUNDLE_FILES = {
    "grains.json": "application/json",
    "ids.bin": "application/octet-stream",
    "scene.glb": "model/gltf-binary",
    "scene_light.glb": "model/gltf-binary",
}
# The web app on localhost or 127.0.0.1 at any port (vite dev and preview, the desktop app).
ALLOWED_ORIGINS = re.compile(r"^http://(localhost|127\.0\.0\.1)(:\d+)?$")
_BUNDLE_PATH = re.compile(r"^/bundles/([0-9a-f]{64})/([a-z_.]+)$")
_CHUNK_BYTES = 1 << 20
# Room for the names of thousands of slices.
_MANIFEST_BYTES = 1 << 20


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


@dataclass(frozen=True)
class _StackUpload:
    """What a slice-stack upload's manifest says: the folder, its files and the settings."""

    name: str
    files: list[tuple[str, int]]
    slice_spacing_um: float
    threshold_deg: float


def _read_manifest(body: BufferedIOBase, body_bytes: int) -> _StackUpload:
    """Read a slice-stack upload's manifest line from body; check it against the body's size."""
    line = body.readline(_MANIFEST_BYTES)
    try:
        manifest = json.loads(line)
        name = _plain_name(manifest["name"])
        files = [(_plain_name(f["name"]), int(f["size"])) for f in manifest["files"]]
        slice_spacing_um = float(manifest["slice_spacing_um"])
        threshold_deg = float(manifest.get("threshold_deg", DEFAULT_THRESHOLD_DEG))
    except (ValueError, KeyError, TypeError) as error:
        raise ValueError(f"not a slice-stack manifest: {error}") from error
    if len({file_name for file_name, _ in files}) != len(files):
        raise ValueError(f"{name}: two files of the same name")
    if any(size < 0 for _, size in files) or len(line) + sum(s for _, s in files) != body_bytes:
        raise ValueError(f"{name}: the file sizes do not add up to the upload")
    if not (math.isfinite(slice_spacing_um) and slice_spacing_um > 0):
        raise ValueError(f"{name}: the slice spacing must be a distance above 0 µm")
    if not (0 < threshold_deg < 180):
        raise ValueError(f"{name}: the misorientation threshold must be between 0° and 180°")
    return _StackUpload(name, files, slice_spacing_um, threshold_deg)


def _plain_name(name: object) -> str:
    """name, if it is a plain file or folder name (no folders above it); else ValueError."""
    if not isinstance(name, str) or Path(name).name != name or name in ("", ".", ".."):
        raise ValueError(f"{name!r} is not a file name")
    return name


def as_the_user_names_it(reason: str, folder: str, shown_name: str, sep: str = os.sep) -> str:
    """reason with the helper's upload folder shown as shown_name, and names inside it with "/"."""
    return reason.replace(folder + sep, shown_name + "/").replace(folder, shown_name)


def _move_into_cache(converted: Path, bundle_dir: Path) -> None:
    """Move a converted Bundle into the cache; only once complete, so a failure is never a hit."""
    try:
        converted.rename(bundle_dir)
    except OSError:
        if not bundle_dir.is_dir():  # not a concurrent conversion of the same files
            raise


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
        if url.path == "/reconstruct":
            self._reconstruct()
            return
        name = Path(parse_qs(url.query).get("name", [""])[0]).name
        if url.path != "/convert" or name in ("", ".", ".."):
            self._send_text(HTTPStatus.NOT_FOUND, "POST a raw file to /convert?name=<file name>")
            return
        cache_dir = self.helper.cache_dir
        with tempfile.TemporaryDirectory(dir=cache_dir, prefix=".upload-") as work:
            source = Path(work) / name
            file_hash = self._receive(source, self._body_bytes())
            key = hashlib.sha256(
                f"{file_hash}\0{self.helper.micrograsp_version}".encode()
            ).hexdigest()
            bundle_dir = cache_dir / key
            cached = bundle_dir.is_dir()
            if not cached and is_slice_stack(source):
                self._send(HTTPStatus.OK, "application/json", b'{"slice_stack": true}')
                return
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
                _move_into_cache(converted, bundle_dir)
        body = json.dumps({"bundle": f"/bundles/{key}/", "cached": cached}).encode()
        self._send(HTTPStatus.OK, "application/json", body)

    def _reconstruct(self) -> None:
        """Reconstruct an uploaded slice stack (or take it from the cache), answering in lines."""
        cache_dir = self.helper.cache_dir
        with tempfile.TemporaryDirectory(dir=cache_dir, prefix=".upload-") as work:
            try:
                upload = _read_manifest(self.rfile, self._body_bytes())
            except ValueError as error:
                self._send_text(HTTPStatus.BAD_REQUEST, str(error))
                return
            # Under the user's folder name, which the Bundle records as its source.
            stack = Path(work) / "slices" / upload.name
            stack.mkdir(parents=True)
            for name, size in upload.files:
                self._receive(stack / name, size)
            # Errors name the user's folder, or the user's file when one h5ebsd file holds the
            # whole stack and is reconstructed as itself.
            shown_name = upload.name
            names = [name for name, _ in upload.files]
            if len(names) == 1 and Path(names[0]).suffix.lower() in H5EBSD_SUFFIXES:
                stack, shown_name = stack / names[0], names[0]
            stack_key = reconstruction_key(stack, upload.slice_spacing_um, upload.threshold_deg)
            key = hashlib.sha256(
                f"{stack_key}\0{self.helper.micrograsp_version}".encode()
            ).hexdigest()
            bundle_dir = cache_dir / key
            cached = bundle_dir.is_dir()
            self._start_lines()
            if not cached:
                converted = Path(work) / "bundle"
                try:
                    convert(
                        stack,
                        converted,
                        slice_spacing_um=upload.slice_spacing_um,
                        threshold_deg=upload.threshold_deg,
                        on_step=lambda step: self._send_line({"step": step}),
                    )
                except (OSError, ValueError) as error:
                    reason = as_the_user_names_it(str(error), str(stack), shown_name)
                    self._send_line({"error": reason})
                    return
                except Exception as error:
                    self._send_line({"error": f"{shown_name}: {error!r}"})
                    return
                _move_into_cache(converted, bundle_dir)
            self._send_line({"bundle": f"/bundles/{key}/", "cached": cached})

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

    def _body_bytes(self) -> int:
        """The request body's size, from its Content-Length header."""
        return int(self.headers.get("Content-Length", "0"))

    def _receive(self, destination: Path, size: int) -> str:
        """Write the next size bytes of the request body to destination; return their sha256."""
        remaining = size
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

    def _start_lines(self) -> None:
        """Start an answer of JSON lines, each sent as soon as it is known; HTTP/1.0 ends it."""
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "application/x-ndjson")
        self.end_headers()

    def _send_line(self, line: dict[str, object]) -> None:
        self.wfile.write(json.dumps(line).encode() + b"\n")
        self.wfile.flush()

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
