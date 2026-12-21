"""Reconstruction: a serial-section EBSD slice stack into a GrainMap, by DREAM.3D 6.5 (ADR 0003).

A slice stack is a folder of .ctf or .ang slices, or a Bruker h5ebsd file holding one scan per
slice. orix checks the stack first. Then DREAM.3D 6.5's PipelineRunner runs the shipped pipelines in
pipelines/: the import (the slices into one volume) and the Reconstruction (mask unindexed points,
align the sections by misorientation, segment Grains by misorientation, merge Grains under
MIN_GRAIN_VOXELS into their neighbours, average each Grain's orientation, write .dream3d). The
result is read with the DREAM3D reader.

Slice folders are imported into an .h5ebsd archive first, in a run of their own, because DREAM.3D
checks every filter's input before running any, so the archive must exist before the Reconstruction
pipeline reads it. The pipelines follow DREAM.3D 6.5's prebuilt "(01) SmallIN100 Archive" and "(08)
SmallIN100 Full Reconstruction" (DREAM.3D, BSD-style licence,
https://github.com/BlueQuartzSoftware/DREAM3D), cut down to the steps above. The import uses
DREAM.3D's recommended reference-frame presets (EbsdToH5Ebsd's Help): for Oxford (HKL) .ctf data the
sample frame turns 180° about <010> and the Euler angles stay as they are, read in degrees; for EDAX
(TSL) .ang data the sample frame turns the same way and the Euler frame 90° about <001>, read in
radians. The slices are stacked "high to low" (RefFrameZDir 1), the first slice at the top: DREAM.3D
turns each slice within its plane (x reversed) and leaves the stacking to RefFrameZDir, so only with
the order reversed too is the turn a rotation, not a mirror of x. The voxel at (x, y, slice z) of
the files thus lands at (nx - 1 - x, y, nz - 1 - z). A point is unindexed when its .ctf Error is not
0 or its .ang confidence index is not above 0 (EDAX writes -1 for points it could not index). The
prebuilt pipeline's stricter "confidence index above 0.1" is a cleaning choice for its own data,
left out here as the Error check is for .ctf: small mis-indexed Grains are merged by
MIN_GRAIN_VOXELS instead.

Bruker h5ebsd scans are read with ImportH5EspritData, one filter per scan, and stacked with Append
Z-Slice: DREAM.3D 6.5's ImportH5EspritData given several scans at once fills only the Euler angles
of the scans after the first, leaving every other array (phases included) as uninitialised memory.
DREAM.3D documents no reference-frame preset for Bruker data, so the whole specimen, voxels
(RotateSampleRefFrame) and orientations (RotateEulerRefFrame, which turns each orientation g into g
* R on the sample side) together, is turned the same 180° about <010>: Bruker stacks land as .ctf
and .ang ones do, Scan 1 at the top, still a rotation. A point is unindexed when its phase is 0.
EMsoft's h5ebsd files are refused: DREAM.3D 6.5 has no reader for them, and EMsoft writes one 2D map
per file.
"""

import copy
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import h5py  # pyright: ignore[reportMissingTypeStubs]
from orix.io import load  # pyright: ignore[reportUnknownVariableType]

from micrograsp.io.dream3d import read_dream3d
from micrograsp.model import GrainMap

DEFAULT_THRESHOLD_DEG = 5.0
# DREAM.3D's own example uses 16 voxels: smaller "Grains" are mostly mis-indexed points.
MIN_GRAIN_VOXELS = 16
DREAM3D_DOWNLOAD_PAGE = "https://dream3d.bluequartz.net/Download/"
# The same variable gallery/generate.py reads.
PIPELINE_RUNNER_VARIABLE = "PIPELINE_RUNNER"
H5EBSD_SUFFIXES = (".h5", ".hdf5", ".h5ebsd")
_PIPELINES = Path(__file__).parent / "pipelines"
# MultiThresholdObjects' Comparison Operator values.
_GREATER_THAN = 1
_EQUAL_TO = 2


