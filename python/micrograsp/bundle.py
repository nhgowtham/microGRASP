"""Bundle writer: the grain table (grains.json), the zstd-compressed ID volume (ids.bin) and the
Grain meshes (scene.glb)."""

import json
from dataclasses import asdict
from importlib.metadata import version
from pathlib import Path
from typing import Any

import numpy as np
import numpy.typing as npt
import zstandard

from micrograsp.mesh import mesh_grains
from micrograsp.model import GrainMap, measure_grains
from micrograsp.orient import bunge_euler_from_quaternions, ipf_colours
from micrograsp.scale import ScaleDown
from micrograsp.scene import write_scene

BUNDLE_FORMAT_VERSION = 1
ORIENTATION_CONVENTION = (
    "unit quaternion (w, x, y, z), passive (sample to crystal), P = -1, w >= 0 (DAMASK, ADR 0002); "
    "Euler angles are Bunge ZXZ in degrees, derived from the quaternion"
)
COLOUR_CONVENTION = (
    "sRGB, components in [0, 1]; ipf_x/ipf_y/ipf_z: crystal direction parallel to the sample "
    "axis, orix IPFColorKeyTSL for the phase's Laue group; phase: one colour per phase; "
    "random: contrast colour from the grain ID"
)
# ids.bin holds uint16 grain IDs, so larger IDs cannot be stored.
MAX_GRAIN_ID = 65_535
# Okabe and Ito's colour-blind-safe palette (https://jfly.uni-koeln.de/color/), cycled by phase.
PHASE_PALETTE = np.array(
    [[230, 159, 0], [86, 180, 233], [0, 158, 115], [240, 228, 66], [0, 114, 178], [213, 94, 0],
     [204, 121, 167]]
) / 255  # fmt: skip


def write_bundle(
    grain_map: GrainMap,
    bundle_dir: Path,
    source_name: str,
    scaled_down: ScaleDown | None = None,
) -> None:
    """Write the Bundle of one GrainMap into bundle_dir, recording any scaling down applied."""
    if len(grain_map.grain_ids) > MAX_GRAIN_ID:
        raise ValueError(
            f"{len(grain_map.grain_ids):,} Grains remain after scaling down, but a Bundle holds "
            f"at most {MAX_GRAIN_ID:,} (16-bit grain IDs)"
        )
    if grain_map.ids.max() > MAX_GRAIN_ID:
        raise ValueError(f"grain IDs above {MAX_GRAIN_ID} do not fit the 16-bit ID volume")
    table = measure_grains(grain_map)
    euler_bunge_deg = np.degrees(bunge_euler_from_quaternions(grain_map.quaternions))
    colours = grain_colours(grain_map)
    grains: list[dict[str, Any]] = [
        {
            "id": int(grain_id),
            "phase": int(grain_map.phases[row]),
            "quaternion": grain_map.quaternions[row].tolist(),
            "euler_bunge_deg": euler_bunge_deg[row].tolist(),
            "volume_um3": float(table.volume_um3[row]),
            "equivalent_diameter_um": float(table.equivalent_diameter_um[row]),
            "centroid_um": table.centroid_um[row].tolist(),
            "neighbours": table.neighbours[row],
            "on_surface": bool(table.on_surface[row]),
            "colours": {name: rgb[row].tolist() for name, rgb in colours.items()},
        }
        for row, grain_id in enumerate(grain_map.grain_ids)
    ]
    document = {
        "metadata": {
            "bundle_format_version": BUNDLE_FORMAT_VERSION,
            "micrograsp_version": version("micrograsp"),
            "source_file": source_name,
            "spacing_um": list(grain_map.spacing_um),
            "origin_um": list(grain_map.origin_um),
            "orientation_convention": ORIENTATION_CONVENTION,
            "phases": {
                str(phase): {"laue_group": laue_group}
                for phase, laue_group in sorted(grain_map.laue_groups.items())
            },
            "colours": COLOUR_CONVENTION,
            "scaled_down": None if scaled_down is None else asdict(scaled_down),
            "id_volume": {
                "file": "ids.bin",
                "dtype": "uint16",
                "byte_order": "little",
                "compression": "zstd",
                "shape_zyx": list(grain_map.ids.shape),
                "axis_order": "z, y, x (x varies fastest); origin is the corner of voxel (0, 0, 0)",
            },
        },
        "grains": grains,
    }
    bundle_dir.mkdir(parents=True, exist_ok=True)
    (bundle_dir / "grains.json").write_text(json.dumps(document, indent=1))
    id_bytes = grain_map.ids.astype("<u2").tobytes(order="C")
    (bundle_dir / "ids.bin").write_bytes(zstandard.ZstdCompressor().compress(id_bytes))
    write_scene(mesh_grains(grain_map), grain_map.grain_ids, bundle_dir / "scene.glb")


def grain_colours(grain_map: GrainMap) -> dict[str, npt.NDArray[np.float64]]:
    """Colour each Grain by IPF X, Y and Z, by phase and randomly for contrast.

    Each value is (N, 3) float64 sRGB in [0, 1], row i belonging to grain_ids[i].
    """
    colours = {f"ipf_{axis}": np.empty((len(grain_map.grain_ids), 3)) for axis in "xyz"}
    colours["phase"] = PHASE_PALETTE[(grain_map.phases - 1) % len(PHASE_PALETTE)]
    # Golden-ratio hue steps keep nearby grain IDs far apart in hue, and depend on the ID only,
    # so a re-conversion gives the same colours.
    hue = np.mod(grain_map.grain_ids * 0.618033988749895, 1.0)
    colours["random"] = _rgb_from_hsv(hue, saturation=0.65, value=0.95)
    for phase, laue_group in grain_map.laue_groups.items():
        rows = grain_map.phases == phase
        for axis in "xyz":
            colours[f"ipf_{axis}"][rows] = ipf_colours(
                grain_map.quaternions[rows], laue_group, axis
            )
    return colours


def _rgb_from_hsv(
    hue: npt.NDArray[np.float64], saturation: float, value: float
) -> npt.NDArray[np.float64]:
    """Convert hues in [0, 1) at one saturation and value to (N, 3) sRGB in [0, 1]."""
    # The standard HSV formula: f(n) = V - V S max(0, min(k, 4 - k, 1)), k = (n + 6 H) mod 6.
    k = np.mod(np.array([5, 3, 1]) + 6 * hue[:, None], 6)
    return value - value * saturation * np.clip(np.minimum(k, 4 - k), 0, 1)
