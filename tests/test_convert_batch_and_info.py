"""Convert seam: `micrograsp convert` on many files; `micrograsp info` on a raw file or Bundle."""

import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
from micrograsp.convert import convert
from test_convert_dream3d import write_dream3d_6x

ROOT = Path(__file__).parents[1]
EXAMPLE = ROOT / "examples" / "dream3d" / "synthetic_cubic_24x20x16.dream3d"
LAB_EXAMPLES = ROOT / "examples" / "hdf5"
COMMAND = Path(sys.executable).parent / "micrograsp"


def run(*args: Path | str) -> subprocess.CompletedProcess[str]:
    return subprocess.run([COMMAND, *args], capture_output=True, text=True)


def test_convert_writes_one_bundle_per_file(tmp_path: Path) -> None:
    sources = [tmp_path / "first.dream3d", tmp_path / "second.dream3d"]
    for source in sources:
        shutil.copy(EXAMPLE, source)

    result = run("convert", *sources)

    assert result.returncode == 0, result.stderr
    for name in ("first", "second"):
        assert (tmp_path / f"{name}.bundle" / "grains.json").is_file()
        assert f"{name}.bundle" in result.stdout


def test_batch_convert_carries_on_past_a_bad_file_and_fails_at_the_end(tmp_path: Path) -> None:
    bad = tmp_path / "notes.txt"
    bad.write_text("not a Microstructure")
    good = tmp_path / "good.dream3d"
    shutil.copy(EXAMPLE, good)

    result = run("convert", bad, good)

    assert result.returncode == 1
    assert "notes.txt" in result.stderr
    assert "unsupported file type" in result.stderr
    assert (tmp_path / "good.bundle" / "grains.json").is_file()
    assert "Traceback" not in result.stderr


def test_info_on_a_raw_file_prints_grain_count_size_and_phases() -> None:
    result = run("info", EXAMPLE)

    assert result.returncode == 0, result.stderr
    # The example is 24 x 20 x 16 voxels of 24 cubic Grains in one phase.
    assert "Grains: 24" in result.stdout
    assert "Size: 24 x 20 x 16 voxels (x, y, z)" in result.stdout
    assert "Voxel size: 1 x 1.25 x 1.5 µm (x, y, z)" in result.stdout
    assert "Phase 1 (m-3m): 24 Grains" in result.stdout
    assert "Scaling down: none needed" in result.stdout


def test_info_on_a_bundle_matches_info_on_its_raw_file(tmp_path: Path) -> None:
    bundle = tmp_path / "cubic.bundle"
    convert(EXAMPLE, bundle)

    raw_lines = run("info", EXAMPLE).stdout.splitlines()
    bundle_result = run("info", bundle)

    assert bundle_result.returncode == 0, bundle_result.stderr
    assert "Scaling down: none" in bundle_result.stdout
    # Everything but the first line (what was read) and the scaling-down line agrees.
    shared = [line for line in raw_lines[1:] if not line.startswith("Scaling down")]
    for line in shared:
        assert line in bundle_result.stdout


def test_info_on_a_zipped_bundle(tmp_path: Path) -> None:
    convert(EXAMPLE, tmp_path / "cubic.bundle")
    zipped = Path(shutil.make_archive(str(tmp_path / "cubic"), "zip", tmp_path / "cubic.bundle"))

    result = run("info", zipped)

    assert result.returncode == 0, result.stderr
    assert "Grains: 24" in result.stdout


def test_info_on_a_lab_hdf5_file_reads_it_through_its_mapping_file() -> None:
    result = run(
        "info",
        LAB_EXAMPLES / "synthetic_lab_10x8x6.h5",
        "--mapping",
        LAB_EXAMPLES / "synthetic_lab_10x8x6.mapping.toml",
    )

    assert result.returncode == 0, result.stderr
    assert "Size: 10 x 8 x 6 voxels (x, y, z)" in result.stdout


def test_info_reports_the_scaling_down_a_raw_file_would_need_and_its_bundle_got(
    tmp_path: Path,
) -> None:
    # 202 x 200 x 200 voxels, just over 200³: halved on conversion. Grain 3 (1 voxel) is dropped.
    feature_ids = np.ones((200, 200, 202), np.int32)
    feature_ids[:, :, 100:] = 2
    feature_ids[21, 21, 21] = 3
    source = tmp_path / "oversized.dream3d"
    write_dream3d_6x(source, feature_ids, np.zeros((4, 3)))
    convert(source, tmp_path / "oversized.bundle")

    raw = run("info", source)
    bundle = run("info", tmp_path / "oversized.bundle")

    assert raw.returncode == 0, raw.stderr
    assert "Grains: 3" in raw.stdout
    assert (
        "Scaling down: would be scaled down by 2: 202 x 200 x 200 -> 101 x 100 x 100" in raw.stdout
    )
    assert "Grains: 2" in bundle.stdout
    assert "Scaling down: scaled down by 2: 202 x 200 x 200 -> 101 x 100 x 100" in bundle.stdout


def test_info_on_something_that_is_neither_raw_nor_a_bundle_says_so(tmp_path: Path) -> None:
    folder = tmp_path / "empty"
    folder.mkdir()

    result = run("info", folder)

    assert result.returncode == 1
    assert "empty" in result.stderr
    assert "Traceback" not in result.stderr
