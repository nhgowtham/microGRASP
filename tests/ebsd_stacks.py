"""Test helpers for the Reconstruction tests: synthetic serial-section EBSD slice stacks.

The same stack is written as Oxford .ctf slices, EDAX .ang slices or one Bruker h5ebsd file.

The stack is columnar Grains of one cubic (m-3m) phase on a 12 x 10 grid with a 0.5 µm step:

- Grain A, x < 3 (all rows): Bunge Euler (0, 0, 0), except in the first slice
- Grain D, x < 3 in the first slice only: (10, 20, 30), so the slice order can be checked
- Grain B, x >= 3 and y < 4: (45, 30, 10)
- Grain C, x >= 3 and y >= 4: (120, 60, 80)

With 4 slices 1.5 µm apart their volumes are A 33.75, D 11.25, B 54 and C 81 µm³ (D is 30
voxels, above DREAM.3D's minimum Grain size of 16).
"""

from pathlib import Path
from typing import Any

import h5py  # pyright: ignore[reportMissingTypeStubs]
import numpy as np
import numpy.typing as npt

X_CELLS = 12
Y_CELLS = 10
STEP_UM = 0.5
GRAIN_EULER_BUNGE_DEG = {
    "A": (0.0, 0.0, 0.0),
    "B": (45.0, 30.0, 10.0),
    "C": (120.0, 60.0, 80.0),
    "D": (10.0, 20.0, 30.0),
}
VOLUME_UM3_FOR_4_SLICES_1_5_UM_APART = {"A": 33.75, "B": 54.0, "C": 81.0, "D": 11.25}


def grain_letters(first_slice: bool = False) -> npt.NDArray[np.str_]:
    """The Grain of each map point: (Y_CELLS, X_CELLS) letters A (D in the first slice), B, C."""
    y, x = np.mgrid[0:Y_CELLS, 0:X_CELLS]
    return np.where(x < 3, "D" if first_slice else "A", np.where(y < 4, "B", "C"))


def write_ctf(path: Path, x_cells: int = X_CELLS, first_slice: bool = False) -> None:
    """Write one synthetic Oxford Channel 5 .ctf map of the Grains (cut to x_cells)."""
    lines = [
        "Channel Text File",
        "Prj\tsynthetic",
        "Author\tmicroGRASP tests",
        "JobMode\tGrid",
        f"XCells\t{x_cells}",
        f"YCells\t{Y_CELLS}",
        f"XStep\t{STEP_UM}",
        f"YStep\t{STEP_UM}",
        "AcqE1\t0",
        "AcqE2\t0",
        "AcqE3\t0",
        "Euler angles refer to Sample Coordinate system (CS0)!\tMag\t100\tCoverage\t100"
        "\tDevice\t0\tKV\t20\tTiltAngle\t70\tTiltAxis\t0",
        "Phases\t1",
        "3.524;3.524;3.524\t90;90;90\tNickel\t11\t225",
        "Phase\tX\tY\tBands\tError\tEuler1\tEuler2\tEuler3\tMAD\tBC\tBS",
    ]
    letters = grain_letters(first_slice)
    for y in range(Y_CELLS):
        for x in range(x_cells):
            e1, e2, e3 = GRAIN_EULER_BUNGE_DEG[str(letters[y, x])]
            lines.append(
                f"1\t{x * STEP_UM:.4f}\t{y * STEP_UM:.4f}\t8\t0"
                f"\t{e1:.4f}\t{e2:.4f}\t{e3:.4f}\t0.5\t150\t200"
            )
    # Bytes, so Windows does not turn the CRLF line ends into CR CR LF.
    path.write_bytes(("\r\n".join(lines) + "\r\n").encode())


def write_ang(path: Path, x_cells: int = X_CELLS, first_slice: bool = False) -> None:
    """Write one synthetic EDAX (TSL OIM) .ang map of the Grains (cut to x_cells)."""
    lines = [
        "# TEM_PIXperUM          1.000000",
        "# x-star                0.500000",
        "# y-star                0.500000",
        "# z-star                0.500000",
        "# WorkingDistance       15.000000",
        "#",
        "# Phase 1",
        "# MaterialName  \tNickel",
        "# Formula     \tNi",
        "# Info",
        "# Symmetry              43",
        "# LatticeConstants      3.524 3.524 3.524  90.000  90.000  90.000",
        "# NumberFamilies        0",
        "# Categories0 0 0 0 0 ",
        "#",
        "# GRID: SqrGrid",
        f"# XSTEP: {STEP_UM:.6f}",
        f"# YSTEP: {STEP_UM:.6f}",
        f"# NCOLS_ODD: {x_cells}",
        f"# NCOLS_EVEN: {x_cells}",
        f"# NROWS: {Y_CELLS}",
        "#",
        "# OPERATOR: \tmicroGRASP tests",
        "#",
        "# SAMPLEID: \tsynthetic",
        "#",
        "# SCANID: \t",
        "#",
    ]
    letters = grain_letters(first_slice)
    for y in range(Y_CELLS):
        for x in range(x_cells):
            e1, e2, e3 = np.radians(GRAIN_EULER_BUNGE_DEG[str(letters[y, x])])
            # phi1 PHI phi2 (radians), x, y, image quality, confidence index, phase, SEM, fit
            lines.append(
                f"  {e1:.5f}   {e2:.5f}   {e3:.5f}   {x * STEP_UM:.5f}   {y * STEP_UM:.5f}"
                "  1500.0  0.900  1  1000  0.500"
            )
    path.write_bytes(("\r\n".join(lines) + "\r\n").encode())


