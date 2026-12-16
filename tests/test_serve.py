"""Tests for the local helper (`micrograsp serve`): raw files in, cached Bundles out."""

import json
import threading
import urllib.error
import urllib.request
from collections.abc import Generator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

import pytest
from micrograsp.server import make_server

EXAMPLE = Path(__file__).parents[1] / "examples" / "dream3d" / "synthetic_cubic_24x20x16.dream3d"
# The web app as hosted on GitHub Pages.
PAGE_ORIGIN = "http://localhost:5173"


@contextmanager
def running_helper(cache_dir: Path, micrograsp_version: str) -> Generator[str]:
    """Run the helper on a free localhost port; yield its base URL."""
    server = make_server(cache_dir, micrograsp_version, port=0)
    thread = threading.Thread(target=server.serve_forever)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_address[1]}"
    finally:
        server.shutdown()
        thread.join()
        server.server_close()


def post_raw_file(helper_url: str, source: Path) -> dict[str, Any]:
    """Send a raw file to the helper the way the web app does; return its JSON answer."""
    request = urllib.request.Request(
        f"{helper_url}/convert?name={source.name}",
        data=source.read_bytes(),
        headers={"Content-Type": "application/octet-stream", "Origin": PAGE_ORIGIN},
        method="POST",
    )
    with urllib.request.urlopen(request) as response:
        assert response.headers["Access-Control-Allow-Origin"] == PAGE_ORIGIN
        answer: dict[str, Any] = json.load(response)
    return answer


def test_converting_the_same_file_twice_serves_the_second_from_the_cache(tmp_path: Path) -> None:
    with running_helper(tmp_path / "cache", "0.1.0") as helper_url:
        first = post_raw_file(helper_url, EXAMPLE)
        second = post_raw_file(helper_url, EXAMPLE)
        with urllib.request.urlopen(f"{helper_url}{second['bundle']}grains.json") as response:
            grain_table = json.load(response)

    assert first["cached"] is False
    assert second["cached"] is True
    assert second["bundle"] == first["bundle"]
    assert grain_table["metadata"]["source_file"] == EXAMPLE.name


def test_a_different_micrograsp_version_misses_the_cache(tmp_path: Path) -> None:
    with running_helper(tmp_path / "cache", "0.1.0") as helper_url:
        post_raw_file(helper_url, EXAMPLE)
    with running_helper(tmp_path / "cache", "0.2.0") as helper_url:
        after_upgrade = post_raw_file(helper_url, EXAMPLE)

    assert after_upgrade["cached"] is False


def preflight(helper_url: str, origin: str) -> Any:
    """Ask the helper, as a browser does, whether a page on origin may post a file; the headers."""
    request = urllib.request.Request(
        f"{helper_url}/convert?name=scan.dream3d",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
            "Access-Control-Request-Private-Network": "true",
        },
        method="OPTIONS",
    )
    try:
        with urllib.request.urlopen(request) as response:
            return response.headers
    except urllib.error.HTTPError as error:
        return error.headers


@pytest.mark.parametrize(
    "origin", [PAGE_ORIGIN, "http://127.0.0.1:4173", "http://localhost", "http://127.0.0.1"]
)
def test_the_web_app_on_its_own_origins_may_post_files(tmp_path: Path, origin: str) -> None:
    with running_helper(tmp_path / "cache", "0.1.0") as helper_url:
        headers = preflight(helper_url, origin)

    assert headers["Access-Control-Allow-Origin"] == origin
    assert "POST" in headers["Access-Control-Allow-Methods"]
    assert "content-type" in headers["Access-Control-Allow-Headers"].lower()
    assert headers["Access-Control-Allow-Private-Network"] == "true"


# Pages the user may visit while the helper runs, including look-alikes of the allowed origins.
FOREIGN_ORIGINS = [
    "https://example.org",
    # The web app is no longer published on GitHub Pages.
    "https://nhgowtham.github.io",
    "https://nhgowtham.github.io.example.org",
    "https://other.github.io",
    "http://localhost.example.org",
    "http://127.0.0.1.example.org:5173",
    "null",
]


@pytest.mark.parametrize("origin", FOREIGN_ORIGINS)
def test_a_page_on_another_origin_gets_no_permission_to_post(tmp_path: Path, origin: str) -> None:
    with running_helper(tmp_path / "cache", "0.1.0") as helper_url:
        headers = preflight(helper_url, origin)

    assert headers["Access-Control-Allow-Origin"] is None
    assert headers["Access-Control-Allow-Methods"] is None
    assert headers["Access-Control-Allow-Private-Network"] is None


def test_a_file_posted_from_another_origin_is_refused_unconverted(tmp_path: Path) -> None:
    # A text/plain POST needs no preflight, so the helper itself must refuse it.
    with running_helper(tmp_path / "cache", "0.1.0") as helper_url:
        request = urllib.request.Request(
            f"{helper_url}/convert?name={EXAMPLE.name}",
            data=EXAMPLE.read_bytes(),
            headers={"Content-Type": "text/plain", "Origin": "https://example.org"},
            method="POST",
        )
        with pytest.raises(urllib.error.HTTPError) as refused:
            urllib.request.urlopen(request)

    assert refused.value.code == 403
    assert refused.value.headers["Access-Control-Allow-Origin"] is None
    assert [path.name for path in (tmp_path / "cache").iterdir()] == []


def test_a_file_the_core_cannot_read_is_refused_with_the_reason(tmp_path: Path) -> None:
    source = tmp_path / "notes.txt"
    source.write_text("not a Microstructure")

    with running_helper(tmp_path / "cache", "0.1.0") as helper_url:
        try:
            post_raw_file(helper_url, source)
        except urllib.error.HTTPError as error:
            status, reason = error.code, error.read().decode()
            cors = error.headers["Access-Control-Allow-Origin"]
        else:
            raise AssertionError("the helper accepted a text file")

    assert status == 422
    assert reason.startswith("notes.txt: unsupported file type '.txt'")
    assert cors == PAGE_ORIGIN


def test_a_second_helper_cannot_take_the_port_of_a_running_one(tmp_path: Path) -> None:
    # The web app finds the helper by its port, so two helpers on one port would race silently.
    # On Windows SO_REUSEADDR alone would let the second bind it.
    first = make_server(tmp_path / "cache", "0.1.0", port=0)
    try:
        with pytest.raises(OSError):
            make_server(tmp_path / "cache", "0.1.0", port=first.server_address[1])
    finally:
        first.server_close()
