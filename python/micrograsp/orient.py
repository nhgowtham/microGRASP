"""Orientation conventions (conversions into the ADR 0002 quaternion) and IPF colours."""

import json
import struct
import sys
import zlib
from pathlib import Path
from typing import Any

import numpy as np
import numpy.typing as npt

# The file beside the key images that says where each direction falls on them.
KEY_GEOMETRY_FILE = "geometry.json"

# The eleven Laue groups by their Hermann-Mauguin symbol, as orix names them.
LAUE_GROUP_NAMES = ("-1", "2/m", "mmm", "4/m", "4/mmm", "-3", "-3m", "6/m", "6/mmm", "m-3", "m-3m")


def quaternions_from_bunge_euler(euler_rad: npt.NDArray[np.floating]) -> npt.NDArray[np.float64]:
    """Convert passive Bunge (ZXZ) Euler angles to ADR 0002 quaternions.

    euler_rad: (N, 3) (phi1, Phi, phi2) in radians. Returns (N, 4) float64.
    Rowenhorst et al. (2015), doi:10.1088/0965-0393/23/8/083501, with P = -1 as in DAMASK.
    """
    euler = np.asarray(euler_rad, dtype=np.float64)
    phi1, big_phi, phi2 = euler[:, 0], euler[:, 1], euler[:, 2]
    sigma = (phi1 + phi2) / 2
    delta = (phi1 - phi2) / 2
    c = np.cos(big_phi / 2)
    s = np.sin(big_phi / 2)
    quats = np.stack(
        [c * np.cos(sigma), s * np.cos(delta), s * np.sin(delta), c * np.sin(sigma)], axis=1
    )
    return np.where(quats[:, :1] < 0, -quats, quats)


def bunge_euler_from_quaternions(quats: npt.NDArray[np.float64]) -> npt.NDArray[np.float64]:
    """Convert ADR 0002 quaternions to passive Bunge (ZXZ) Euler angles.

    quats: (N, 4) float64. Returns (N, 3) (phi1, Phi, phi2) in radians, each in [0, 2 pi).
    Rowenhorst et al. (2015), doi:10.1088/0965-0393/23/8/083501, eq. A.13 with P = -1.
    """
    q0, q1, q2, q3 = (quats[:, i] for i in range(4))
    q03 = q0**2 + q3**2
    q12 = q1**2 + q2**2
    chi = np.sqrt(q03 * q12)
    general = chi > 1e-12
    safe_chi = np.where(general, chi, 1.0)
    phi1 = np.arctan2((q1 * q3 + q0 * q2) / safe_chi, (q0 * q1 - q2 * q3) / safe_chi)
    big_phi = np.arctan2(2 * chi, q03 - q12)
    phi2 = np.arctan2((q1 * q3 - q0 * q2) / safe_chi, (q2 * q3 + q0 * q1) / safe_chi)
    # chi = 0: Phi is 0 or pi, only phi1 + phi2 (or phi1 - phi2) is defined; put it all in phi1.
    phi1_degenerate = np.where(
        q12 < 1e-12, np.arctan2(2 * q0 * q3, q0**2 - q3**2), np.arctan2(2 * q1 * q2, q1**2 - q2**2)
    )
    euler = np.stack(
        [np.where(general, phi1, phi1_degenerate), big_phi, np.where(general, phi2, 0.0)], axis=1
    )
    return np.mod(euler, 2 * np.pi)


def ipf_colours(
    quats: npt.NDArray[np.float64], laue_group: str, sample_direction: str
) -> npt.NDArray[np.float64]:
    """Colour orientations by the crystal direction parallel to a sample axis (TSL IPF key).

    quats: (N, 4) float64, ADR 0002 convention, all of one phase with this Laue group symbol.
    sample_direction: "x", "y" or "z". Returns (N, 3) float64 sRGB in [0, 1].
    """
    # orix is imported here, not at module level, so the CLI starts without loading it.
    from orix.plot import IPFColorKeyTSL
    from orix.quaternion import Orientation
    from orix.vector import Vector3d

    group = _laue_group(laue_group)
    # orix quaternions use P = +1: the same rotation has the opposite vector part (ADR 0002).
    # orix's hint says tuple[Symmetry, Symmetry], but its docs and code take one Symmetry.
    orientations = Orientation(
        quats * np.array([1, -1, -1, -1]),
        symmetry=group,  # pyright: ignore[reportArgumentType]
    )
    direction = {"x": Vector3d.xvector(), "y": Vector3d.yvector(), "z": Vector3d.zvector()}
    key = IPFColorKeyTSL(group, direction=direction[sample_direction])
    return np.asarray(key.orientation2color(orientations), dtype=np.float64)