def write_slice_stack(folder: Path, names: list[str], first_slice: str) -> list[Path]:
    """Write one synthetic slice per name into folder (.ctf or .ang by its suffix).

    first_slice holds Grain D. Returns the paths in the order of names.
    """
    folder.mkdir(parents=True, exist_ok=True)
    paths = [folder / name for name in names]
    for path in paths:
        write_slice = write_ang if path.suffix == ".ang" else write_ctf
        write_slice(path, first_slice=path.name == first_slice)
    return paths


def write_bruker_h5ebsd(path: Path, scans: int) -> None:
    """Write a synthetic Bruker Nano Esprit h5ebsd file of the Grains, one scan per slice.

    Scan 1 holds Grain D. Strings and header values are one-element arrays, which DREAM.3D 6.5
    reads (it refused a variable-length scalar Manufacturer string); orix reads both.
    """
    points = X_CELLS * Y_CELLS
    y, x = (axis.ravel() for axis in np.mgrid[0:Y_CELLS, 0:X_CELLS])
    file: Any
    with h5py.File(path, "w") as file:
        _put(file, "Manufacturer", "Bruker Nano")
        _put(file, "Version", "Esprit 2.3")
        for scan in range(1, scans + 1):
            ebsd = file.create_group(f"Scan {scan}/EBSD")
            header = ebsd.create_group("Header")
            for name, value in {
                "NCOLS": X_CELLS, "NROWS": Y_CELLS, "NPoints": points,
                "XSTEP": STEP_UM, "YSTEP": STEP_UM, "Grid Type": "isometric",
                "CameraTilt": 0.0, "SampleTilt": 70.0, "KV": 20.0, "WD": 15.0,
                "Magnification": 100.0, "MapStepFactor": 1.0, "MADMax": 1.5,
                "MaxRadonBandCount": 11, "MinIndexedBands": 5, "TopClip": 1.0,
                "PatternWidth": 1, "PatternHeight": 1, "UnClippedPatternHeight": 1,
                "PixelByteCount": 1, "SEPixelSizeX": 1.0, "SEPixelSizeY": 1.0,
                "DetectorFullHeightMicrons": 1.0, "DetectorFullWidthMicrons": 1.0,
                "ZOffset": 0.0, "OriginalFile": "synthetic",
            }.items():  # fmt: skip
                _put(header, name, value)
            phase = header.create_group("Phases/1")
            for name, value in {
                "Name": "Nickel", "Formula": "Ni", "IT": 225, "Setting": 1, "SpaceGroup": "Fm-3m",
            }.items():  # fmt: skip
                _put(phase, name, value)
            phase.create_dataset("LatticeConstants", data=[3.524, 3.524, 3.524, 90.0, 90.0, 90.0])
            _put(phase.create_group("AtomPositions"), "1", "Ni,0,0,0,1")
            euler_deg = np.array(
                [GRAIN_EULER_BUNGE_DEG[str(letter)] for letter in grain_letters(scan == 1).ravel()]
            )
            data = ebsd.create_group("Data")
            for name, values in {
                "phi1": euler_deg[:, 0], "PHI": euler_deg[:, 1], "phi2": euler_deg[:, 2],
                "Phase": np.ones(points, np.int32), "MAD": np.full(points, 0.5),
                "MADPhase": np.ones(points, np.int32), "NIndexedBands": np.full(points, 8),
                "RadonBandCount": np.full(points, 9), "RadonQuality": np.full(points, 0.9),
                "DD": np.full(points, 0.6), "PCX": np.full(points, 0.5),
                "PCY": np.full(points, 0.5), "X BEAM": x, "Y BEAM": y,
                "X SAMPLE": x * STEP_UM, "Y SAMPLE": y * STEP_UM, "Z SAMPLE": np.zeros(points),
            }.items():  # fmt: skip
                float_or_int = np.int32 if values.dtype.kind == "i" else np.float32
                data.create_dataset(name, data=values.astype(float_or_int))
            sem = ebsd.create_group("SEM")
            sem.create_dataset("SEM IX", data=x.astype(np.int32))
            sem.create_dataset("SEM IY", data=y.astype(np.int32))


def _put(group: Any, name: str, value: str | float) -> None:
    """Write a value as a one-element dataset."""
    data = np.array([value.encode() if isinstance(value, str) else value])
    group.create_dataset(name, data=data)