@dataclass(frozen=True)
class _SliceFormat:
    """How DREAM.3D imports and masks one kind of EBSD slice file."""

    euler_transformation: dict[str, int]
    angle_representation: int  # ReadH5Ebsd's AngleRepresentation: 0 radians, 1 degrees
    arrays: tuple[str, ...]
    good_point: tuple[str, int, float]  # (array, comparison operator, value)


_SLICE_FORMATS = {
    ".ctf": _SliceFormat(
        {"angle": 0, "h": 0, "k": 0, "l": 1},
        1,
        ("Phases", "EulerAngles", "Error"),
        ("Error", _EQUAL_TO, 0),
    ),
    ".ang": _SliceFormat(
        {"angle": 90, "h": 0, "k": 0, "l": 1},
        0,
        ("Phases", "EulerAngles", "Confidence Index"),
        ("Confidence Index", _GREATER_THAN, 0),
    ),
}
SLICE_SUFFIXES = tuple(_SLICE_FORMATS)
_BRUKER_GOOD_POINT = ("Phases", _GREATER_THAN, 0)


@dataclass(frozen=True)
class Reconstruction:
    """A reconstructed GrainMap and how it was made, for the Bundle metadata."""

    grain_map: GrainMap
    metadata: dict[str, object]


def is_slice_stack(source: Path) -> bool:
    """Whether source is a slice folder or an h5ebsd file, so convert reconstructs it."""
    return source.is_dir() or _h5ebsd_manufacturer(source) is not None


def reconstruct(
    source: Path, slice_spacing_um: float, threshold_deg: float = DEFAULT_THRESHOLD_DEG
) -> Reconstruction:
    """Reconstruct a slice stack (a slice folder or an h5ebsd file) with DREAM.3D 6.5."""
    if source.is_dir():
        return _reconstruct_slices(source, slice_spacing_um, threshold_deg)
    return _reconstruct_h5ebsd(source, slice_spacing_um, threshold_deg)


def list_slices(folder: Path) -> list[Path]:
    """The .ctf and .ang files in folder, first slice first, unchecked.

    Slices are ordered by name with numbers compared as numbers (slice_2 before slice_10).
    """
    return sorted(
        (path for path in folder.iterdir() if path.suffix.lower() in SLICE_SUFFIXES),
        key=lambda path: _natural_key(path.name),
    )


def find_slice_stack(folder: Path) -> list[Path]:
    """The .ctf or .ang slices in folder, first slice first, after checking they form one stack."""
    slices = list_slices(folder)
    if not slices:
        raise ValueError(f"{folder}: no {' or '.join(SLICE_SUFFIXES)} slices to reconstruct")
    suffixes = sorted({path.suffix.lower() for path in slices})
    if len(suffixes) > 1:
        raise ValueError(
            f"{folder}: holds both {' and '.join(suffixes)} slices; a slice stack is one kind"
        )
    if len(slices) == 1:
        raise ValueError(single_map_message(slices[0]))
    first = _scan_layout(slices[0])
    for path in slices[1:]:
        _check_same_layout(folder, path.name, _scan_layout(path), slices[0].name, first)
    return slices


def single_map_message(path: Path) -> str:
    """Why a single 2D EBSD map is refused."""
    return (
        f"{path}: a single 2D EBSD map, not a 3D Microstructure; a Reconstruction needs a "
        f"slice stack: a folder of two or more serial-section {' or '.join(SLICE_SUFFIXES)} "
        "slices, or a Bruker h5ebsd file holding two or more scans"
    )


def find_pipeline_runner() -> Path:
    """DREAM.3D 6.5's PipelineRunner, from PIPELINE_RUNNER or PATH."""
    name = os.environ.get(PIPELINE_RUNNER_VARIABLE, "PipelineRunner")
    found = shutil.which(name)
    if found is None:
        raise FileNotFoundError(
            f"DREAM.3D 6.5's PipelineRunner was not found ({name}); reconstructing EBSD slice "
            f"stacks needs DREAM.3D 6.5, from {DREAM3D_DOWNLOAD_PAGE}. Put its bin folder on "
            f"PATH or set {PIPELINE_RUNNER_VARIABLE} to its PipelineRunner"
        )
    return Path(found)


