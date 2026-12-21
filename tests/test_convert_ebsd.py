"""Convert seam: EBSD slice stacks (.ctf, .ang, Bruker h5ebsd) in, Bundles out, via DREAM.3D 6.5.

Most tests run a stand-in PipelineRunner (tests/stand_in_pipeline_runner.py) that records the
pipelines it is given; one runs the real DREAM.3D 6.5 PipelineRunner when PIPELINE_RUNNER or
PATH has it.
"""

import itertools
import json
import os
import shutil
import stat
import subprocess
import sys
from pathlib import Path
from typing import Any

import h5py  # pyright: ignore[reportMissingTypeStubs]
import numpy as np
import numpy.typing as npt
import pytest
from bundle_reading import open_bundle
from ebsd_stacks import (
    GRAIN_EULER_BUNGE_DEG,
    VOLUME_UM3_FOR_4_SLICES_1_5_UM_APART,
    grain_letters,
    write_bruker_h5ebsd,
    write_ctf,
    write_slice_stack,
)
from micrograsp.convert import convert
from micrograsp.reconstruction import reconstruction_key
from orix.quaternion import Orientation, Rotation  # pyright: ignore[reportMissingTypeStubs]
from orix.quaternion.symmetry import Oh  # pyright: ignore[reportMissingTypeStubs]

STAND_IN = Path(__file__).parent / "stand_in_pipeline_runner.py"
SLICE_NAMES = ["scan_2.ctf", "scan_10.ctf", "scan_1.ctf", "scan_3.ctf"]


def write_stack(folder: Path) -> list[Path]:
    """Write the synthetic stack as SLICE_NAMES; scan_1 is the first slice (holds Grain D)."""
    return write_slice_stack(folder, SLICE_NAMES, first_slice="scan_1.ctf")


