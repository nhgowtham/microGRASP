"""Convert seam: DAMASK geometry (.vti with material.yaml) and DADF5 result files in, Bundles out.

The example in `examples/damask/` was made with DAMASK 3.0.1 by `generate.py` (geometry and
material.yaml) and one `DAMASK_grid` increment (the DADF5 file); see that script. It is a
non-periodic Voronoi grid of 9 seeds that uses only 6 material entries: seeds that share an
entry never touch, so each seed must stay its own Grain. The expected partition below was read
once from the seed IDs of `damask.GeomGrid.from_Voronoi_tessellation`, before the seeds were
mapped to material entries. The grid is non-cubic, with unequal spacing and a non-zero origin.
"""

import shutil
from pathlib import Path
from typing import Any

import h5py  # pyright: ignore[reportMissingTypeStubs]
import numpy as np
import pytest
from micrograsp.convert import convert
from test_convert_dream3d import grain, open_bundle

EXAMPLES = Path(__file__).parents[1] / "examples" / "damask"
GEOMETRY = EXAMPLES / "shared_materials_12x10x8.vti"
VOXEL_VOLUME_UM3 = 1.0 * 1.25 * 1.5

# Grain ID: (voxel count, centroid (x, y, z) in µm), one Grain per Voronoi seed, numbered in the
# order of each Grain's first voxel with x varying fastest.
SEED_GRAINS = {
    1: (134, [8.537313, 0.125, 4.731343]),
    2: (86, [14.639535, 0.938953, 4.232558]),
    3: (281, [9.428826, 6.423932, 7.036477]),
    4: (63, [15.246032, 7.228175, 5.059524]),
    5: (105, [13.02381, -1.14881, 9.65]),
    6: (81, [6.833333, -0.091049, 10.953704]),
    7: (70, [13.957143, 3.196429, 10.335714]),
    8: (87, [9.614943, 4.377874, 12.62931]),
    9: (53, [15.330189, 5.384434, 12.514151]),
}


@pytest.fixture(scope="module")
def geometry_bundle(tmp_path_factory: pytest.TempPathFactory) -> tuple[dict[str, Any], Any]:
    bundle_dir = tmp_path_factory.mktemp("geometry")
    convert(GEOMETRY, bundle_dir)
    return open_bundle(bundle_dir)


def test_grains_sharing_a_material_entry_stay_separate_grains(geometry_bundle: Any) -> None:
    table, ids = geometry_bundle

    assert [g["id"] for g in table["grains"]] == list(range(1, 10))
    for grain_id, (voxels, centroid_um) in SEED_GRAINS.items():
        assert grain(table, grain_id)["volume_um3"] == pytest.approx(voxels * VOXEL_VOLUME_UM3)
        assert grain(table, grain_id)["centroid_um"] == pytest.approx(centroid_um, abs=1e-5)
    assert ids.shape == (8, 10, 12)
    # Grains 2, 6 and 9 share material entry 1, and Grains 1 and 8 share entry 2.
    assert grain(table, 2)["quaternion"] == grain(table, 6)["quaternion"]
    assert grain(table, 2)["quaternion"] == grain(table, 9)["quaternion"]
    assert grain(table, 1)["quaternion"] == grain(table, 8)["quaternion"]


def test_damask_reader_round_trips_a_known_orientation(geometry_bundle: Any) -> None:
    table, _ = geometry_bundle
    entry = grain(table, 2)  # material entry 1: Bunge Euler (0.5, 1.0, 1.5) rad, written by DAMASK

    # damask.Rotation.from_Euler_angles([0.5, 1.0, 1.5]).quaternion, as for the DREAM3D reader:
    assert entry["quaternion"] == pytest.approx(
        [0.47415988, 0.42073549, -0.22984885, 0.73846026], abs=1e-6
    )
    assert entry["euler_bunge_deg"] == pytest.approx(np.degrees([0.5, 1.0, 1.5]), abs=1e-4)
    assert all(g["quaternion"][0] >= 0 for g in table["grains"])


