"""A stand-in for DREAM.3D 6.5's PipelineRunner, for the Reconstruction tests.

Usage, as PipelineRunner: `stand_in_pipeline_runner.py -p <pipeline.json>`.

It appends every pipeline it is given to the JSON-lines file named by STAND_IN_RUNNER_LOG, so a
test can check what was filled in. Like the real runner it prints errors and still exits 0 when
an input is missing, leaving no output file; with STAND_IN_RUNNER_FAIL set it fails every
pipeline that way. It handles the pipelines microGRASP sends:

- Import (EbsdToH5Ebsd): checks that every slice file the pipeline names exists, then writes, in
  place of an .h5ebsd archive, a JSON note of those files and the slice spacing.
- Reconstruction (ReadH5Ebsd, or one ImportH5EspritData per Bruker h5ebsd scan, then the rest up
  to DataContainerWriter): reads that note and its .ctf or .ang slices, or the scans, makes one
  Grain per distinct orientation (the synthetic stacks have exact orientations, so no
  misorientation threshold is needed), moves voxels and orientations as the pipeline's
  reference-frame settings say, and writes a minimal DREAM.3D 6.x file.
"""

import json
import os
import sys
from pathlib import Path
from typing import Any

import h5py  # pyright: ignore[reportMissingTypeStubs]
import numpy as np
from orix.quaternion import Rotation  # pyright: ignore[reportMissingTypeStubs]

STAND_IN_VERSION = "stand-in 0.0"


def main() -> None:
    """Run the pipeline named after -p."""
    pipeline_path = Path(sys.argv[sys.argv.index("-p") + 1])
    pipeline = json.loads(pipeline_path.read_text())
    with Path(os.environ["STAND_IN_RUNNER_LOG"]).open("a") as log:
        log.write(json.dumps(pipeline) + "\n")
    if os.environ.get("STAND_IN_RUNNER_FAIL"):
        print("Import Orientation File(s) to H5EBSD: Error (-1): stand-in told to fail")
        return
    count = pipeline["PipelineBuilder"]["Number_Filters"]
    filters = [pipeline[str(index)] for index in range(count)]
    if filters[0]["Filter_Name"] == "EbsdToH5Ebsd":
        run_import(filters[0])
    else:
        run_reconstruction(filters)


def run_import(importer: dict[str, Any]) -> None:
    """Check the slice files named by an EbsdToH5Ebsd filter exist; note them in OutputFile."""
    files = [
        Path(importer["InputPath"])
        / (
            f"{importer['FilePrefix']}{index:0{importer['PaddingDigits']}d}"
            f"{importer['FileSuffix']}.{importer['FileExtension']}"
        )
        for index in range(int(importer["ZStartIndex"]), int(importer["ZEndIndex"]) + 1)
    ]
    missing = [str(file) for file in files if not file.is_file()]
    if missing:
        print(f"Import Orientation File(s) to H5EBSD: Error: missing {missing}")
        return
    note = {
        "files": [str(file) for file in files],
        "z_resolution": importer["ZResolution"],
        "sample_transformation": importer["SampleTransformation"],
        "euler_transformation": importer["EulerTransformation"],
        "ref_frame_z_dir": importer["RefFrameZDir"],
    }
    Path(importer["OutputFile"]).write_text(json.dumps(note))


def run_reconstruction(filters: list[dict[str, Any]]) -> None:
    """Group the stack's points into one Grain per orientation; write a DREAM.3D file.

    The voxels and Euler angles are moved as the real pipeline's settings move them (checked on
    DREAM.3D 6.5 with a chiral stack): ReadH5Ebsd's sample turn of 180° about <010> reverses x
    within each slice, RefFrameZDir 1 reverses the slice order, and its Euler turn R makes each
    orientation g into g * R; RotateSampleRefFrame 180° about <010> reverses x and z, and
    RotateEulerRefFrame R makes g into g * R.
    """
    sample_turns: list[dict[str, Any]] = []
    euler_turns: list[dict[str, Any]] = []
    if filters[0]["Filter_Name"] == "ReadH5Ebsd":
        note = json.loads(Path(filters[0]["InputFile"]).read_text())
        read = {".ctf": read_ctf, ".ang": read_ang}
        slices = [read[Path(file).suffix](Path(file)) for file in note["files"]]
        z_spacing_um = note["z_resolution"]
        reverse_x = _is_half_turn_about_y(note["sample_transformation"])
        reverse_z = note["ref_frame_z_dir"] == 1
        euler_turns.append(note["euler_transformation"])
    else:  # one ImportH5EspritData per Bruker scan
        imports = [f for f in filters if f["Filter_Name"] == "ImportH5EspritData"]
        slices = [read_bruker_scan(Path(f["InputFile"]), *f["SelectedScanNames"]) for f in imports]
        z_spacing_um = imports[0]["ZSpacing"]
        sample_turns = [f for f in filters if f["Filter_Name"] == "RotateSampleRefFrame"]
        euler_turns = [
            {"angle": f["RotationAngle"], "h": f["RotationAxis"]["x"],
             "k": f["RotationAxis"]["y"], "l": f["RotationAxis"]["z"]}
            for f in filters
            if f["Filter_Name"] == "RotateEulerRefFrame"
        ]  # fmt: skip
        reverse_x = reverse_z = False
        for turn in sample_turns:
            axis = turn["RotationAxis"]
            half_turn = {
                "angle": turn["RotationAngle"],
                "h": axis["x"],
                "k": axis["y"],
                "l": axis["z"],
            }
            if not _is_half_turn_about_y(half_turn):
                print("Rotate Sample Reference Frame: Error: the stand-in only turns 180° about y")
                return
            reverse_x, reverse_z = not reverse_x, not reverse_z
    step_um = slices[0][0]
    # Rounded, so the .ang file's radians give one orientation per Grain.
    euler_deg = np.stack([euler for _, _, euler in slices]).round(2)  # (Z, N, 3)
    distinct, feature_ids = np.unique(euler_deg.reshape(-1, 3), axis=0, return_inverse=True)
    y_cells = int(slices[0][1].max() / step_um[1]) + 1
    x_cells = len(slices[0][1]) // y_cells
    ids_zyx = (feature_ids.reshape(len(slices), y_cells, x_cells) + 1).astype(np.int32)
    ids_zyx = ids_zyx[:: -1 if reverse_z else 1, :, :: -1 if reverse_x else 1]
    rotations: Any = Rotation.from_euler(np.radians(distinct))  # pyright: ignore[reportUnknownMemberType]
    for turn in euler_turns:
        axis = [turn["h"], turn["k"], turn["l"]]
        rotations = rotations * Rotation.from_axes_angles(axis, np.radians(turn["angle"]))  # pyright: ignore[reportUnknownMemberType]
    euler_rad = np.vstack([np.zeros((1, 3)), rotations.to_euler()])
    output = Path(filters[-1]["OutputFile"])
    write_dream3d(output, ids_zyx, euler_rad, (step_um[0], step_um[1], z_spacing_um))