def reconstruction_key(source: Path, slice_spacing_um: float, threshold_deg: float) -> str:
    """A hash of the slice stack's files (names and bytes) and the settings, for caching.

    Only hashes: the slices are checked when they are reconstructed.
    """
    digest = hashlib.sha256(f"{slice_spacing_um!r}\0{threshold_deg!r}".encode())
    for path in list_slices(source) if source.is_dir() else [source]:
        digest.update(f"\0{path.name}\0".encode())
        with path.open("rb") as file:
            for chunk in iter(lambda: file.read(1 << 20), b""):
                digest.update(chunk)
    return digest.hexdigest()


def _reconstruct_slices(
    folder: Path, slice_spacing_um: float, threshold_deg: float
) -> Reconstruction:
    """Reconstruct the .ctf or .ang slice stack in folder."""
    slices = find_slice_stack(folder)
    suffix = slices[0].suffix.lower()
    slice_format = _SLICE_FORMATS[suffix]
    runner = find_pipeline_runner()
    with tempfile.TemporaryDirectory(prefix="micrograsp-reconstruction-") as work_name:
        work = Path(work_name)
        staged = work / "slices"
        staged.mkdir()
        # DREAM.3D finds slices by a numbered name pattern, so they are staged under one.
        for index, path in enumerate(slices):
            _link_or_copy(path, staged / f"slice_{index:04d}{suffix}")
        archive = work / "slices.h5ebsd"
        last_index = len(slices) - 1
        importer = _filled(
            _template("ebsd_import"),
            {
                "EbsdToH5Ebsd": {
                    "InputPath": str(staged),
                    "FileExtension": suffix.lstrip("."),
                    "EulerTransformation": slice_format.euler_transformation,
                    "OutputFile": str(archive),
                    "ZEndIndex": str(last_index),
                    "ZResolution": slice_spacing_um,
                }
            },
        )
        _run_pipeline(runner, "ebsd import", importer, work, archive)
        reader = _filled(
            _template("ebsd_reconstruction")[:1],
            {
                "ReadH5Ebsd": {
                    "InputFile": str(archive),
                    "ZEndIndex": last_index,
                    "AngleRepresentation": slice_format.angle_representation,
                    "SelectedArrayNames": list(slice_format.arrays),
                }
            },
        )
        grain_map, dream3d_version = _run_reconstruction(
            runner, reader, slice_format.good_point, threshold_deg, work
        )
    return Reconstruction(
        grain_map,
        _metadata(dream3d_version, slice_spacing_um, threshold_deg, [path.name for path in slices]),
    )


def _reconstruct_h5ebsd(
    path: Path, slice_spacing_um: float, threshold_deg: float
) -> Reconstruction:
    """Reconstruct the Bruker h5ebsd file at path, one scan per slice."""
    scans = _find_scan_stack(path)
    runner = find_pipeline_runner()
    import_scan, append, remove, rename, *turn_specimen = _template("bruker_h5ebsd_import")
    readers: list[dict[str, Any]] = []
    appended: list[dict[str, Any]] = []
    for index, scan in enumerate(scans):
        container = "EBSD" if index == 0 else f"Scan {index}"
        readers.append(
            _with(
                import_scan,
                InputFile=str(path),
                SelectedScanNames=[scan],
                ZSpacing=slice_spacing_um,
                DataContainerName=container,
            )
        )
        if index > 0:
            input_matrix = {**append["InputAttributeMatrix"], "Data Container Name": container}
            readers.append(_with(append, InputAttributeMatrix=input_matrix))
            appended.append({"Name": container, "Flag": 2, "Type": 0, "Attribute Matricies": []})
    readers.append(_with(remove, DataArraysToRemove={"Data Containers": appended}))
    readers.append(rename)
    readers.extend(turn_specimen)
    with tempfile.TemporaryDirectory(prefix="micrograsp-reconstruction-") as work_name:
        grain_map, dream3d_version = _run_reconstruction(
            runner, readers, _BRUKER_GOOD_POINT, threshold_deg, Path(work_name)
        )
    metadata = _metadata(dream3d_version, slice_spacing_um, threshold_deg, [path.name])
    return Reconstruction(grain_map, {**metadata, "scans": scans})


