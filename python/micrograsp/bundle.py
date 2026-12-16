"""Bundle writer: the grain table (grains.json), the zstd-compressed ID volume (ids.bin) and the
Grain meshes (scene.glb)."""

import json
from importlib.metadata import version
from pathlib import Path
from typing import Any

import numpy as np
import zstandard

from micrograsp.mesh import mesh_grains
from micrograsp.model import GrainMap, measure_grains
from micrograsp.orient import bunge_euler_from_quaternions
from micrograsp.scene import write_scene

BUNDLE_FORMAT_VERSION = 1
ORIENTATION_CONVENTION = (
    "unit quaternion (w, x, y, z), passive (sample to crystal), P = -1, w >= 0 (DAMASK, ADR 0002); "
    "Euler angles are Bunge ZXZ in degrees, derived from the quaternion"
)
# ids.bin holds uint16 grain IDs, so larger IDs cannot be stored.
MAX_GRAIN_ID = 65_535


def write_bundle(grain_map: GrainMap, bundle_dir: Path, source_name: str) -> None:
    """Write the Bundle of one GrainMap into bundle_dir, creating it if needed."""
    if grain_map.ids.max() > MAX_GRAIN_ID:
        raise ValueError(f"grain IDs above {MAX_GRAIN_ID} do not fit the 16-bit ID volume")
    table = measure_grains(grain_map)
    euler_bunge_deg = np.degrees(bunge_euler_from_quaternions(grain_map.quaternions))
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