def _is_half_turn_about_y(turn: dict[str, Any]) -> bool:
    """Whether an (angle, h k l) reference-frame turn is 180° about <010>."""
    return turn["angle"] == 180 and (turn["h"], turn["k"], turn["l"]) == (0, 1, 0)


Slice = tuple[tuple[float, float], np.ndarray[Any, Any], np.ndarray[Any, Any]]


def read_ctf(path: Path) -> Slice:
    """The (x, y) step, each point's y (µm) and Euler angles (degrees) of a .ctf."""
    lines = path.read_text().splitlines()
    header = {line.split("\t")[0]: line.split("\t")[1:] for line in lines if "\t" in line}
    start = next(i for i, line in enumerate(lines) if line.startswith("Phase\tX\tY"))
    points = np.loadtxt(lines[start + 1 :])  # Phase, X, Y, Bands, Error, Euler1-3, ...
    return (float(header["XStep"][0]), float(header["YStep"][0])), points[:, 2], points[:, 5:8]


def read_ang(path: Path) -> Slice:
    """The (x, y) step, each point's y (µm) and Euler angles (degrees) of an .ang."""
    lines = path.read_text().splitlines()
    header = {
        line[1:].split(":")[0].strip(): line.split(":")[1].strip()
        for line in lines
        if line.startswith("#") and ":" in line
    }
    points = np.loadtxt([line for line in lines if not line.startswith("#")])  # phi1 PHI phi2 x y
    step_um = (float(header["XSTEP"]), float(header["YSTEP"]))
    return step_um, points[:, 4], np.degrees(points[:, 0:3])


def read_bruker_scan(path: Path, scan: str) -> Slice:
    """The (x, y) step, each point's y (µm) and Euler angles (degrees) of a Bruker h5ebsd scan."""
    file: Any
    with h5py.File(path, "r") as file:
        header, data = file[f"{scan}/EBSD/Header"], file[f"{scan}/EBSD/Data"]
        step_um = (float(header["XSTEP"][0]), float(header["YSTEP"][0]))
        euler_deg = np.column_stack([data["phi1"][()], data["PHI"][()], data["phi2"][()]])
        return step_um, data["Y SAMPLE"][()], euler_deg


def write_dream3d(
    path: Path,
    ids_zyx: np.ndarray[Any, Any],
    euler_rad: np.ndarray[Any, Any],
    spacing_xyz_um: tuple[float, float, float],
) -> None:
    """Write a minimal DREAM.3D 6.x file, every Grain in phase 1 (cubic m-3m)."""
    nz, ny, nx = ids_zyx.shape
    n_features = len(euler_rad)
    f: Any
    with h5py.File(path, "w") as f:
        f.attrs["FileVersion"] = np.bytes_("7.0")
        f.attrs["DREAM3D Version"] = np.bytes_(STAND_IN_VERSION)
        container = f.create_group("DataContainers/EBSD")
        geometry = container.create_group("_SIMPL_GEOMETRY")
        geometry.attrs["GeometryTypeName"] = np.bytes_("ImageGeometry")
        geometry.create_dataset("DIMENSIONS", data=np.array([nx, ny, nz], np.int64))
        geometry.create_dataset("SPACING", data=np.array(spacing_xyz_um, np.float32))
        geometry.create_dataset("ORIGIN", data=np.zeros(3, np.float32))
        cell = container.create_group("CellData")
        cell.attrs["AttributeMatrixType"] = np.array([3], np.uint32)
        cell.create_dataset("FeatureIds", data=ids_zyx[..., None])
        feature = container.create_group("Grain Data")
        feature.attrs["AttributeMatrixType"] = np.array([7], np.uint32)
        feature.create_dataset("EulerAngles", data=euler_rad.astype(np.float32))
        phases = np.ones((n_features, 1), np.int32)
        phases[0] = 0
        feature.create_dataset("Phases", data=phases)
        ensemble = container.create_group("CellEnsembleData")
        ensemble.attrs["AttributeMatrixType"] = np.array([11], np.uint32)
        ensemble.create_dataset("CrystalStructures", data=np.array([[999], [1]], np.uint32))


if __name__ == "__main__":
    main()
