"""Tests for the desktop app: the web app in a window, with the local helper converting drops.

The window itself (pywebview, Qt WebEngine) is the GUI boundary, so a fake window stands in for
it: it acts as the page would, fetching the web app and posting a dropped raw file to the helper.
"""

import importlib.util
import json
import os
import socket
import subprocess
import sys
import types
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import pytest
from micrograsp.desktop import WindowUnavailable, open_window, run_desktop, show_errors_in_dialog
from micrograsp.server import DEFAULT_PORT, make_server

EXAMPLE = Path(__file__).parents[1] / "examples" / "dream3d" / "synthetic_cubic_24x20x16.dream3d"


def make_web_app(folder: Path) -> Path:
    """A stand-in for the built web app (web/dist): a page, a module script, Wasm and the model."""
    (folder / "assets").mkdir(parents=True)
    (folder / "index.html").write_text("<!doctype html><title>microGRASP</title>")
    (folder / "assets" / "index.js").write_text("export {};")
    (folder / "assets" / "vision_wasm_internal.wasm").write_bytes(b"\0asm\1\0\0\0")
    (folder / "assets" / "hand_landmarker.task").write_bytes(b"model")
    return folder


def page_origin(page_url: str) -> str:
    """The origin of the page at page_url, as the browser sends it in an Origin header."""
    parts = urlsplit(page_url)
    return f"{parts.scheme}://{parts.netloc}"


def drop_raw_file(helper_url: str, origin: str, source: Path) -> dict[str, Any]:
    """Post a raw file to the helper as the page does when a file is dropped on it."""
    request = urllib.request.Request(
        f"{helper_url}/convert?name={source.name}",
        data=source.read_bytes(),
        headers={"Content-Type": "application/octet-stream", "Origin": origin},
        method="POST",
    )
    with urllib.request.urlopen(request) as response:
        answer: dict[str, Any] = json.load(response)
    return answer


def test_a_raw_file_dropped_in_the_window_is_converted_and_served(tmp_path: Path) -> None:
    web_app = make_web_app(tmp_path / "web")
    helper = make_server(tmp_path / "cache", "0.1.0", port=0)
    helper_url = f"http://127.0.0.1:{helper.server_address[1]}"
    seen: dict[str, Any] = {}

    def fake_window(page_url: str) -> None:
        with urllib.request.urlopen(page_url) as response:
            seen["page"] = response.read().decode()
        answer = drop_raw_file(helper_url, page_origin(page_url), EXAMPLE)
        with urllib.request.urlopen(f"{helper_url}{answer['bundle']}grains.json") as response:
            seen["grain_table"] = json.load(response)
        seen["page_url"] = page_url

    run_desktop(helper, web_app, fake_window)

    assert "<title>microGRASP</title>" in seen["page"]
    assert seen["grain_table"]["metadata"]["source_file"] == EXAMPLE.name
    page_url: str = seen["page_url"]
    assert urlsplit(page_url).hostname == "127.0.0.1"


def test_closing_the_window_stops_the_page_and_the_helper(tmp_path: Path) -> None:
    helper = make_server(tmp_path / "cache", "0.1.0", port=0)
    helper_url = f"http://127.0.0.1:{helper.server_address[1]}"
    urls: list[str] = []

    run_desktop(helper, make_web_app(tmp_path / "web"), urls.append)

    for url in (urls[0], f"{helper_url}/bundles/{'0' * 64}/grains.json"):
        with pytest.raises(urllib.error.URLError):
            urllib.request.urlopen(url, timeout=2)


@pytest.mark.parametrize(
    ("path", "content_type"),
    [
        ("assets/index.js", "text/javascript"),
        ("assets/vision_wasm_internal.wasm", "application/wasm"),
        ("assets/hand_landmarker.task", "application/octet-stream"),
    ],
)
def test_the_window_gets_the_web_apps_files_with_types_the_browser_accepts(
    tmp_path: Path, path: str, content_type: str
) -> None:
    # Module scripts load only with a JavaScript type; Wasm streams only as application/wasm.
    web_app = make_web_app(tmp_path / "web")
    expected = (web_app / path).read_bytes()
    seen: dict[str, Any] = {}

    def fake_window(page_url: str) -> None:
        with urllib.request.urlopen(page_url + path) as response:
            seen["type"] = response.headers.get_content_type()
            seen["body"] = response.read()

    run_desktop(make_server(tmp_path / "cache", "0.1.0", port=0), web_app, fake_window)

    assert seen == {"type": content_type, "body": expected}


def test_the_window_serves_nothing_outside_the_web_app(tmp_path: Path) -> None:
    web_app = make_web_app(tmp_path / "web")
    (tmp_path / "secret.txt").write_text("not for the page")
    statuses: list[int] = []

    def fake_window(page_url: str) -> None:
        for path in ("../secret.txt", "%2e%2e/secret.txt", "assets/%2e%2e/%2e%2e/secret.txt"):
            try:
                with urllib.request.urlopen(page_url + path) as response:
                    statuses.append(response.status)
            except urllib.error.HTTPError as error:
                statuses.append(error.code)

    run_desktop(make_server(tmp_path / "cache", "0.1.0", port=0), web_app, fake_window)

    assert statuses == [404, 404, 404]


