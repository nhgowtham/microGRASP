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
    path: Path,
    feature_ids_zyx: npt.NDArray[np.int32],
    euler_rad: npt.NDArray[np.float64],
    feature_phases: list[int] | None = None,
    crystal_structures: list[int] | None = None,
) -> None:
    """Write a minimal DREAM3D 6.x file with unit spacing; row 0 of eulers and phases is a dummy.

    By default every Grain is in phase 1, which is cubic m-3m. crystal_structures uses
    DREAM3D's enum (0 hexagonal 6/mmm, 1 cubic m-3m, 999 unknown for the dummy phase 0).
    """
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
        if feature_phases is not None:
            phases[:, 0] = feature_phases
        phases[0] = 0
        feature.create_dataset("Phases", data=phases)
        ensemble = container.create_group("CellEnsembleData")
        ensemble.attrs["AttributeMatrixType"] = np.array([11], np.uint32)
        structures = [999, 1] if crystal_structures is None else crystal_structures
        ensemble.create_dataset("CrystalStructures", data=np.array(structures, np.uint32)[:, None])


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


# Known orientations, Bunge (phi1, Phi, phi2) in radians. Grains 1-3 are cubic (phase 1),
# grain 4 is hexagonal (phase 2) with the same orientation as grain 2.
KNOWN_EULER_RAD = np.array(
    [[0, 0, 0], [0, 0, 0], [0.5, 1.0, 1.5], [5.830419, 1.0553297, 3.6165824], [0.5, 1.0, 1.5]]
)


@pytest.fixture(scope="module")
def known_orientations_bundle(tmp_path_factory: pytest.TempPathFactory) -> dict[str, Any]:
    """Convert a file of four slab Grains with the known orientations above."""
    tmp_path = tmp_path_factory.mktemp("known")
    feature_ids = np.repeat(np.arange(1, 5, dtype=np.int32), 2)[None, None, :].repeat(3, 0)
    write_dream3d_6x(
        tmp_path / "known.dream3d",
        np.repeat(feature_ids, 2, axis=1),
        KNOWN_EULER_RAD,
        feature_phases=[0, 1, 1, 1, 2],
        crystal_structures=[999, 1, 0],
    )
    convert(tmp_path / "known.dream3d", tmp_path / "bundle")
    table, _ = open_bundle(tmp_path / "bundle")
    return table


def test_ipf_colours_of_known_orientations_match_orix_reference_values(
    known_orientations_bundle: dict[str, Any],
) -> None:
    table = known_orientations_bundle

    # Reference values: orix 0.15.0 IPFColorKeyTSL, sRGB components in [0, 1].
    # The identity orientation puts the sample axes on cube axes: red for X, Y and Z.
    for direction in ("ipf_x", "ipf_y", "ipf_z"):
        assert grain(table, 1)["colours"][direction] == pytest.approx([1, 0, 0], abs=1e-4)
    assert grain(table, 2)["colours"]["ipf_x"] == pytest.approx([1, 0.777826, 0.827985], abs=1e-4)
    assert grain(table, 2)["colours"]["ipf_y"] == pytest.approx([0.408317, 0.231889, 1], abs=1e-4)
    assert grain(table, 2)["colours"]["ipf_z"] == pytest.approx([0.649033, 1, 0.274395], abs=1e-4)
    assert grain(table, 3)["colours"]["ipf_z"] == pytest.approx([0.543485, 0.355672, 1], abs=1e-4)
    # The same orientation in a hexagonal (6/mmm) phase is coloured with the hexagonal key.
    assert grain(table, 4)["colours"]["ipf_z"] == pytest.approx([0.993235, 1, 0.256351], abs=1e-4)
    assert grain(table, 4)["colours"]["ipf_y"] == pytest.approx([1, 0.53329, 0.648194], abs=1e-4)


def test_dream3d_reader_round_trips_a_known_orientation(
    known_orientations_bundle: dict[str, Any],
) -> None:
    entry = grain(known_orientations_bundle, 2)  # Bunge Euler (0.5, 1.0, 1.5) rad

    # damask.Rotation.from_Euler_angles([0.5, 1.0, 1.5]).quaternion:
    assert entry["quaternion"] == pytest.approx(
        [0.47415988, 0.42073549, -0.22984885, 0.73846026], abs=1e-6
    )
    q0, q1, q2, q3 = entry["quaternion"]
    # Passive (sample to crystal) rotation matrix of a P = -1 quaternion, as damask's as_matrix().
    sample_to_crystal = [
        [1 - 2 * (q2**2 + q3**2), 2 * (q1 * q2 + q0 * q3), 2 * (q1 * q3 - q0 * q2)],
        [2 * (q1 * q2 - q0 * q3), 1 - 2 * (q1**2 + q3**2), 2 * (q2 * q3 + q0 * q1)],
        [2 * (q1 * q3 + q0 * q2), 2 * (q2 * q3 - q0 * q1), 1 - 2 * (q1**2 + q2**2)],
    ]
    # The same rotation as DAMASK and orix give for these Euler angles.
    expected = [[-0.1963, 0.5069, 0.8394], [-0.8937, -0.4447, 0.0595], [0.4034, -0.7385, 0.5403]]
    for row, expected_row in zip(sample_to_crystal, expected, strict=True):
        assert row == pytest.approx(expected_row, abs=1e-4)
    assert entry["euler_bunge_deg"] == pytest.approx(np.degrees([0.5, 1.0, 1.5]), abs=1e-4)


def test_grain_table_gives_each_grain_a_phase_colour_and_a_random_colour(
    known_orientations_bundle: dict[str, Any], tmp_path: Path
) -> None:
    table = known_orientations_bundle
    phase_colours = {g["id"]: g["colours"]["phase"] for g in table["grains"]}
    random_colours = [tuple(g["colours"]["random"]) for g in table["grains"]]

    # Grains 1-3 are phase 1, grain 4 is phase 2.
    assert phase_colours[1] == phase_colours[2] == phase_colours[3]
    assert phase_colours[4] != phase_colours[1]
    assert len(set(random_colours)) == len(random_colours)
    for g in table["grains"]:
        for rgb in g["colours"].values():
            assert len(rgb) == 3
            assert all(0 <= c <= 1 for c in rgb)

    # Random colours depend on the grain ID only, so a re-conversion gives the same colours.
    feature_ids = np.full((2, 2, 2), 3, np.int32)
    write_dream3d_6x(tmp_path / "one.dream3d", feature_ids, np.zeros((4, 3)))
    convert(tmp_path / "one.dream3d", tmp_path / "bundle")
    other, _ = open_bundle(tmp_path / "bundle")
    assert grain(other, 3)["colours"]["random"] == grain(table, 3)["colours"]["random"]


def test_metadata_records_each_phase_symmetry_and_the_colour_key(
    known_orientations_bundle: dict[str, Any],
) -> None:
    metadata = known_orientations_bundle["metadata"]

    assert metadata["phases"] == {"1": {"laue_group": "m-3m"}, "2": {"laue_group": "6/mmm"}}
    assert "IPFColorKeyTSL" in metadata["colours"]
    assert "sRGB" in metadata["colours"]


def test_a_grain_in_a_phase_of_unknown_crystal_structure_is_refused(tmp_path: Path) -> None:
    feature_ids = np.ones((2, 2, 2), np.int32)
    write_dream3d_6x(
        tmp_path / "unknown.dream3d", feature_ids, np.zeros((2, 3)), [0, 1], [999, 999]
    )

    with pytest.raises(ValueError, match="phase 1 has no known crystal structure"):
        convert(tmp_path / "unknown.dream3d", tmp_path / "bundle")
