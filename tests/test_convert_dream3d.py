"""Convert seam: DREAM3D 6.x files in, Bundles out.

The example file was made with DREAM3D 6.5 (PipelineRunner, SIMPL 1.2.828) from
`examples/dream3d/synthetic_cubic_24x20x16.pipeline.json`, a modified copy of DREAM3D's
prebuilt "(01) Single Cubic Phase Equiaxed" pipeline (DREAM.3D, BSD-style licence,
https://github.com/BlueQuartzSoftware/DREAM3D). Re-running it gives a different random
Microstructure, so the committed file, not the pipeline, is the fixture.
Its grid is non-cubic, with unequal spacing and a non-zero origin, so swapped axes or a
misplaced origin fail. Expected values below were read once from DREAM3D's own feature
arrays (Volumes, Centroids, NeighborList, SurfaceFeatures), and quaternions from
`damask.Rotation.from_Euler_angles`.
"""

import json
from importlib.metadata import version
from pathlib import Path
from typing import Any

import h5py  # pyright: ignore[reportMissingTypeStubs]
import numpy as np
import numpy.typing as npt
import pytest
import zstandard
from micrograsp.convert import convert

EXAMPLE = Path(__file__).parents[1] / "examples" / "dream3d" / "synthetic_cubic_24x20x16.dream3d"


def open_bundle(bundle_dir: Path) -> tuple[dict[str, Any], npt.NDArray[np.uint16]]:
    """Read a Bundle's grain table document and its ID volume, as the viewer would."""
    table: dict[str, Any] = json.loads((bundle_dir / "grains.json").read_text())
    id_volume_meta = table["metadata"]["id_volume"]
    raw = zstandard.ZstdDecompressor().decompress(
        (bundle_dir / id_volume_meta["file"]).read_bytes()
    )
    shape_zyx: list[int] = id_volume_meta["shape_zyx"]
    ids = np.frombuffer(raw, dtype=np.dtype("<u2")).reshape(shape_zyx)
    return table, ids


def grain(table: dict[str, Any], grain_id: int) -> dict[str, Any]:
    """Return the grain-table entry with this ID."""
    (entry,) = [g for g in table["grains"] if g["id"] == grain_id]
    return entry


@pytest.fixture(scope="module")
def example_bundle(tmp_path_factory: pytest.TempPathFactory) -> tuple[dict[str, Any], Any]:
    bundle_dir = tmp_path_factory.mktemp("bundle")
    convert(EXAMPLE, bundle_dir)
    return open_bundle(bundle_dir)


def test_grain_table_lists_every_grain_with_its_volume(example_bundle: Any) -> None:
    table, _ = example_bundle

    assert [g["id"] for g in table["grains"]] == list(range(1, 25))
    assert grain(table, 21)["volume_um3"] == pytest.approx(142.5)
    assert grain(table, 4)["volume_um3"] == pytest.approx(446.25)


def test_id_volume_holds_one_grain_id_per_voxel(example_bundle: Any) -> None:
    table, ids = example_bundle

    assert ids.shape == (16, 20, 24)
    voxel_volume_um3 = 1.0 * 1.25 * 1.5
    assert np.count_nonzero(ids == 21) * voxel_volume_um3 == pytest.approx(142.5)
    assert set(np.unique(ids).tolist()) == {g["id"] for g in table["grains"]}


def test_grain_table_gives_centroid_and_equivalent_diameter(example_bundle: Any) -> None:
    table, _ = example_bundle

    # Centroids are voxel-centre means in µm, (x, y, z), including the file's origin.
    assert grain(table, 21)["centroid_um"] == pytest.approx([16.342106, 8.052631, 10.842105])
    assert grain(table, 4)["centroid_um"] == pytest.approx([8.155462, 17.672270, 6.304622])
    # Diameter of the sphere with the Grain's volume: (6 * 142.5 / pi) ** (1/3).
    assert grain(table, 21)["equivalent_diameter_um"] == pytest.approx(6.480454)


def test_grain_table_gives_face_neighbours_and_surface_flag(example_bundle: Any) -> None:
    table, _ = example_bundle

    assert grain(table, 21)["neighbours"] == [3, 15, 16, 19, 22, 23, 24]
    assert grain(table, 4)["neighbours"] == [6, 13, 22, 23, 24]
    assert grain(table, 21)["on_surface"] is False
    assert grain(table, 4)["on_surface"] is True
    assert sum(g["on_surface"] for g in table["grains"]) == 23


