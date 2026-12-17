"""Test helpers shared by the Convert-seam tests: read a Bundle back as the viewer would."""

import json
from pathlib import Path
from typing import Any

import numpy as np
import numpy.typing as npt
import zstandard


def open_bundle(bundle_dir: Path) -> tuple[dict[str, Any], npt.NDArray[np.uint16]]:
    """Read a Bundle's grain table document and its ID volume, as the viewer would."""
    table: dict[str, Any] = json.loads((bundle_dir / "grains.json").read_text())
    id_volume_meta = table["metadata"]["id_volume"]
    raw = zstandard.ZstdDecompressor().decompress(
        (bundle_dir / id_volume_meta["file"]).read_bytes()
    )
    shape_zyx: list[int] = id_volume_meta["shape_zyx"]
    ids = np.frombuffer(raw, dtype=np.dtype("<u2")).reshape(shape_zyx)
    return table, ids


def grain(table: dict[str, Any], grain_id: int) -> dict[str, Any]:
    """Return the grain-table entry with this ID."""
    (entry,) = [g for g in table["grains"] if g["id"] == grain_id]
    return entry
