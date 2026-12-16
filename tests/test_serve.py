"""Tests for the local helper (`micrograsp serve`): raw files in, cached Bundles out."""

import json
import threading
import urllib.error
import urllib.request
from collections.abc import Generator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from micrograsp.server import make_server

EXAMPLE = Path(__file__).parents[1] / "examples" / "dream3d" / "synthetic_cubic_24x20x16.dream3d"
PAGE_ORIGIN = "https://example.org"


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
        assert response.headers["Access-Control-Allow-Origin"] == "*"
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


def test_the_helper_answers_the_browsers_preflight_for_a_page_on_another_origin(
    tmp_path: Path,
) -> None:
    with running_helper(tmp_path / "cache", "0.1.0") as helper_url:
        request = urllib.request.Request(
            f"{helper_url}/convert?name=sample.dream3d",
            headers={
                "Origin": PAGE_ORIGIN,
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "content-type",
                "Access-Control-Request-Private-Network": "true",
            },
            method="OPTIONS",
        )
        with urllib.request.urlopen(request) as response:
            headers = response.headers

    assert headers["Access-Control-Allow-Origin"] == "*"
    assert "POST" in headers["Access-Control-Allow-Methods"]
    assert "content-type" in headers["Access-Control-Allow-Headers"].lower()
    assert headers["Access-Control-Allow-Private-Network"] == "true"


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
    assert cors == "*"
