"""Convert seam: lab-style HDF5 voxel maps plus a mapping file in, Bundles out.

The example file is made by `examples/hdf5/make_synthetic_lab.py`; its docstring gives the
layout. Expected quaternions and IPF colours are the damask and orix reference values already
pinned in test_convert_dream3d.py for Bunge Euler (0.5, 1.0, 1.5) rad.
"""

import json
from pathlib import Path
from typing import Any

import h5py  # pyright: ignore[reportMissingTypeStubs]
import numpy as np
import numpy.typing as npt
import pytest
import zstandard
from micrograsp.convert import convert

EXAMPLES = Path(__file__).parents[1] / "examples" / "hdf5"
EXAMPLE = EXAMPLES / "synthetic_lab_10x8x6.h5"
EXAMPLE_MAPPING = EXAMPLES / "synthetic_lab_10x8x6.mapping.toml"

# damask.Rotation.from_Euler_angles([0.5, 1.0, 1.5]).quaternion
DAMASK_QUAT = [0.47415988, 0.42073549, -0.22984885, 0.73846026]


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
    convert(EXAMPLE, bundle_dir, mapping=EXAMPLE_MAPPING)
    return open_bundle(bundle_dir)


def test_grain_table_lists_every_grain_with_its_volume(example_bundle: Any) -> None:
    table, ids = example_bundle

    assert [g["id"] for g in table["grains"]] == [1, 2, 3, 4]
    # Voxels are 0.5 x 1.5 x 2.0 µm = 1.5 µm³; grain 1 is 6 x 8 x 3 voxels less a 4-voxel void.
    assert grain(table, 1)["volume_um3"] == pytest.approx(140 * 1.5)
    assert grain(table, 2)["volume_um3"] == pytest.approx(144 * 1.5)
    assert grain(table, 3)["volume_um3"] == pytest.approx(96 * 1.5)
    assert ids.shape == (6, 8, 10)
    assert np.count_nonzero(ids == 0) == 4


def test_spacing_and_origin_come_from_the_mapping_file(example_bundle: Any) -> None:
    table, _ = example_bundle
    metadata = table["metadata"]

    assert metadata["spacing_um"] == pytest.approx([0.5, 1.5, 2.0])
    assert metadata["origin_um"] == pytest.approx([10.0, 0.0, -4.0])
    # Grain 3 fills voxels x 6-9, y 0-3, z 0-5: mean centre 4, 3, 6 µm from the origin.
    assert grain(table, 3)["centroid_um"] == pytest.approx([14.0, 3.0, 2.0])
    assert metadata["source_file"] == "synthetic_lab_10x8x6.h5"


def test_hdf5_reader_round_trips_a_known_orientation(example_bundle: Any) -> None:
    table, _ = example_bundle

    assert grain(table, 1)["quaternion"] == pytest.approx([1, 0, 0, 0])
    # Stored as P = +1 quaternions; grain 3 with the opposite sign, which is the same rotation.
    assert grain(table, 2)["quaternion"] == pytest.approx(DAMASK_QUAT, abs=1e-6)
    assert grain(table, 3)["quaternion"] == pytest.approx(DAMASK_QUAT, abs=1e-6)
    assert grain(table, 2)["euler_bunge_deg"] == pytest.approx(
        np.degrees([0.5, 1.0, 1.5]), abs=1e-4
    )


def test_phases_and_their_symmetry_come_from_the_file_and_mapping(example_bundle: Any) -> None:
    table, _ = example_bundle

    assert [g["phase"] for g in table["grains"]] == [1, 1, 1, 2]
    assert table["metadata"]["phases"] == {
        "1": {"laue_group": "m-3m"},
        "2": {"laue_group": "6/mmm"},
    }
    # orix 0.15.0 IPFColorKeyTSL reference values (test_convert_dream3d.py), cubic then hexagonal.
    assert grain(table, 2)["colours"]["ipf_z"] == pytest.approx([0.649033, 1, 0.274395], abs=1e-4)
    assert grain(table, 4)["colours"]["ipf_z"] == pytest.approx([0.993235, 1, 0.256351], abs=1e-4)