def test_ipf_colours_of_a_known_orientation_match_orix_reference_values(
    geometry_bundle: Any,
) -> None:
    table, _ = geometry_bundle

    # Reference values: orix 0.15.0 IPFColorKeyTSL for Bunge Euler (0.5, 1.0, 1.5) rad, the same
    # values the DREAM3D reader is checked against. Grain 2 is Aluminum (cF), Grain 4 Titanium (hP).
    assert grain(table, 2)["colours"]["ipf_x"] == pytest.approx([1, 0.777826, 0.827985], abs=1e-4)
    assert grain(table, 2)["colours"]["ipf_y"] == pytest.approx([0.408317, 0.231889, 1], abs=1e-4)
    assert grain(table, 2)["colours"]["ipf_z"] == pytest.approx([0.649033, 1, 0.274395], abs=1e-4)
    assert grain(table, 4)["colours"]["ipf_z"] == pytest.approx([0.993235, 1, 0.256351], abs=1e-4)
    assert grain(table, 4)["colours"]["ipf_y"] == pytest.approx([1, 0.53329, 0.648194], abs=1e-4)


def test_metadata_records_source_spacing_in_um_and_each_phase_symmetry(
    geometry_bundle: Any,
) -> None:
    table, _ = geometry_bundle
    metadata = table["metadata"]

    assert metadata["source_file"] == "shared_materials_12x10x8.vti"
    # DAMASK lengths are in metres.
    assert metadata["spacing_um"] == pytest.approx([1.0, 1.25, 1.5])
    assert metadata["origin_um"] == pytest.approx([5.0, -3.0, 2.0])
    # Phases are numbered from 1 in alphabetical order of their names.
    assert metadata["phases"] == {"1": {"laue_group": "m-3m"}, "2": {"laue_group": "6/mmm"}}
    assert grain(table, 2)["phase"] == 1
    assert grain(table, 4)["phase"] == 2


RESULT = EXAMPLES / "shared_materials_12x10x8.hdf5"


def without_source_file(table: dict[str, Any]) -> dict[str, Any]:
    """Return the grain table document without the one field that names the source file."""
    metadata = {k: v for k, v in table["metadata"].items() if k != "source_file"}
    return {**table, "metadata": metadata}


def test_a_dadf5_result_gives_the_same_bundle_as_its_geometry(
    geometry_bundle: Any, tmp_path: Path
) -> None:
    convert(RESULT, tmp_path / "bundle")
    table, ids = open_bundle(tmp_path / "bundle")

    assert table["metadata"]["source_file"] == "shared_materials_12x10x8.hdf5"
    assert without_source_file(table) == without_source_file(geometry_bundle[0])
    assert np.array_equal(ids, geometry_bundle[1])


def test_only_the_geometry_and_material_setup_are_read_from_a_dadf5_result(
    geometry_bundle: Any, tmp_path: Path
) -> None:
    # A copy of the result with every other group and dataset removed converts the same.
    stripped = tmp_path / "stripped.hdf5"
    shutil.copy(RESULT, stripped)
    f: Any
    with h5py.File(stripped, "r+") as f:
        for name in list(f):
            if name != "setup":
                del f[name]
        del f["setup/load.yaml"]
        assert sorted(f["setup"]) == ["material.yaml", "shared_materials_12x10x8.vti"]

    convert(stripped, tmp_path / "bundle")
    table, ids = open_bundle(tmp_path / "bundle")

    assert without_source_file(table) == without_source_file(geometry_bundle[0])
    assert np.array_equal(ids, geometry_bundle[1])


def test_a_hdf5_file_that_is_not_a_dadf5_result_is_refused(tmp_path: Path) -> None:
    f: Any
    with h5py.File(tmp_path / "other.hdf5", "w") as f:
        f.create_dataset("ids", data=np.ones((2, 2, 2)))

    with pytest.raises(ValueError, match="not a DAMASK result.*needs a mapping file"):
        convert(tmp_path / "other.hdf5", tmp_path / "bundle")


def test_a_geometry_without_material_yaml_beside_it_is_refused(tmp_path: Path) -> None:
    shutil.copy(GEOMETRY, tmp_path / "lonely.vti")

    with pytest.raises(ValueError, match="no material.yaml"):
        convert(tmp_path / "lonely.vti", tmp_path / "bundle")