def _run_reconstruction(
    runner: Path,
    readers: list[dict[str, Any]],
    good_point: tuple[str, int, float],
    threshold_deg: float,
    work: Path,
) -> tuple[GrainMap, str]:
    """Run the Reconstruction pipeline after readers that fill the EBSD volume; read the result."""
    dream3d = work / "reconstructed.dream3d"
    reconstruction = _filled(
        _template("ebsd_reconstruction")[1:],
        {
            "MultiThresholdObjects": {"SelectedThresholds": [_threshold(good_point)]},
            "AlignSectionsMisorientation": {"MisorientationTolerance": threshold_deg},
            "EBSDSegmentFeatures": {"MisorientationTolerance": threshold_deg},
            "MinSize": {"MinAllowedFeatureSize": MIN_GRAIN_VOXELS},
            "DataContainerWriter": {"OutputFile": str(dream3d)},
        },
    )
    _run_pipeline(runner, "ebsd reconstruction", readers + reconstruction, work, dream3d)
    return read_dream3d(dream3d), _dream3d_version(dream3d)


def _metadata(
    dream3d_version: str, slice_spacing_um: float, threshold_deg: float, source_files: list[str]
) -> dict[str, object]:
    return {
        "tool": "DREAM.3D",
        "dream3d_version": dream3d_version,
        "slice_spacing_um": slice_spacing_um,
        "misorientation_threshold_deg": threshold_deg,
        "min_grain_voxels": MIN_GRAIN_VOXELS,
        "source_files": source_files,
    }


def _h5ebsd_manufacturer(path: Path) -> str | None:
    """The Manufacturer an h5ebsd file records (Bruker Nano, EMEBSD...), or None for other files."""
    if path.suffix.lower() not in H5EBSD_SUFFIXES or not h5py.is_hdf5(path):  # pyright: ignore[reportUnknownMemberType]
        return None
    file: Any
    with h5py.File(path, "r") as file:
        dataset = file.get("Manufacturer")
        if not isinstance(dataset, h5py.Dataset):
            return None
        return _text(_value(dataset))


def _find_scan_stack(path: Path) -> list[str]:
    """The scans of a Bruker h5ebsd file, first slice first, after checking they form a stack."""
    manufacturer = _h5ebsd_manufacturer(path) or ""
    if manufacturer.startswith("EMEBSD"):
        raise ValueError(
            f"{path}: an EMsoft h5ebsd file; DREAM.3D 6.5 cannot read EMsoft's files, and EMsoft "
            "writes one 2D map per file, so it cannot be reconstructed"
        )
    if not manufacturer.startswith("Bruker"):
        raise ValueError(f"{path}: an h5ebsd file from {manufacturer!r}; only Bruker's is read")
    load(str(path))  # orix checks the file reads as a Bruker h5ebsd map
    file: Any
    with h5py.File(path, "r") as file:
        scans = sorted(
            (name for name in file if isinstance(file[name], h5py.Group)), key=_natural_key
        )
        if len(scans) == 1:
            raise ValueError(single_map_message(path))
        layouts = [_bruker_scan_layout(file[scan]["EBSD/Header"]) for scan in scans]
    for scan, layout in zip(scans[1:], layouts[1:], strict=True):
        _check_same_layout(path, scan, layout, scans[0], layouts[0])
    return scans


Layout = tuple[tuple[int, ...], float, float, tuple[str, ...]]


def _bruker_scan_layout(header: Any) -> Layout:
    """What must match between scans: grid shape (rows, columns), x and y step, phase names."""
    phases = tuple(
        _text(_value(header["Phases"][key]["Name"]))
        for key in sorted(header["Phases"], key=_natural_key)
    )
    shape = (int(_value(header["NROWS"])), int(_value(header["NCOLS"])))
    return (shape, float(_value(header["XSTEP"])), float(_value(header["YSTEP"])), phases)


def _value(dataset: Any) -> Any:
    """A dataset's single value, whether stored as a scalar or a one-element array (Bruker)."""
    found: Any = dataset[()]
    return found.ravel()[0] if hasattr(found, "ravel") else found


def _text(value: object) -> str:
    return (value.decode() if isinstance(value, bytes) else str(value)).strip()