def test_orientations_use_the_adr_0002_quaternion_convention(example_bundle: Any) -> None:
    table, _ = example_bundle

    # DREAM3D stores Grain 21 as Bunge Euler (2.2022672, 2.1163077, 4.0798826) rad; DAMASK gives:
    assert grain(table, 21)["quaternion"] == pytest.approx(
        [0.4904817, -0.5148103, 0.7031344, -0.0002540], abs=1e-6
    )
    assert grain(table, 4)["quaternion"] == pytest.approx(
        [0.8488261, -0.1036231, -0.4269367, 0.2940775], abs=1e-6
    )
    assert all(g["quaternion"][0] >= 0 for g in table["grains"])


def test_grain_table_gives_phase_and_bunge_euler_angles_in_degrees(example_bundle: Any) -> None:
    table, _ = example_bundle

    assert grain(table, 21)["phase"] == 1
    assert grain(table, 21)["euler_bunge_deg"] == pytest.approx(
        [126.180614, 121.255501, 233.760055], abs=1e-4
    )
    assert grain(table, 4)["euler_bunge_deg"] == pytest.approx(
        [275.466119, 52.122553, 122.751367], abs=1e-4
    )


def write_dream3d_6x(
    path: Path, feature_ids_zyx: npt.NDArray[np.int32], euler_rad: npt.NDArray[np.float64]
) -> None:
    """Write a minimal DREAM3D 6.x file: unit spacing, one cubic phase, row 0 of eulers a dummy."""
    nz, ny, nx = feature_ids_zyx.shape
    n_features = len(euler_rad)
    f: Any
    with h5py.File(path, "w") as f:
        f.attrs["FileVersion"] = np.bytes_("7.0")
        container = f.create_group("DataContainers/VoxelDataContainer")
        geometry = container.create_group("_SIMPL_GEOMETRY")
        geometry.attrs["GeometryTypeName"] = np.bytes_("ImageGeometry")
        geometry.create_dataset("DIMENSIONS", data=np.array([nx, ny, nz], np.int64))
        geometry.create_dataset("SPACING", data=np.ones(3, np.float32))
        geometry.create_dataset("ORIGIN", data=np.zeros(3, np.float32))
        cell = container.create_group("CellData")
        cell.attrs["AttributeMatrixType"] = np.array([3], np.uint32)
        cell.create_dataset("FeatureIds", data=feature_ids_zyx.astype(np.int32)[..., None])
        feature = container.create_group("CellFeatureData")
        feature.attrs["AttributeMatrixType"] = np.array([7], np.uint32)
        feature.create_dataset("EulerAngles", data=euler_rad.astype(np.float32))
        phases = np.ones((n_features, 1), np.int32)
        phases[0] = 0
        feature.create_dataset("Phases", data=phases)


def test_grain_id_0_is_matrix_or_void_not_a_grain(tmp_path: Path) -> None:
    feature_ids = np.ones((5, 6, 7), np.int32)
    feature_ids[:, :, 4:] = 2
    feature_ids[2, 3, 2] = 3  # an interior Grain ...
    feature_ids[2, 3, 3] = 0  # ... next to a void voxel
    feature_ids[0] = 0  # and a matrix layer at the bottom
    write_dream3d_6x(tmp_path / "void.dream3d", feature_ids, np.zeros((4, 3)))

    convert(tmp_path / "void.dream3d", tmp_path / "bundle")
    table, ids = open_bundle(tmp_path / "bundle")

    assert [g["id"] for g in table["grains"]] == [1, 2, 3]
    assert grain(table, 1)["neighbours"] == [2, 3]
    assert grain(table, 3)["neighbours"] == [1]
    assert grain(table, 3)["on_surface"] is True
    assert np.count_nonzero(ids == 0) == 6 * 7 + 1


def test_metadata_records_format_version_source_and_conventions(example_bundle: Any) -> None:
    table, _ = example_bundle
    metadata = table["metadata"]

    assert metadata["bundle_format_version"] == 1
    assert metadata["micrograsp_version"] == version("micrograsp")
    assert metadata["source_file"] == "synthetic_cubic_24x20x16.dream3d"
    assert metadata["spacing_um"] == pytest.approx([1.0, 1.25, 1.5])
    assert metadata["origin_um"] == pytest.approx([5.0, -3.0, 2.0])
    assert "P = -1" in metadata["orientation_convention"]
    assert metadata["id_volume"]["dtype"] == "uint16"
    assert metadata["id_volume"]["compression"] == "zstd"


def test_grain_ids_too_large_for_16_bits_are_refused(tmp_path: Path) -> None:
    feature_ids = np.ones((2, 2, 2), np.int32)
    feature_ids[0, 0, 0] = 65_536
    write_dream3d_6x(tmp_path / "big.dream3d", feature_ids, np.zeros((65_537, 3)))

    with pytest.raises(ValueError, match="65535"):
        convert(tmp_path / "big.dream3d", tmp_path / "bundle")
