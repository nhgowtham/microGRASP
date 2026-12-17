"""Entry point of the packaged desktop app: opens the window, or runs a `micrograsp` command."""

import sys

from micrograsp.cli import main
from micrograsp.desktop import show_errors_in_dialog


def show_error_dialog(text: str) -> None:
    """Show text in a Windows error dialog."""
    import ctypes

    ctypes.windll.user32.MessageBoxW(None, text, "microGRASP", 0x10)  # 0x10: MB_ICONERROR


if __name__ == "__main__":
    # Started from the desktop menu (no arguments): open the window. With arguments, the same
    # program is the `micrograsp` command line, so `microGRASP convert ...` works too.
    if len(sys.argv) == 1:
        sys.argv.append("desktop")
    if sys.stderr is None:
        # The windowed Windows build has no console, so its error messages would go nowhere.
        show_errors_in_dialog(main, show_error_dialog)
    else:
        main()
