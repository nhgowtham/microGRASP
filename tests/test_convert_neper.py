"""Convert seam: Neper .tesr (raster) and .tess (tessellation) files in, Bundles out.

The examples were made with Neper 4.10.1 by `examples/neper/generate.sh`: a 20-Grain cubic
Voronoi tessellation of a 1.2 x 1.0 x 0.8 box moved to origin (0.5, -0.3, 0.2), written as a
.tess (orientations as `rodrigues:passive`, Neper's default) and rasterised by Neper into a
30 x 20 x 16 .tesr (unequal spacing, orientations as `euler-bunge:active`, binary16 data).
Neper has no units; microGRASP reads them as µm.

Expected values come from Neper itself, not from this reader: quaternions from re-exporting the
tessellation with `-oridescriptor quaternion:passive`, exact cell volumes and centroids from
`-statcell vol,x,y,z`, and IPF colours from orix 0.15.0 given Neper's `euler-bunge:passive`
export.
"""

from pathlib import Path
from typing import Any

import numpy as np
import pytest
from micrograsp.convert import convert
from test_convert_dream3d import grain, open_bundle

EXAMPLES = Path(__file__).parents[1] / "examples" / "neper"

# Grain 2 of the examples, as Neper exports it with `quaternion:passive` (ADR 0002 convention).
GRAIN_2_QUATERNION = [0.918085595839, -0.050071545922, -0.149061745201, 0.363857492871]
# orix 0.15.0 IPFColorKeyTSL, m-3m, of Neper's euler-bunge:passive (-86.948, 18.094, 130.187) deg.
GRAIN_2_IPF_X = [0.09956144, 0.86253282, 1.0]
GRAIN_2_IPF_Z = [1.0, 0.13775256, 0.50106556]


@pytest.fixture(scope="module")
def tesr_bundle(tmp_path_factory: pytest.TempPathFactory) -> tuple[dict[str, Any], Any]:
    bundle_dir = tmp_path_factory.mktemp("tesr")
    convert(EXAMPLES / "neper_cubic_n20.tesr", bundle_dir)
    return open_bundle(bundle_dir)


@pytest.fixture(scope="module")
def tess_bundle(tmp_path_factory: pytest.TempPathFactory) -> tuple[dict[str, Any], Any]:
    bundle_dir = tmp_path_factory.mktemp("tess")
    convert(EXAMPLES / "neper_cubic_n20.tess", bundle_dir)
    return open_bundle(bundle_dir)


def test_tesr_gives_every_grain_on_the_files_grid(tesr_bundle: Any) -> None:
    table, ids = tesr_bundle
    metadata = table["metadata"]

    assert [g["id"] for g in table["grains"]] == list(range(1, 21))
    assert ids.shape == (16, 20, 30)
    assert metadata["source_file"] == "neper_cubic_n20.tesr"
    assert metadata["spacing_um"] == pytest.approx([0.04, 0.05, 0.05])
    assert metadata["origin_um"] == pytest.approx([0.5, -0.3, 0.2])
    assert metadata["phases"] == {"1": {"laue_group": "m-3m"}}


def test_tesr_voxels_land_where_neper_put_the_grains(tesr_bundle: Any) -> None:
    table, _ = tesr_bundle

    # Exact polyhedron volume and centroid from Neper; the raster is 0.04-0.05 µm voxels.
    assert grain(table, 1)["volume_um3"] == pytest.approx(0.053708773649, rel=0.1)
    assert grain(table, 1)["centroid_um"] == pytest.approx(
        [1.172794298162, 0.036724009114, 0.345514846975], abs=0.02
    )
    assert grain(table, 9)["centroid_um"] == pytest.approx(
        [0.692319364131, -0.045780092231, 0.428114578502], abs=0.02
    )


