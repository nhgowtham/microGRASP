"""Reader for Neper .tesr (raster) and .tess (tessellation) files, as written by Neper 4.x.

Neper has no units; its lengths are read as µm. Orientations are converted from the
descriptor and convention named in the file's `*ori` header into the ADR 0002 quaternion.
Neper's `passive` orientations are already that rotation (sample to crystal); `active` ones are
its inverse. All Grains are put in phase 1, with the symmetry named by `*crysym`.
"""

import re
from collections.abc import Callable
from pathlib import Path
from typing import TypeVar

import numpy as np
import numpy.typing as npt

from micrograsp.model import GrainMap
from micrograsp.orient import quaternions_from_bunge_euler
from micrograsp.scale import TARGET_VOXELS

# Neper's *crysym: a crystal system name, or a Laue group symbol, taken as is.
_LAUE_GROUPS = {"triclinic": "-1", "cubic": "m-3m", "hexagonal": "6/mmm"} | {
    group: group
    for group in ("-1", "2/m", "mmm", "4/m", "4/mmm", "-3", "-3m", "6/m", "6/mmm", "m-3", "m-3m")
}
# Each .tesr data format: numpy dtype of one voxel, or None for whitespace-separated text.
_TESR_DATA = {
    "ascii": None,
    "binary8": np.dtype("u1"),
    "binary16": np.dtype("<u2"),
    "binary16_big": np.dtype(">u2"),
    "binary32": np.dtype("<u4"),
    "binary32_big": np.dtype(">u4"),
}
# A .tess is rasterised with cubic voxels, about this many per Grain on average (16³), and at
# most TARGET_VOXELS in all, so the rasterised Microstructure is never scaled down again.
_TESS_VOXELS_PER_GRAIN = 16**3

_Record = TypeVar("_Record")


def read_tesr(path: Path) -> GrainMap:
    """Read a Neper .tesr raster file into a GrainMap."""
    raw = path.read_bytes()
    data_at = raw.find(b"**data")
    if data_at < 0:
        raise ValueError(f"{path}: no **data section")
    # Only the header is text: the binary data may hold any byte, whitespace included.
    header = raw[:data_at].decode("ascii")
    # The format word is on the line after **data; lines may end in \r\n (Windows).
    format_end = raw.index(b"\n", raw.index(b"\n", data_at) + 1)
    data_format = raw[data_at + len(b"**data") : format_end].decode("ascii").split()
    sections = _sections(header)

    general = sections["**general"]
    if general[0] != "3":
        raise ValueError(f"{path}: only 3D .tesr files are supported (dimension {general[0]})")
    nx, ny, nz = (int(v) for v in general[1:4])
    spacing_um = _xyz(general[4:7])
    origin_um = _xyz(sections["*origin"]) if "*origin" in sections else (0.0, 0.0, 0.0)

    if len(data_format) != 1 or data_format[0] not in _TESR_DATA:
        raise ValueError(
            f"{path}: unsupported **data format {' '.join(data_format)!r} "
            f"(expected one of {', '.join(_TESR_DATA)}, with the data in the file)"
        )
    dtype = _TESR_DATA[data_format[0]]
    n_voxels = nx * ny * nz
    body = raw[format_end + 1 :]
    if dtype is None:
        values = np.array(body.split(b"***end")[0].split(), dtype=np.int64)
    else:
        values = np.frombuffer(body[: n_voxels * dtype.itemsize], dtype=dtype)
        if not body[n_voxels * dtype.itemsize :].strip().startswith(b"***end"):
            raise ValueError(f"{path}: **data does not hold exactly {n_voxels} voxels")
    if values.size != n_voxels:
        raise ValueError(f"{path}: **data holds {values.size} voxels, expected {n_voxels}")
    # Neper writes x fastest, then y, then z.
    ids = values.astype(np.int32).reshape(nz, ny, nx)

    n_cells = int(sections["**cell"][0])
    cell_ids = np.array(sections.get("*id", range(1, n_cells + 1)), dtype=np.int32)
    return _grain_map(path, ids, spacing_um, origin_um, cell_ids, sections)