def test_the_desktop_command_says_where_the_web_app_is_missing(tmp_path: Path) -> None:
    command = Path(sys.executable).parent / "micrograsp"

    result = subprocess.run(
        [command, "desktop", "--web-app", tmp_path / "dist"], capture_output=True, text=True
    )

    assert result.returncode == 1
    assert str(tmp_path / "dist") in result.stderr
    assert "pnpm build" in result.stderr


def test_the_desktop_command_says_when_the_helper_port_is_taken(tmp_path: Path) -> None:
    # The web app looks for the helper on its fixed port, so the desktop app cannot move it.
    command = Path(sys.executable).parent / "micrograsp"
    with socket.socket() as taken:
        try:
            taken.bind(("127.0.0.1", DEFAULT_PORT))
        except OSError:
            pytest.skip(f"port {DEFAULT_PORT} is already in use on this machine")
        taken.listen()
        result = subprocess.run(
            [command, "desktop", "--web-app", make_web_app(tmp_path / "web")],
            capture_output=True,
            text=True,
            env={**os.environ, "XDG_CACHE_HOME": str(tmp_path / "cache")},
            timeout=60,
        )

    assert result.returncode == 1
    assert str(DEFAULT_PORT) in result.stderr
    assert "micrograsp serve" in result.stderr


class FakeWebview(types.ModuleType):
    """Stands in for pywebview on Windows: records the window it is asked for."""

    def __init__(self, renderer: str) -> None:
        super().__init__("webview")
        self.renderer = renderer
        self.calls: list[tuple[str, Any]] = []

    def create_window(self, title: str, url: str, **options: Any) -> None:
        self.calls.append(("create_window", url))

    def start(self, **options: Any) -> None:
        self.calls.append(("start", options))


def fake_pywebview_on_windows(monkeypatch: pytest.MonkeyPatch, renderer: str) -> FakeWebview:
    """Pretend to be on Windows with pywebview finding the given WinForms renderer."""
    webview = FakeWebview(renderer)
    winforms = types.ModuleType("webview.platforms.winforms")
    winforms.renderer = renderer  # pyright: ignore[reportAttributeAccessIssue]
    platforms = types.ModuleType("webview.platforms")
    platforms.winforms = winforms  # pyright: ignore[reportAttributeAccessIssue]
    webview.platforms = platforms  # pyright: ignore[reportAttributeAccessIssue]
    monkeypatch.setitem(sys.modules, "webview", webview)
    monkeypatch.setitem(sys.modules, "webview.platforms", platforms)
    monkeypatch.setitem(sys.modules, "webview.platforms.winforms", winforms)
    monkeypatch.setattr(sys, "platform", "win32")
    return webview


def test_on_windows_the_window_uses_webview2(monkeypatch: pytest.MonkeyPatch) -> None:
    webview = fake_pywebview_on_windows(monkeypatch, "edgechromium")

    open_window("http://127.0.0.1:5000/")

    assert webview.calls == [
        ("create_window", "http://127.0.0.1:5000/"),
        ("start", {"gui": "edgechromium"}),
    ]


def test_on_windows_without_webview2_the_window_says_what_to_install(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Without the WebView2 Runtime pywebview falls back to Internet Explorer: no webcam, no WebGL2.
    webview = fake_pywebview_on_windows(monkeypatch, "mshtml")

    with pytest.raises(WindowUnavailable, match="WebView2 Runtime"):
        open_window("http://127.0.0.1:5000/")

    assert webview.calls == []


@pytest.mark.skipif(
    sys.platform == "win32" or importlib.util.find_spec("PyQt6") is not None,
    reason="needs Linux without the desktop extra, or the real window would open",
)
def test_the_desktop_command_says_what_to_install_when_the_window_cannot_open(
    tmp_path: Path,
) -> None:
    # pywebview is installed (a dev dependency) but Qt WebEngine (the desktop extra) is not.
    command = Path(sys.executable).parent / "micrograsp"
    with socket.socket() as probe:
        try:
            probe.bind(("127.0.0.1", DEFAULT_PORT))
        except OSError:
            pytest.skip(f"port {DEFAULT_PORT} is already in use on this machine")

    result = subprocess.run(
        [command, "desktop", "--web-app", make_web_app(tmp_path / "web")],
        capture_output=True,
        text=True,
        env={**os.environ, "XDG_CACHE_HOME": str(tmp_path / "cache")},
        timeout=60,
    )

    assert result.returncode == 1
    assert "uv sync --extra desktop" in result.stderr


def test_without_a_console_an_error_the_app_prints_is_shown_in_a_dialog() -> None:
    # The windowed Windows build has no stderr, so `micrograsp desktop`'s messages would vanish.
    shown: list[str] = []

    def fails() -> None:
        sys.stderr.write("micrograsp desktop: cannot run the helper on 127.0.0.1:8737\n")
        raise SystemExit(1)

    with pytest.raises(SystemExit) as exit_info:
        show_errors_in_dialog(fails, shown.append)

    assert exit_info.value.code == 1
    assert shown == ["micrograsp desktop: cannot run the helper on 127.0.0.1:8737"]


def test_without_a_console_a_run_that_succeeds_shows_no_dialog() -> None:
    shown: list[str] = []

    show_errors_in_dialog(lambda: None, shown.append)

    assert shown == []
