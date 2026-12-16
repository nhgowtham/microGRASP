"""Tests for the `micrograsp` command."""

import shutil
import subprocess
import sys
import tomllib
from pathlib import Path

PYPROJECT = Path(__file__).parents[1] / "pyproject.toml"
EXAMPLE = Path(__file__).parents[1] / "examples" / "dream3d" / "synthetic_cubic_24x20x16.dream3d"


def test_version_flag_prints_project_version() -> None:
    # Run the installed console script, so the entry point in pyproject.toml is exercised too.
    command = Path(sys.executable).parent / "micrograsp"
    project_version = tomllib.loads(PYPROJECT.read_text())["project"]["version"]

    result = subprocess.run([command, "--version"], capture_output=True, text=True, check=True)

    assert result.stdout.strip() == f"micrograsp {project_version}"


def test_convert_writes_a_bundle_next_to_the_source(tmp_path: Path) -> None:
    command = Path(sys.executable).parent / "micrograsp"
    source = tmp_path / "sample.dream3d"
    shutil.copy(EXAMPLE, source)

    result = subprocess.run([command, "convert", source], capture_output=True, text=True)

    assert result.returncode == 0, result.stderr
    assert (tmp_path / "sample.bundle" / "grains.json").is_file()
    assert (tmp_path / "sample.bundle" / "ids.bin").is_file()
    assert "sample.bundle" in result.stdout