def read_tess(path: Path) -> GrainMap:
    """Read a Neper .tess tessellation file into a GrainMap, rasterising its cells to voxels.

    Each cell is taken as the convex polyhedron bounded by its face planes; a voxel belongs to
    the cell whose planes all have the voxel centre on the cell's side.
    """
    lines = path.read_text().splitlines()
    sections = _sections("\n".join(lines))
    if sections["**general"][0] != "3":
        raise ValueError(f"{path}: only 3D .tess files are supported")
    n_cells = int(sections["**cell"][0])
    cell_ids = np.array(sections.get("*id", range(1, n_cells + 1)), dtype=np.int32)

    vertices_um = _records(lines, "**vertex", lambda rec: [float(v) for v in rec[0][1:4]], 1)
    # A face record is 4 lines: vertices, edges, plane "d a b c" (a x + b y + c z = d), state.
    faces = _records(
        lines,
        "**face",
        lambda rec: ([int(v) for v in rec[0][2:]], [float(v) for v in rec[2][:4]]),
        4,
    )
    cell_faces = _records(lines, "**polyhedron", lambda rec: [abs(int(f)) for f in rec[0][2:]], 1)

    all_vertices_um: npt.NDArray[np.float64] = np.array(vertices_um, dtype=np.float64)
    corner_um = all_vertices_um.min(axis=0)
    extent_um = all_vertices_um.max(axis=0) - corner_um
    voxels = min(_TESS_VOXELS_PER_GRAIN * n_cells, TARGET_VOXELS)
    edge_um = float(np.cbrt(np.prod(extent_um) / voxels))
    # Floor, not round, so the grid never exceeds the voxel budget.
    shape_xyz = [max(int(float(e) / edge_um), 1) for e in extent_um]
    spacing_xyz = extent_um / np.array(shape_xyz)
    # Voxel-centre coordinates along x, y and z.
    centres_um: list[npt.NDArray[np.float64]] = [
        corner_um[a] + (np.arange(shape_xyz[a]) + 0.5) * spacing_xyz[a] for a in range(3)
    ]
    tolerance_um = 1e-9 * float(extent_um.max())

    ids = np.zeros(tuple(reversed(shape_xyz)), dtype=np.int32)
    for cell_id, face_ids in zip(cell_ids.tolist(), cell_faces, strict=True):
        vertex_ids = sorted({v for f in face_ids for v in faces[f - 1][0]})
        cell_vertices_um = all_vertices_um[np.array(vertex_ids) - 1]
        # Only the voxels whose centres fall in the cell's bounding box need testing.
        lo_um: list[float] = cell_vertices_um.min(axis=0).tolist()
        hi_um: list[float] = cell_vertices_um.max(axis=0).tolist()
        x, y, z = (
            slice(
                int(np.searchsorted(centres_um[a], lo_um[a] - tolerance_um)),
                int(np.searchsorted(centres_um[a], hi_um[a] + tolerance_um, "right")),
            )
            for a in range(3)
        )
        block = ids[z, y, x]
        inside = np.ones(block.shape, dtype=bool)
        cell_centre_um = cell_vertices_um.mean(axis=0)
        for f in face_ids:
            d, a, b, c = faces[f - 1][1]
            sign = np.sign(
                a * cell_centre_um[0] + b * cell_centre_um[1] + c * cell_centre_um[2] - d
            )
            distance_um = (
                a * centres_um[0][x][None, None, :]
                + b * centres_um[1][y][None, :, None]
                + c * centres_um[2][z][:, None, None]
                - d
            )
            inside &= sign * distance_um >= -tolerance_um
        # A voxel centre on a shared face goes to the first cell that claims it.
        block[inside & (block == 0)] = cell_id

    return _grain_map(
        path, ids, _xyz(spacing_xyz.tolist()), _xyz(corner_um.tolist()), cell_ids, sections
    )


