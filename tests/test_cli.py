"""Tests for the `micrograsp` command."""

import subprocess
import sys
import tomllib
from pathlib import Path

PYPROJECT = Path(__file__).parents[1] / "pyproject.toml"


def test_version_flag_prints_project_version() -> None:
    # Run the installed console script, so the entry point in pyproject.toml is exercised too.
    command = Path(sys.executable).parent / "micrograsp"
    project_version = tomllib.loads(PYPROJECT.read_text())["project"]["version"]

    result = subprocess.run([command, "--version"], capture_output=True, text=True, check=True)

    assert result.stdout.strip() == f"micrograsp {project_version}"
