"""Entry point of the packaged desktop app: opens the window, or runs a `micrograsp` command."""

import sys

from micrograsp.cli import main

if __name__ == "__main__":
    # Started from the desktop menu (no arguments): open the window. With arguments, the same
    # program is the `micrograsp` command line, so `microGRASP convert ...` works too.
    if len(sys.argv) == 1:
        sys.argv.append("desktop")
    main()