def ipf_key_rgba(laue_group: str, width_px: int) -> npt.NDArray[np.uint8]:
    """Draw the TSL IPF colour key of a Laue group: its fundamental sector in stereographic
    projection, coloured as ipf_colours colours the crystal direction at each pixel.

    Returns (H, W, 4) uint8 RGBA, row 0 at the top (largest projected y); pixels outside the
    sector are transparent. H follows from the sector's aspect ratio.
    """
    from orix.plot import DirectionColorKeyTSL
    from orix.projections import InverseStereographicProjection

    group = _laue_group(laue_group)
    x_min, y_max, unit_per_px, height_px = _key_frame(laue_group, width_px)
    # Pixel centres, row 0 at the top.
    columns, rows = np.meshgrid(np.arange(width_px), np.arange(height_px))
    pixel_x = x_min + (columns.ravel() + 0.5) * unit_per_px
    pixel_y = y_max - (rows.ravel() + 0.5) * unit_per_px
    directions = InverseStereographicProjection().xy2vector(pixel_x, pixel_y)
    sector = group.fundamental_sector
    in_sector = np.asarray(directions <= sector) & (np.hypot(pixel_x, pixel_y) <= 1)
    rgb = DirectionColorKeyTSL(group).direction2color(directions)
    rgba = np.zeros((height_px * width_px, 4), dtype=np.uint8)
    rgba[in_sector, :3] = np.round(np.clip(rgb[in_sector], 0, 1) * 255).astype(np.uint8)
    rgba[in_sector, 3] = 255
    return rgba.reshape(height_px, width_px, 4)


def ipf_key_geometry(laue_group: str, width_px: int) -> dict[str, Any]:
    """What the web app needs to mark a crystal direction on the key ipf_key_rgba draws.

    Returns the group's symmetry operations as row-major 3x3 matrices acting on crystal
    directions (improper ones included); the inward normals of its fundamental sector (a unit
    direction d is inside when d . n > -1e-9 for every normal n); and the image frame: a
    direction's stereographic (x, y) = (d_x, d_y) / (1 + d_z) sits at column
    (x - x_min) / unit_per_px and row (y_max - y) / unit_per_px of a width_px x height_px image.
    """
    from orix.vector import Vector3d

    group = _laue_group(laue_group)
    x_min, y_max, unit_per_px, height_px = _key_frame(laue_group, width_px)
    # Each operation's matrix from its action on the axes, so improper ones come out right.
    axes = Vector3d(np.eye(3))
    operations = [np.asarray((operation * axes).data).T for operation in group]
    return {
        "operations": [_rounded(matrix.ravel()) for matrix in operations],
        "sector_normals": [_rounded(normal) for normal in group.fundamental_sector.data],
        "x_min": _rounded_one(x_min),
        "y_max": _rounded_one(y_max),
        "unit_per_px": _rounded_one(unit_per_px),
        "width_px": width_px,
        "height_px": height_px,
    }


def _key_frame(laue_group: str, width_px: int) -> tuple[float, float, float, int]:
    """The frame of a Laue group's key image: x_min, y_max, unit_per_px and height_px."""
    from orix.projections import StereographicProjection
    from orix.sampling import sample_S2  # pyright: ignore[reportUnknownVariableType]
    from orix.vector import Vector3d

    sector = _laue_group(laue_group).fundamental_sector
    # The sector's extent, from directions sampled densely inside it.
    sampled = sample_S2(0.25)
    x, y = StereographicProjection().vector2xy(Vector3d(sampled[sampled <= sector]))
    x_min, x_max, y_min, y_max = float(x.min()), float(x.max()), float(y.min()), float(y.max())
    unit_per_px = (x_max - x_min) / width_px
    return x_min, y_max, unit_per_px, round((y_max - y_min) / unit_per_px)


def _rounded(values: npt.NDArray[np.float64]) -> list[float]:
    """Values rounded as _rounded_one rounds each."""
    return [_rounded_one(float(value)) for value in values]


def _rounded_one(value: float) -> float:
    """value rounded to 9 decimals, with -0.0 as 0.0: last-digit noise differs between
    platforms' maths libraries, and must not change the written file."""
    return round(value, 9) + 0.0


def write_ipf_keys(folder: Path, width_px: int = 200) -> None:
    """Write the IPF key of every Laue group as `<symbol>.png` (with "/" as "_") into folder,
    and the geometry of all of them (see ipf_key_geometry) as KEY_GEOMETRY_FILE."""
    folder.mkdir(parents=True, exist_ok=True)
    for name in LAUE_GROUP_NAMES:
        png = _png_from_rgba(ipf_key_rgba(name, width_px))
        (folder / f"{name.replace('/', '_')}.png").write_bytes(png)
    geometry = {name: ipf_key_geometry(name, width_px) for name in LAUE_GROUP_NAMES}
    (folder / KEY_GEOMETRY_FILE).write_text(json.dumps(geometry, indent=1) + "\n")


def _png_from_rgba(rgba: npt.NDArray[np.uint8]) -> bytes:
    """Encode (H, W, 4) uint8 RGBA as an 8-bit RGBA PNG (no filtering)."""
    height_px, width_px = rgba.shape[:2]

    def chunk(kind: bytes, data: bytes) -> bytes:
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

    # Each scanline starts with filter type 0 (none).
    scanlines = b"".join(b"\x00" + row.tobytes() for row in rgba)
    header = struct.pack(">IIBBBBB", width_px, height_px, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(scanlines, 9))
        + chunk(b"IEND", b"")
    )


def _laue_group(name: str) -> Any:
    """The orix Symmetry of a Laue group, by its symbol (one of LAUE_GROUP_NAMES)."""
    from orix.quaternion import symmetry

    groups = (
        symmetry.Ci, symmetry.C2h, symmetry.D2h, symmetry.C4h, symmetry.D4h, symmetry.S6,
        symmetry.D3d, symmetry.C6h, symmetry.D6h, symmetry.Th, symmetry.Oh,
    )  # fmt: skip
    return next(group for group in groups if group.name == name)


if __name__ == "__main__":
    # Regenerate the web app's IPF key images: python -m micrograsp.orient web/src/ipf-keys
    write_ipf_keys(Path(sys.argv[1]))
