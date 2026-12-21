"""Desktop app: the identical web app in a pywebview window, with the local helper alongside.

There is no desktop-only viewer code. The built web app (web/dist) is served on
http://127.0.0.1:<free port>, an origin the helper already allows (server.ALLOWED_ORIGINS) and a
secure context, so the webcam works; a file:// page would send Origin "null", which sandboxed
frames of any website can send too. A raw file dropped on the window takes the web app's usual
path: it is posted to the helper, which this process runs on its fixed port, converted and shown.
"""

import io
import sys
import threading
from collections.abc import Callable
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from micrograsp.server import HelperServer

# Where the installer puts the built web app, beside this module (desktop/build-linux.sh).
BUNDLED_WEB_APP = Path(__file__).parent / "webapp"

WEBVIEW2_DOWNLOAD = "https://developer.microsoft.com/microsoft-edge/webview2/"


class _WebAppHandler(SimpleHTTPRequestHandler):
    # Set, not left to the system's MIME table: module scripts load only with a JavaScript type,
    # and MediaPipe streams its Wasm only when served as application/wasm.
    extensions_map = {
        ".html": "text/html",
        ".js": "text/javascript",
        ".css": "text/css",
        ".json": "application/json",
        ".wasm": "application/wasm",
        ".png": "image/png",
        ".svg": "image/svg+xml",
        "": "application/octet-stream",
    }

    def log_message(self, format: str, *args: object) -> None:
        pass


def run_desktop(helper: HelperServer, web_app: Path, show_window: Callable[[str], None]) -> None:
    """Serve web_app and run helper while show_window(page URL) shows it; stop both once it returns.

    show_window blocks until the user closes the window.
    """
    page = ThreadingHTTPServer(("127.0.0.1", 0), partial(_WebAppHandler, directory=str(web_app)))
    threads = [threading.Thread(target=server.serve_forever) for server in (page, helper)]
    for thread in threads:
        thread.start()
    try:
        show_window(f"http://127.0.0.1:{page.server_address[1]}/")
    finally:
        for server in (page, helper):
            server.shutdown()
            server.server_close()
        for thread in threads:
            thread.join()


class WindowUnavailable(Exception):
    """The window cannot open on this machine; the message says what to install."""


def open_window(page_url: str) -> None:
    """Show page_url in a window with webcam and WebGL2; block until it closes.

    The window is WebView2 on Windows and Qt WebEngine elsewhere. Raises WindowUnavailable if
    that is missing, rather than letting pywebview fall back to a toolkit without them.
    """
    # Imported here: only the desktop app needs a window toolkit.
    try:
        if sys.platform == "win32":
            gui = "edgechromium"
            from webview.platforms.winforms import renderer
        else:
            gui = "qt"
            import PyQt6.QtWebEngineWidgets  # noqa: F401  # pyright: ignore[reportMissingImports, reportUnusedImport]
        import webview
    except ImportError as error:
        raise WindowUnavailable(
            f"{error}; install the desktop extra (`uv sync --extra desktop`)"
        ) from error
    if sys.platform == "win32" and renderer != "edgechromium":
        raise WindowUnavailable(
            f"the Microsoft Edge WebView2 Runtime is not installed; get it from {WEBVIEW2_DOWNLOAD}"
        )

    # pywebview leaves one of create_window's parameter types unannotated.
    webview.create_window(  # pyright: ignore[reportUnknownMemberType]
        "microGRASP", page_url, width=1280, height=800
    )
    webview.start(gui=gui)


def show_errors_in_dialog(run: Callable[[], None], show_error: Callable[[str], None]) -> None:
    """Call run(); if it exits with an error, show_error(what it wrote to stderr) and re-raise.

    For an app without a console (the windowed Windows build), where stderr goes nowhere.
    """
    console, sys.stderr = sys.stderr, io.StringIO()
    try:
        run()
    except SystemExit as exit_:
        if exit_.code not in (None, 0):
            show_error(sys.stderr.getvalue().strip())
        raise
    finally:
        sys.stderr = console