def _grain_map(
    path: Path,
    ids: npt.NDArray[np.int32],
    spacing_um: tuple[float, float, float],
    origin_um: tuple[float, float, float],
    cell_ids: npt.NDArray[np.int32],
    sections: dict[str, list[str]],
) -> GrainMap:
    """Build the GrainMap from voxel IDs and the cell section's orientations and symmetry."""
    if "*crysym" not in sections or sections["*crysym"][0] not in _LAUE_GROUPS:
        found = sections.get("*crysym", ["(none)"])[0]
        raise ValueError(
            f"{path}: crystal symmetry {found!r} is not one of {', '.join(_LAUE_GROUPS)}, "
            "so its IPF colours are undefined"
        )
    if "*ori" not in sections:
        raise ValueError(f"{path}: no *ori section, so the Grains have no orientation")
    quaternions = _quaternions(path, sections["*ori"], len(cell_ids))
    grain_ids = np.unique(ids)
    grain_ids = grain_ids[grain_ids > 0].astype(np.int32)
    row_of_cell = {int(c): row for row, c in enumerate(cell_ids)}
    missing = [int(g) for g in grain_ids if int(g) not in row_of_cell]
    if missing:
        raise ValueError(f"{path}: voxels hold cell IDs {missing[:5]} that are not in *id")
    return GrainMap(
        ids=ids,
        spacing_um=spacing_um,
        origin_um=origin_um,
        grain_ids=grain_ids,
        phases=np.ones(len(grain_ids), dtype=np.int32),
        quaternions=quaternions[[row_of_cell[int(g)] for g in grain_ids]],
        laue_groups={1: _LAUE_GROUPS[sections["*crysym"][0]]},
    )


def _quaternions(path: Path, ori: list[str], n_cells: int) -> npt.NDArray[np.float64]:
    """Convert the *ori section (header, then one row per cell) to ADR 0002 quaternions."""
    descriptor, _, convention = ori[0].partition(":")
    if convention not in ("active", "passive"):
        raise ValueError(f"{path}: orientation {ori[0]!r} has no :active or :passive convention")
    n_values = {"euler-bunge": 3, "rodrigues": 3, "quaternion": 4}.get(descriptor)
    if n_values is None:
        raise ValueError(
            f"{path}: unsupported orientation descriptor {descriptor!r} "
            "(expected euler-bunge, rodrigues or quaternion)"
        )
    values = np.array(ori[1 : 1 + n_cells * n_values], dtype=np.float64).reshape(-1, n_values)
    if len(values) != n_cells:
        raise ValueError(f"{path}: *ori holds {len(values)} orientations for {n_cells} cells")
    if descriptor == "euler-bunge":
        quats = quaternions_from_bunge_euler(np.radians(values))
    elif descriptor == "rodrigues":
        # Neper's Rodrigues vector is the quaternion's vector part over its scalar part.
        quats = np.hstack([np.ones((n_cells, 1)), values])
    else:
        quats = values
    quats = quats / np.linalg.norm(quats, axis=1, keepdims=True)
    if convention == "active":
        quats = quats * np.array([1.0, -1.0, -1.0, -1.0])  # the inverse rotation
    return np.where(quats[:, :1] < 0, -quats, quats)


def _sections(text: str) -> dict[str, list[str]]:
    """Split a Neper file into its `**section` and `*field` tokens, the first of each name."""
    sections: dict[str, list[str]] = {}
    current: list[str] = []
    for token in text.split():
        if re.fullmatch(r"\*{1,2}[a-z]+", token):
            current = []
            sections.setdefault(token, current)
        else:
            current.append(token)
    return sections


def _records(
    lines: list[str],
    section: str,
    parse: Callable[[list[list[str]]], _Record],
    lines_per_record: int,
) -> list[_Record]:
    """Parse the fixed-size records of a .tess section, in ID order (IDs run 1..N)."""
    start = next(i for i, line in enumerate(lines) if line.strip() == section)
    count = int(lines[start + 1])
    body = lines[start + 2 : start + 2 + count * lines_per_record]
    return [
        parse([body[i + j].split() for j in range(lines_per_record)])
        for i in range(0, len(body), lines_per_record)
    ]


def _xyz(values: list[str] | list[float]) -> tuple[float, float, float]:
    x, y, z = (float(v) for v in values)
    return (x, y, z)