def test_tesr_orientation_and_ipf_colour_of_a_known_grain(tesr_bundle: Any) -> None:
    table, _ = tesr_bundle

    assert grain(table, 2)["quaternion"] == pytest.approx(GRAIN_2_QUATERNION, abs=1e-6)
    assert grain(table, 2)["colours"]["ipf_x"] == pytest.approx(GRAIN_2_IPF_X, abs=1e-4)
    assert grain(table, 2)["colours"]["ipf_z"] == pytest.approx(GRAIN_2_IPF_Z, abs=1e-4)


def test_tess_is_rasterised_to_voxels_holding_every_grain(tess_bundle: Any) -> None:
    table, ids = tess_bundle
    metadata = table["metadata"]

    assert [g["id"] for g in table["grains"]] == list(range(1, 21))
    assert metadata["source_file"] == "neper_cubic_n20.tess"
    # The grid covers the domain's bounding box exactly.
    assert metadata["origin_um"] == pytest.approx([0.5, -0.3, 0.2])
    extent_um = [n * s for n, s in zip(reversed(ids.shape), metadata["spacing_um"], strict=True)]
    assert extent_um == pytest.approx([1.2, 1.0, 0.8])
    assert np.count_nonzero(ids == 0) == 0
    assert metadata["phases"] == {"1": {"laue_group": "m-3m"}}


def test_tess_grains_match_neper_polyhedron_volumes_and_centroids(tess_bundle: Any) -> None:
    table, _ = tess_bundle

    assert grain(table, 1)["volume_um3"] == pytest.approx(0.053708773649, rel=0.05)
    assert grain(table, 1)["centroid_um"] == pytest.approx(
        [1.172794298162, 0.036724009114, 0.345514846975], abs=0.01
    )
    assert grain(table, 11)["volume_um3"] == pytest.approx(0.017445624925, rel=0.05)
    assert grain(table, 11)["centroid_um"] == pytest.approx(
        [0.563699244939, 0.557748684163, 0.775301270683], abs=0.01
    )
    total_um3 = sum(g["volume_um3"] for g in table["grains"])
    assert total_um3 == pytest.approx(1.2 * 1.0 * 0.8)


def test_tess_orientation_and_ipf_colour_of_a_known_grain(tess_bundle: Any) -> None:
    table, _ = tess_bundle

    assert grain(table, 2)["quaternion"] == pytest.approx(GRAIN_2_QUATERNION, abs=1e-6)
    assert grain(table, 2)["colours"]["ipf_x"] == pytest.approx(GRAIN_2_IPF_X, abs=1e-4)
    assert grain(table, 2)["colours"]["ipf_z"] == pytest.approx(GRAIN_2_IPF_Z, abs=1e-4)


def write_tesr_ascii(path: Path, ori_header: str, ori_row: str, crysym: str = "cubic") -> None:
    """Write a 2 x 2 x 2 one-Grain .tesr in Neper's ascii layout with this orientation."""
    path.write_text(
        "***tesr\n **format\n   2.2\n **general\n   3\n   2 2 2\n"
        "   0.500000000000 0.500000000000 0.500000000000\n"
        f" **cell\n   1\n  *id\n   1\n  *ori\n   {ori_header}\n   {ori_row}\n"
        f"  *crysym\n   {crysym}\n **data\n   ascii\n1 1 1 1 1 1 1 1\n***end\n"
    )


# Bunge (0.5, 1.0, 1.5) rad, written by Neper 4.10.1 in each descriptor and convention
# (`neper -T -n 1 -crysym triclinic -ori "file(ori.txt,des=euler-bunge:passive)"
# -oridescriptor <header> -format tesr -tesrformat ascii`).
NEPER_ORIENTATIONS = {
    "euler-bunge:passive": "28.647889756541   57.295779513082   85.943669269623",
    "euler-bunge:active": "94.056330730377   57.295779513082 -208.647889756541",
    "rodrigues:passive": "0.887328322306   -0.484749671785    1.557407724655",
    "rodrigues:active": "-0.887328322306    0.484749671785   -1.557407724655",
    "quaternion:passive": "0.474159881779    0.420735492404   -0.229848847066    0.738460262604",
    "quaternion:active": "0.474159881779   -0.420735492404    0.229848847066   -0.738460262604",
}


