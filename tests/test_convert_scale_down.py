"""Convert seam: Microstructures above the target size are scaled down, tiny Grains dropped.

The oversized input is 202 x 200 x 200 voxels (just over 200³), so it is scaled down by a
factor of 2 to 101 x 100 x 100. Its Grains are boxes aligned to even voxel indices, so their
volumes are unchanged by the scaling and can be worked out by hand.
"""

import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from bundle_reading import grain, open_bundle
from micrograsp.convert import convert
from test_convert_dream3d import write_dream3d_6x


@pytest.fixture(scope="module")
def oversized_source(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """An oversized DREAM3D file: Grain 1 at x < 100, Grain 2 at x >= 100, unit spacing.

    Grain 3 (16 voxels) keeps only 2 voxels after scaling down by 2 and Grain 4 (1 voxel, at
    odd indices) none, so both fall below the minimum voxel count.
    """
    feature_ids = np.ones((200, 200, 202), np.int32)
    feature_ids[:, :, 100:] = 2
    feature_ids[10:12, 10:12, 10:14] = 3
    feature_ids[21, 21, 21] = 4
    source = tmp_path_factory.mktemp("oversized") / "oversized.dream3d"
    write_dream3d_6x(source, feature_ids, np.zeros((5, 3)))
    return source


@pytest.fixture(scope="module")
def oversized_bundle(
    oversized_source: Path, tmp_path_factory: pytest.TempPathFactory
) -> tuple[dict[str, Any], Any]:
    bundle_dir = tmp_path_factory.mktemp("bundle")
    convert(oversized_source, bundle_dir)
    return open_bundle(bundle_dir)


def test_oversized_microstructure_is_scaled_down_within_the_target_size(
    oversized_bundle: Any,
) -> None:
    table, ids = oversized_bundle

    assert ids.shape == (100, 100, 101)
    assert table["metadata"]["spacing_um"] == pytest.approx([2.0, 2.0, 2.0])
    assert grain(table, 2)["volume_um3"] == pytest.approx(102 * 200 * 200)


def test_scaling_down_is_recorded_in_the_bundle_metadata(oversized_bundle: Any) -> None:
    table, _ = oversized_bundle

    assert table["metadata"]["scaled_down"] == {
        "factor": 2,
        "source_shape_zyx": [200, 200, 202],
        "shape_zyx": [100, 100, 101],
        "target_voxels": 8_000_000,
        "min_grain_voxels": 8,
        "grains_dropped": 2,
    }


def test_microstructure_within_the_target_size_is_not_scaled_down(tmp_path: Path) -> None:
    feature_ids = np.ones((4, 4, 4), np.int32)
    write_dream3d_6x(tmp_path / "small.dream3d", feature_ids, np.zeros((2, 3)))

    convert(tmp_path / "small.dream3d", tmp_path / "bundle")
    table, ids = open_bundle(tmp_path / "bundle")

    assert ids.shape == (4, 4, 4)
    assert table["metadata"]["scaled_down"] is None


def test_grains_below_the_minimum_voxel_count_are_dropped(oversized_bundle: Any) -> None:
    table, ids = oversized_bundle

    assert [g["id"] for g in table["grains"]] == [1, 2]
    assert set(np.unique(ids).tolist()) == {0, 1, 2}
    assert np.count_nonzero(ids == 0) == 2
    assert table["metadata"]["scaled_down"]["grains_dropped"] == 2


def test_more_than_65535_grains_after_scaling_down_is_refused(tmp_path: Path) -> None:
    # 41³ single-voxel Grains: small enough not to be scaled down, so all 68,921 remain.
    feature_ids = np.arange(1, 41**3 + 1, dtype=np.int32).reshape(41, 41, 41)
    write_dream3d_6x(tmp_path / "many.dream3d", feature_ids, np.zeros((41**3 + 1, 3)))

    with pytest.raises(ValueError, match="68,921 Grains remain.*at most 65,535"):
        convert(tmp_path / "many.dream3d", tmp_path / "bundle")


def test_convert_command_reports_the_scaling_down_on_screen(
    oversized_source: Path, tmp_path: Path
) -> None:
    command = Path(sys.executable).parent / "micrograsp"
    source = tmp_path / "big.dream3d"
    shutil.copy(oversized_source, source)

    result = subprocess.run([command, "convert", source], capture_output=True, text=True)

    assert result.returncode == 0, result.stderr
    assert "Scaled down by 2: 202 x 200 x 200 -> 101 x 100 x 100 voxels (x, y, z)" in result.stdout
    assert "dropped 2 Grains below 8 voxels" in result.stdout


def test_scaled_down_grains_keep_their_phase_symmetry_and_colours(oversized_bundle: Any) -> None:
    table, _ = oversized_bundle

    assert table["metadata"]["phases"] == {"1": {"laue_group": "m-3m"}}
    # All Grains have the identity orientation (Euler 0, 0, 0): red in every cubic IPF key.
    for g in table["grains"]:
        assert g["colours"]["ipf_z"] == pytest.approx([1, 0, 0], abs=1e-4)