def write_lab_file(
    directory: Path, orientation_rows: npt.NDArray[np.float64], **mapping: str
) -> tuple[Path, Path]:
    """Write a 2 x 2 x 2 voxel file of one cubic Grain and its mapping file; return both paths.

    Keyword arguments replace or add lines of the mapping file (values are TOML).
    """
    source = directory / "lab.h5"
    f: Any
    with h5py.File(source, "w") as f:
        f.create_dataset("ids", data=np.ones((2, 2, 2), np.int32))
        f.create_dataset("ori", data=orientation_rows)
        f.create_dataset("phase", data=np.array([1], np.int32))
    lines = {
        "grain_ids": '"ids"',
        "orientations": '"ori"',
        "orientation_convention": '"quaternion_p+1"',
        "phases": '"phase"',
        "spacing_um": "[1, 1, 1]",
        "laue_groups": '{ 1 = "m-3m" }',
    } | mapping
    mapping_path = directory / "lab.mapping.toml"
    mapping_path.write_text("".join(f"{key} = {value}\n" for key, value in lines.items()))
    return source, mapping_path


@pytest.mark.parametrize(
    ("convention", "orientation"),
    [
        ("quaternion_p-1", DAMASK_QUAT),
        ("bunge_euler_rad", [0.5, 1.0, 1.5]),
        ("bunge_euler_deg", np.degrees([0.5, 1.0, 1.5]).tolist()),
    ],
)
def test_each_orientation_convention_converts_to_the_adr_0002_quaternion(
    tmp_path: Path, convention: str, orientation: list[float]
) -> None:
    source, mapping = write_lab_file(
        tmp_path, np.array([orientation]), orientation_convention=f'"{convention}"'
    )

    convert(source, tmp_path / "bundle", mapping=mapping)

    table, _ = open_bundle(tmp_path / "bundle")
    assert grain(table, 1)["quaternion"] == pytest.approx(DAMASK_QUAT, abs=1e-6)


def test_a_mapping_naming_a_missing_dataset_is_refused_with_its_name(tmp_path: Path) -> None:
    source, mapping = write_lab_file(
        tmp_path, np.array([DAMASK_QUAT]), orientations='"/grains/quaternions"'
    )

    with pytest.raises(ValueError, match="orientations") as error:
        convert(source, tmp_path / "bundle", mapping=mapping)

    message = str(error.value)
    assert "/grains/quaternions" in message
    assert "lab.h5" in message
    assert "lab.mapping.toml" in message


def test_a_mapping_missing_a_required_key_is_refused(tmp_path: Path) -> None:
    source, mapping = write_lab_file(tmp_path, np.array([DAMASK_QUAT]))
    mapping.write_text(mapping.read_text().replace('phases = "phase"\n', ""))

    with pytest.raises(ValueError, match="lab.mapping.toml.*phases"):
        convert(source, tmp_path / "bundle", mapping=mapping)


def test_an_unknown_orientation_convention_is_refused_listing_the_known_ones(
    tmp_path: Path,
) -> None:
    source, mapping = write_lab_file(
        tmp_path, np.array([DAMASK_QUAT]), orientation_convention='"rodrigues"'
    )

    with pytest.raises(ValueError, match="'rodrigues'.*bunge_euler_rad"):
        convert(source, tmp_path / "bundle", mapping=mapping)


def test_orientations_of_the_wrong_shape_for_the_convention_are_refused(tmp_path: Path) -> None:
    source, mapping = write_lab_file(
        tmp_path, np.array([[0.5, 1.0, 1.5]]), orientation_convention='"quaternion_p-1"'
    )

    with pytest.raises(ValueError, match=r"orientations.*\(1, 3\).*\(N, 4\)"):
        convert(source, tmp_path / "bundle", mapping=mapping)


def test_a_phase_without_a_known_laue_group_is_refused(tmp_path: Path) -> None:
    source, mapping = write_lab_file(tmp_path, np.array([DAMASK_QUAT]), laue_groups='{ 1 = "fcc" }')

    with pytest.raises(ValueError, match="phase 1.*'fcc'"):
        convert(source, tmp_path / "bundle", mapping=mapping)


def test_grain_ids_without_a_row_of_orientations_are_refused(tmp_path: Path) -> None:
    source, mapping = write_lab_file(tmp_path, np.array([DAMASK_QUAT]))
    with h5py.File(source, "a") as f:
        ids: Any = f["ids"]
        ids[0, 0, 0] = 2

    with pytest.raises(ValueError, match="grain ID 2"):
        convert(source, tmp_path / "bundle", mapping=mapping)


def test_negative_grain_ids_are_refused(tmp_path: Path) -> None:
    source, mapping = write_lab_file(tmp_path, np.array([DAMASK_QUAT]))
    with h5py.File(source, "a") as f:
        ids: Any = f["ids"]
        ids[0, 0, 0] = -1

    with pytest.raises(ValueError, match="negative grain ID -1"):
        convert(source, tmp_path / "bundle", mapping=mapping)