@pytest.mark.parametrize("ori_header", NEPER_ORIENTATIONS)
def test_neper_reader_round_trips_a_known_orientation_in_each_convention(
    ori_header: str, tmp_path: Path
) -> None:
    write_tesr_ascii(tmp_path / "one.tesr", ori_header, NEPER_ORIENTATIONS[ori_header])

    convert(tmp_path / "one.tesr", tmp_path / "bundle")
    table, ids = open_bundle(tmp_path / "bundle")

    assert np.all(ids == 1)
    # damask.Rotation.from_Euler_angles([0.5, 1.0, 1.5]).quaternion:
    assert grain(table, 1)["quaternion"] == pytest.approx(
        [0.47415988, 0.42073549, -0.22984885, 0.73846026], abs=1e-6
    )
    assert grain(table, 1)["euler_bunge_deg"] == pytest.approx(
        np.degrees([0.5, 1.0, 1.5]), abs=1e-4
    )


def test_a_tesr_with_windows_line_endings_is_read(tmp_path: Path) -> None:
    write_tesr_ascii(
        tmp_path / "unix.tesr", "euler-bunge:passive", NEPER_ORIENTATIONS["euler-bunge:passive"]
    )
    crlf = (tmp_path / "unix.tesr").read_bytes().replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
    (tmp_path / "one.tesr").write_bytes(crlf)

    convert(tmp_path / "one.tesr", tmp_path / "bundle")
    table, ids = open_bundle(tmp_path / "bundle")

    assert np.all(ids == 1)
    assert grain(table, 1)["euler_bunge_deg"] == pytest.approx(
        np.degrees([0.5, 1.0, 1.5]), abs=1e-4
    )


@pytest.mark.parametrize(
    ("ori_header", "message"),
    [("rotmat:passive", "rotmat"), ("rodrigues", "no :active or :passive convention")],
)
def test_an_orientation_descriptor_the_reader_does_not_know_is_refused(
    ori_header: str, message: str, tmp_path: Path
) -> None:
    write_tesr_ascii(tmp_path / "one.tesr", ori_header, "0 0 0")

    with pytest.raises(ValueError, match=message):
        convert(tmp_path / "one.tesr", tmp_path / "bundle")


def test_tess_and_tesr_of_one_tessellation_agree_on_every_orientation(
    tess_bundle: Any, tesr_bundle: Any
) -> None:
    # The .tess says rodrigues:passive and the .tesr euler-bunge:active for the same cells.
    tess_quaternions = [g["quaternion"] for g in tess_bundle[0]["grains"]]
    tesr_quaternions = [g["quaternion"] for g in tesr_bundle[0]["grains"]]

    assert np.array(tess_quaternions) == pytest.approx(np.array(tesr_quaternions), abs=1e-9)


@pytest.mark.parametrize(
    ("crysym", "laue_group"),
    [("triclinic", "-1"), ("hexagonal", "6/mmm"), ("m-3m", "m-3m"), ("4/mmm", "4/mmm")],
)
def test_crystal_symmetry_is_read_as_a_system_name_or_a_laue_group(
    crysym: str, laue_group: str, tmp_path: Path
) -> None:
    write_tesr_ascii(tmp_path / "one.tesr", "quaternion:passive", "1 0 0 0", crysym)

    convert(tmp_path / "one.tesr", tmp_path / "bundle")
    table, _ = open_bundle(tmp_path / "bundle")

    assert table["metadata"]["phases"] == {"1": {"laue_group": laue_group}}
    assert all(0 <= c <= 1 for c in grain(table, 1)["colours"]["ipf_z"])