def _scan_layout(path: Path) -> Layout:
    """What must match between slices: grid shape (rows, columns), x and y step, phases."""
    crystal_map: Any = load(str(path))
    phases = tuple(
        f"{phase.name} {phase.point_group.name if phase.point_group else ''}"
        for phase_id, phase in crystal_map.phases
        if phase_id >= 0
    )
    return (tuple(crystal_map.shape), float(crystal_map.dx), float(crystal_map.dy), phases)


def _check_same_layout(
    stack: Path, name: str, layout: Layout, first_name: str, first: Layout
) -> None:
    if layout != first:
        raise ValueError(
            f"{stack}: {name} does not match {first_name} "
            f"({_describe_layout(layout)} against {_describe_layout(first)}); "
            "every slice of a stack needs the same grid, step and phases"
        )


def _describe_layout(layout: Layout) -> str:
    shape, dx, dy, phases = layout
    return f"{' x '.join(map(str, shape))} points, step {dx} x {dy} µm, phases {', '.join(phases)}"


def _natural_key(name: str) -> list[int | str]:
    """Sort key comparing the numbers in a name as numbers (slice_2 before slice_10)."""
    return [int(part) if part.isdigit() else part.lower() for part in re.split(r"(\d+)", name)]


def _threshold(good_point: tuple[str, int, float]) -> dict[str, object]:
    """The MultiThresholdObjects threshold that keeps indexed points."""
    array, operator, value = good_point
    return {
        "Attribute Array Name": array,
        "Attribute Matrix Name": "CellData",
        "Comparison Operator": operator,
        "Comparison Value": value,
        "Data Container Name": "EBSD",
    }


def _link_or_copy(source: Path, destination: Path) -> None:
    """Hard-link source to destination, or copy it where links are not possible."""
    try:
        os.link(source, destination)
    except OSError:
        shutil.copyfile(source, destination)


def _template(name: str) -> list[dict[str, Any]]:
    """The filters of a shipped pipeline, in order."""
    pipeline = json.loads((_PIPELINES / f"{name}.pipeline.json").read_text())
    return [pipeline[str(index)] for index in range(pipeline["PipelineBuilder"]["Number_Filters"])]


def _with(template: dict[str, Any], **values: object) -> dict[str, Any]:
    """A copy of a filter with these parameters set."""
    return {**copy.deepcopy(template), **values}


def _filled(
    filters: list[dict[str, Any]], settings: dict[str, dict[str, object]]
) -> list[dict[str, Any]]:
    """The filters with each named filter's parameters set from settings."""
    return [_with(f, **settings.get(f["Filter_Name"], {})) for f in filters]


def _run_pipeline(
    runner: Path, name: str, filters: list[dict[str, Any]], work: Path, output: Path
) -> None:
    """Run these filters as one pipeline and check it wrote output."""
    pipeline: dict[str, Any] = {str(index): f for index, f in enumerate(filters)}
    pipeline["PipelineBuilder"] = {
        "Name": f"microGRASP {name}",
        "Number_Filters": len(filters),
        "Version": 6,
    }
    pipeline_path = work / f"{name.replace(' ', '_')}.pipeline.json"
    pipeline_path.write_text(json.dumps(pipeline, indent=1))
    result = subprocess.run(
        [str(runner), "-p", str(pipeline_path)], capture_output=True, text=True, cwd=work
    )
    # PipelineRunner exits 0 even when a filter fails, so the output file is the check.
    if result.returncode != 0 or not output.is_file():
        printed = (result.stdout + result.stderr).splitlines()
        errors = [line for line in printed if "Error" in line] or printed[-20:]
        raise ValueError(
            f"DREAM.3D PipelineRunner failed on the {name} pipeline:\n" + "\n".join(errors)
        )


def _dream3d_version(path: Path) -> str:
    """The DREAM.3D version a .dream3d file records (SIMPL's, such as 1.2.828 for 6.5)."""
    file: Any
    with h5py.File(path, "r") as file:
        value = file.attrs.get("DREAM3D Version", b"unknown")
    return value.decode() if isinstance(value, bytes) else str(value)
