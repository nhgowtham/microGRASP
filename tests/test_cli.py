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


def test_convert_reads_a_lab_hdf5_file_through_its_mapping_file(tmp_path: Path) -> None:
    command = Path(sys.executable).parent / "micrograsp"
    examples = Path(__file__).parents[1] / "examples" / "hdf5"
    source = tmp_path / "scan.h5"
    shutil.copy(examples / "synthetic_lab_10x8x6.h5", source)
    mapping_path = examples / "synthetic_lab_10x8x6.mapping.toml"

    result = subprocess.run(
        [command, "convert", source, "--mapping", mapping_path], capture_output=True, text=True
    )

    assert result.returncode == 0, result.stderr
    assert (tmp_path / "scan.bundle" / "grains.json").is_file()


def test_convert_reports_a_dataset_the_mapping_file_names_but_the_file_lacks(
    tmp_path: Path,
) -> None:
    command = Path(sys.executable).parent / "micrograsp"
    examples = Path(__file__).parents[1] / "examples" / "hdf5"
    mapping_path = tmp_path / "lab.mapping.toml"
    mapping_path.write_text(
        (examples / "synthetic_lab_10x8x6.mapping.toml")
        .read_text()
        .replace("/scan/grains/phase", "/scan/grains/phase_id")
    )

    result = subprocess.run(
        [command, "convert", examples / "synthetic_lab_10x8x6.h5", "--mapping", mapping_path],
        capture_output=True,
        text=True,
    )

    assert result.returncode == 1
    assert "phases names dataset '/scan/grains/phase_id'" in result.stderr
    assert "Traceback" not in result.stderr
