"""The `micrograsp` command line interface."""

import argparse
from importlib.metadata import version


def main() -> None:
    """Run the `micrograsp` command with the process arguments."""
    parser = argparse.ArgumentParser(prog="micrograsp")
    parser.add_argument(
        "--version", action="version", version=f"micrograsp {version('micrograsp')}"
    )
    parser.parse_args()