@pytest.fixture
def stand_in_runner(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Make the stand-in the PipelineRunner; return the log of the pipelines it is given."""
    runner_dir = tmp_path / "stand-in"
    runner_dir.mkdir()
    if sys.platform == "win32":
        runner = runner_dir / "PipelineRunner.cmd"
        runner.write_text(f'@"{sys.executable}" "{STAND_IN}" %*\n')
    else:
        runner = runner_dir / "PipelineRunner"
        runner.write_text(f'#!/bin/sh\nexec "{sys.executable}" "{STAND_IN}" "$@"\n')
        runner.chmod(runner.stat().st_mode | stat.S_IXUSR)
    log = runner_dir / "pipelines.jsonl"
    monkeypatch.setenv("PIPELINE_RUNNER", str(runner))
    monkeypatch.setenv("STAND_IN_RUNNER_LOG", str(log))
    return log


def pipelines_run(log: Path) -> list[list[dict[str, Any]]]:
    """The filters of each pipeline the stand-in was given, in order."""
    pipelines = [json.loads(line) for line in log.read_text().splitlines()]
    return [
        [pipeline[str(i)] for i in range(pipeline["PipelineBuilder"]["Number_Filters"])]
        for pipeline in pipelines
    ]


def the_filter(pipelines: list[list[dict[str, Any]]], name: str) -> dict[str, Any]:
    """The one filter of this DREAM.3D name across the pipelines."""
    (found,) = [f for filters in pipelines for f in filters if f["Filter_Name"] == name]
    return found


def grain_ids_by_letter(table: dict[str, Any]) -> dict[str, int]:
    """The ID of each synthetic Grain, known by its volume (DREAM.3D numbers Grains at random)."""
    letter_by_volume = {
        volume: letter for letter, volume in VOLUME_UM3_FOR_4_SLICES_1_5_UM_APART.items()
    }
    found = {letter_by_volume[round(g["volume_um3"], 6)]: g["id"] for g in table["grains"]}
    assert sorted(found) == ["A", "B", "C", "D"]
    return found


# Turns of the Euler (sample) frame each format's import applies on top of the specimen's turn:
# DREAM.3D's TSL preset turns .ang orientations 90° about <001>; .ctf keeps them (HKL preset).
NO_TURN = Rotation.identity()  # pyright: ignore[reportUnknownMemberType]
QUARTER_TURN_ABOUT_Z = Rotation.from_axes_angles([0, 0, 1], np.pi / 2)  # pyright: ignore[reportUnknownMemberType]
HALF_TURN_ABOUT_Y = Rotation.from_axes_angles([0, 1, 0], np.pi)  # pyright: ignore[reportUnknownMemberType]


def grain_ids_by_orientation(table: dict[str, Any], euler_turn: Any) -> dict[str, int]:
    """The ID of each synthetic Grain, found by its file orientation composed with euler_turn.

    euler_turn acts on the sample side: a Grain made as g comes out as g * euler_turn.
    """
    orientation: Any = Orientation
    from_euler: Any = Rotation.from_euler  # pyright: ignore[reportUnknownMemberType, reportUnknownVariableType]
    found: dict[str, int] = {}
    for letter, euler_deg in GRAIN_EULER_BUNGE_DEG.items():
        made = orientation(from_euler(np.radians(euler_deg)) * euler_turn, Oh)
        matches = [
            g["id"]
            for g in table["grains"]
            if np.degrees(
                made.angle_with(orientation.from_euler(np.radians(g["euler_bunge_deg"]), Oh))
            )
            < 1
        ]
        assert len(matches) == 1, (
            f"Grain {letter}: {len(matches)} Grains have its turned orientation"
        )
        found[letter] = matches[0]
    return found


def assert_specimen_turned_half_about_y(
    table: dict[str, Any], ids: npt.NDArray[np.integer[Any]], euler_turn: Any
) -> None:
    """Check the synthetic stack came out turned 180° about y, its first slice at the top.

    The voxel at (x, y, z) of the files (z the slice, first slice 0) must land at
    (nx - 1 - x, y, nz - 1 - z): a proper rotation, determinant +1. Every way of reversing axes
    is tried, so a reflection (an odd number of reversed axes) fails by name. Each Grain's
    orientation must be its file orientation turned the same way, by euler_turn.
    """
    grain_ids = grain_ids_by_orientation(table, euler_turn)
    nz = ids.shape[0]
    made = np.stack([grain_letters(first_slice=z == 0) for z in range(nz)])
    made_ids = np.vectorize(grain_ids.__getitem__)(made)
    reversals = [
        (sx, sy, sz)
        for sx, sy, sz in itertools.product((1, -1), repeat=3)
        if np.array_equal(ids, made_ids[::sz, ::sy, ::sx])
    ]
    assert reversals == [(-1, 1, -1)], f"axes reversed (x, y, z): {reversals}"
    assert np.prod(reversals[0]) == 1


def test_a_ctf_slice_stack_becomes_a_bundle_of_its_grains(
    tmp_path: Path, stand_in_runner: Path
) -> None:
    stack = tmp_path / "stack"
    write_stack(stack)

    convert(stack, tmp_path / "stack.bundle", slice_spacing_um=1.5, threshold_deg=3.0)

    table, ids = open_bundle(tmp_path / "stack.bundle")
    assert ids.shape == (4, 10, 12)
    # The first slice by name is the first of the stack, so ends at the top.
    assert_specimen_turned_half_about_y(table, ids, NO_TURN)
    assert table["metadata"]["spacing_um"] == [0.5, 0.5, 1.5]
    pipelines = pipelines_run(stand_in_runner)
    importer = the_filter(pipelines, "EbsdToH5Ebsd")
    assert importer["ZResolution"] == 1.5
    assert importer["FileExtension"] == "ctf"
    assert the_filter(pipelines, "AlignSectionsMisorientation")["MisorientationTolerance"] == 3.0
    assert the_filter(pipelines, "EBSDSegmentFeatures")["MisorientationTolerance"] == 3.0


def test_an_ang_slice_stack_becomes_a_bundle_through_dream3ds_tsl_preset(
    tmp_path: Path, stand_in_runner: Path
) -> None:
    stack = tmp_path / "stack"
    write_slice_stack(stack, ["s2.ang", "s1.ang", "s3.ang"], first_slice="s1.ang")

    convert(stack, tmp_path / "stack.bundle", slice_spacing_um=1.5)

    table, ids = open_bundle(tmp_path / "stack.bundle")
    assert ids.shape == (3, 10, 12)
    assert_specimen_turned_half_about_y(table, ids, QUARTER_TURN_ABOUT_Z)
    assert table["metadata"]["reconstruction"]["source_files"] == ["s1.ang", "s2.ang", "s3.ang"]
    pipelines = pipelines_run(stand_in_runner)
    importer = the_filter(pipelines, "EbsdToH5Ebsd")
    assert importer["FileExtension"] == "ang"
    # DREAM.3D's preset for TSL (EDAX) data: sample 180° about <010>, Euler 90° about <001>.
    assert importer["SampleTransformation"] == {"angle": 180, "h": 0, "k": 1, "l": 0}
    assert importer["EulerTransformation"] == {"angle": 90, "h": 0, "k": 0, "l": 1}
    # .ang files store Euler angles in radians.
    assert the_filter(pipelines, "ReadH5Ebsd")["AngleRepresentation"] == 0
    (mask,) = the_filter(pipelines, "MultiThresholdObjects")["SelectedThresholds"]
    assert mask["Attribute Array Name"] == "Confidence Index"


@pytest.mark.parametrize("suffix", [".h5", ".hdf5", ".h5ebsd"])
def test_a_bruker_h5ebsd_file_holding_several_scans_becomes_a_bundle_of_its_grains(
    tmp_path: Path, stand_in_runner: Path, suffix: str
) -> None:
    source = tmp_path / f"stack{suffix}"
    write_bruker_h5ebsd(source, scans=4)

    convert(source, tmp_path / "stack.bundle", slice_spacing_um=1.5, threshold_deg=3.0)

    table, ids = open_bundle(tmp_path / "stack.bundle")
    assert ids.shape == (4, 10, 12)
    # Bruker data has no DREAM.3D preset, so the whole specimen, orientations too, is turned
    # 180° about y to land as the .ctf and .ang stacks do: Scan 1 at the top.
    assert_specimen_turned_half_about_y(table, ids, HALF_TURN_ABOUT_Y)
    assert table["metadata"]["spacing_um"] == [0.5, 0.5, 1.5]
    reconstruction = table["metadata"]["reconstruction"]
    assert reconstruction["source_files"] == [source.name]
    assert reconstruction["scans"] == ["Scan 1", "Scan 2", "Scan 3", "Scan 4"]
    (pipeline,) = pipelines_run(stand_in_runner)
    imports = [f for f in pipeline if f["Filter_Name"] == "ImportH5EspritData"]
    assert [f["SelectedScanNames"] for f in imports] == [[f"Scan {n}"] for n in range(1, 5)]
    assert {f["ZSpacing"] for f in imports} == {1.5}
    assert the_filter([pipeline], "EBSDSegmentFeatures")["MisorientationTolerance"] == 3.0


def test_slice_stacks_are_stacked_first_slice_on_top_so_the_presets_turn_is_proper(
    tmp_path: Path, stand_in_runner: Path
) -> None:
    write_stack(tmp_path / "stack")

    convert(tmp_path / "stack", tmp_path / "stack.bundle", slice_spacing_um=1.5)

    # RefFrameZDir 1 ("high to low"): with 0 the preset's 180° about <010> is a mirror of x.
    pipelines = pipelines_run(stand_in_runner)
    assert the_filter(pipelines, "EbsdToH5Ebsd")["RefFrameZDir"] == 1
    assert the_filter(pipelines, "ReadH5Ebsd")["RefFrameZDir"] == 1


def test_metadata_records_spacing_threshold_dream3d_version_and_slices_in_stack_order(
    tmp_path: Path, stand_in_runner: Path
) -> None:
    stack = tmp_path / "stack"
    write_stack(stack)

    convert(stack, tmp_path / "stack.bundle", slice_spacing_um=1.5, threshold_deg=3.0)

    metadata = open_bundle(tmp_path / "stack.bundle")[0]["metadata"]
    assert metadata["source_file"] == "stack"
    assert metadata["reconstruction"] == {
        "tool": "DREAM.3D",
        "dream3d_version": "stand-in 0.0",
        "slice_spacing_um": 1.5,
        "misorientation_threshold_deg": 3.0,
        "min_grain_voxels": 16,
        "source_files": ["scan_1.ctf", "scan_2.ctf", "scan_3.ctf", "scan_10.ctf"],
    }


def run_cli(*args: Path | str) -> subprocess.CompletedProcess[str]:
    """Run `micrograsp` with these arguments, in this test's environment."""
    command = shutil.which("micrograsp")
    assert command is not None
    return subprocess.run([command, *map(str, args)], capture_output=True, text=True)


def test_cli_reconstructs_a_slice_folder_with_a_5_degree_threshold_by_default(
    tmp_path: Path, stand_in_runner: Path
) -> None:
    stack = tmp_path / "stack"
    write_stack(stack)

    result = run_cli("convert", stack, "--spacing", "1.5")

    assert result.returncode == 0, result.stderr
    assert (tmp_path / "stack.bundle" / "grains.json").is_file()
    pipelines = pipelines_run(stand_in_runner)
    assert the_filter(pipelines, "EBSDSegmentFeatures")["MisorientationTolerance"] == 5.0
    assert the_filter(pipelines, "AlignSectionsMisorientation")["MisorientationTolerance"] == 5.0


@pytest.mark.parametrize("name", ["map.ctf", "map.ang"])
def test_a_single_map_is_refused_with_a_request_for_a_slice_stack(
    tmp_path: Path, stand_in_runner: Path, name: str
) -> None:
    (one_slice,) = write_slice_stack(tmp_path / "one", [name], first_slice=name)

    for source in (one_slice, one_slice.parent):
        result = run_cli("convert", source, "--spacing", "1")

        assert result.returncode == 1
        assert "single 2D EBSD map" in result.stderr
        assert "slice stack" in result.stderr
    assert not stand_in_runner.exists()


def test_slices_that_do_not_match_are_refused(tmp_path: Path, stand_in_runner: Path) -> None:
    stack = tmp_path / "stack"
    write_slice_stack(stack, ["s1.ctf", "s2.ctf"], first_slice="s1.ctf")
    write_ctf(stack / "s3.ctf", x_cells=11)

    with pytest.raises(ValueError, match=r"s3\.ctf does not match s1\.ctf"):
        convert(stack, tmp_path / "stack.bundle", slice_spacing_um=1.0)


def test_a_bruker_h5ebsd_file_holding_one_scan_is_refused_as_a_single_map(
    tmp_path: Path, stand_in_runner: Path
) -> None:
    write_bruker_h5ebsd(tmp_path / "map.h5", scans=1)

    result = run_cli("convert", tmp_path / "map.h5", "--spacing", "1")

    assert result.returncode == 1
    assert "single 2D EBSD map" in result.stderr
    assert "two or more scans" in result.stderr
    assert not stand_in_runner.exists()


def test_an_emsoft_h5ebsd_file_is_refused_because_dream3d_6_5_cannot_read_it(
    tmp_path: Path, stand_in_runner: Path
) -> None:
    file: Any
    with h5py.File(tmp_path / "map.h5", "w") as file:
        file.create_dataset("Manufacturer", data=np.array([b"EMEBSD.f90"]))
        file.create_group("Scan 1/EBSD/Data")

    result = run_cli("convert", tmp_path / "map.h5", "--spacing", "1")

    assert result.returncode == 1
    assert "EMsoft h5ebsd file; DREAM.3D 6.5 cannot read" in result.stderr
    assert not stand_in_runner.exists()


def test_bruker_scans_that_do_not_match_are_refused(tmp_path: Path, stand_in_runner: Path) -> None:
    write_bruker_h5ebsd(tmp_path / "stack.h5", scans=3)
    file: Any
    with h5py.File(tmp_path / "stack.h5", "r+") as file:
        file["Scan 3/EBSD/Header/XSTEP"][0] = 0.25

    with pytest.raises(ValueError, match="Scan 3 does not match Scan 1"):
        convert(tmp_path / "stack.h5", tmp_path / "stack.bundle", slice_spacing_um=1.0)


def test_a_folder_mixing_ctf_and_ang_slices_is_refused(
    tmp_path: Path, stand_in_runner: Path
) -> None:
    stack = tmp_path / "stack"
    write_slice_stack(stack, ["s1.ctf", "s2.ang"], first_slice="s1.ctf")

    with pytest.raises(ValueError, match=r"both \.ang and \.ctf slices"):
        convert(stack, tmp_path / "stack.bundle", slice_spacing_um=1.0)
    assert not stand_in_runner.exists()


def test_a_slice_stack_without_a_spacing_is_refused(tmp_path: Path, stand_in_runner: Path) -> None:
    write_stack(tmp_path / "stack")

    result = run_cli("convert", tmp_path / "stack")

    assert result.returncode == 1
    assert "--spacing" in result.stderr


def test_without_pipeline_runner_the_error_names_dream3d_6_5_and_its_download_page(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    write_stack(tmp_path / "stack")
    monkeypatch.setenv("PIPELINE_RUNNER", str(tmp_path / "no-such-PipelineRunner"))

    result = run_cli("convert", tmp_path / "stack", "--spacing", "1")

    assert result.returncode == 1
    assert "DREAM.3D 6.5" in result.stderr
    assert "https://dream3d.bluequartz.net/Download/" in result.stderr


def test_a_pipeline_that_writes_no_output_is_reported_as_failed(
    tmp_path: Path, stand_in_runner: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    write_stack(tmp_path / "stack")
    monkeypatch.setenv("STAND_IN_RUNNER_FAIL", "1")

    with pytest.raises(ValueError, match="PipelineRunner failed on the ebsd import pipeline"):
        convert(tmp_path / "stack", tmp_path / "stack.bundle", slice_spacing_um=1.0)


def test_changing_any_slice_file_changes_the_cache_key(tmp_path: Path) -> None:
    stack = tmp_path / "stack"
    slices = write_stack(stack)
    key = reconstruction_key(stack, slice_spacing_um=1.5, threshold_deg=5.0)
    assert reconstruction_key(stack, slice_spacing_um=1.5, threshold_deg=5.0) == key

    for path in slices:
        original = path.read_bytes()
        path.write_bytes(original.replace(b"\t0.5\t150\t200", b"\t0.6\t150\t200", 1))
        assert reconstruction_key(stack, slice_spacing_um=1.5, threshold_deg=5.0) != key
        path.write_bytes(original)
    assert reconstruction_key(stack, slice_spacing_um=2.0, threshold_deg=5.0) != key
    assert reconstruction_key(stack, slice_spacing_um=1.5, threshold_deg=3.0) != key


def test_changing_a_bruker_h5ebsd_file_changes_the_cache_key(tmp_path: Path) -> None:
    source = tmp_path / "stack.h5"
    write_bruker_h5ebsd(source, scans=2)
    key = reconstruction_key(source, slice_spacing_um=1.5, threshold_deg=5.0)

    file: Any
    with h5py.File(source, "r+") as file:
        file["Scan 2/EBSD/Data/phi1"][0] = 1.0

    assert reconstruction_key(source, slice_spacing_um=1.5, threshold_deg=5.0) != key


def real_pipeline_runner() -> str | None:
    """The real PipelineRunner, as the converter finds it, or None when it is not installed."""
    return shutil.which(os.environ.get("PIPELINE_RUNNER", "PipelineRunner"))


@pytest.mark.skipif(real_pipeline_runner() is None, reason="DREAM.3D 6.5 is not installed")
def test_the_real_dream3d_pipeline_runner_turns_a_ctf_stack_180_about_y_without_a_mirror(
    tmp_path: Path,
) -> None:
    write_stack(tmp_path / "stack")

    convert(tmp_path / "stack", tmp_path / "stack.bundle", slice_spacing_um=1.5)

    table, ids = open_bundle(tmp_path / "stack.bundle")
    assert ids.shape == (4, 10, 12)
    assert table["metadata"]["spacing_um"] == [0.5, 0.5, 1.5]
    assert table["metadata"]["reconstruction"]["dream3d_version"].startswith("1.2.")
    # DREAM.3D's HKL preset keeps .ctf orientations as they are.
    assert_specimen_turned_half_about_y(table, ids, NO_TURN)
    grain_ids = grain_ids_by_letter(table)  # volumes too: nothing is lost or merged
    assert sorted(grain_ids) == ["A", "B", "C", "D"]


@pytest.mark.skipif(real_pipeline_runner() is None, reason="DREAM.3D 6.5 is not installed")
def test_the_real_dream3d_pipeline_runner_turns_an_ang_stack_180_about_y_without_a_mirror(
    tmp_path: Path,
) -> None:
    stack = tmp_path / "stack"
    write_slice_stack(stack, [n.replace(".ctf", ".ang") for n in SLICE_NAMES], "scan_1.ang")

    convert(stack, tmp_path / "stack.bundle", slice_spacing_um=1.5)

    table, ids = open_bundle(tmp_path / "stack.bundle")
    assert ids.shape == (4, 10, 12)
    # DREAM.3D's TSL preset also turns the Euler frame 90° about <001>.
    assert_specimen_turned_half_about_y(table, ids, QUARTER_TURN_ABOUT_Z)
    assert sorted(grain_ids_by_letter(table)) == ["A", "B", "C", "D"]


@pytest.mark.skipif(real_pipeline_runner() is None, reason="DREAM.3D 6.5 is not installed")
def test_the_real_dream3d_pipeline_runner_turns_a_bruker_specimen_and_its_orientations_together(
    tmp_path: Path,
) -> None:
    write_bruker_h5ebsd(tmp_path / "stack.h5", scans=4)

    convert(tmp_path / "stack.h5", tmp_path / "stack.bundle", slice_spacing_um=1.5)

    table, ids = open_bundle(tmp_path / "stack.bundle")
    assert ids.shape == (4, 10, 12)
    assert table["metadata"]["spacing_um"] == [0.5, 0.5, 1.5]
    assert_specimen_turned_half_about_y(table, ids, HALF_TURN_ABOUT_Y)
    assert sorted(grain_ids_by_letter(table)) == ["A", "B", "C", "D"]
