"""Info: a short summary of a raw Microstructure file or a Bundle, to check it before a talk."""

import json
import zipfile
from collections import Counter
from pathlib import Path
from typing import Any

import numpy as np

from micrograsp.convert import read_microstructure
from micrograsp.scale import ScaleDown, scale_down

GRAIN_TABLE = "grains.json"


def describe(path: Path, mapping_path: Path | None = None) -> str:
    """Summarise a raw file or a Bundle (folder or .zip): grain count, size, phases, scaling down.

    A raw file is read with the reader `micrograsp convert` would use, and the scaling down that
    conversion would apply is reported; a Bundle reports the scaling down recorded in it.
    """
    if mapping_path is None and is_bundle(path):
        return _describe_bundle(path, read_grain_table(path))
    if path.is_dir():
        raise ValueError(f"{path}: not a Bundle (it holds no {GRAIN_TABLE})")
    grain_map = read_microstructure(path, mapping_path)
    _, scaled_down = scale_down(grain_map)
    counts = Counter(int(phase) for phase in grain_map.phases)
    return "\n".join(
        [
            f"Raw file: {path.name}",
            *_shared_lines(
                len(grain_map.grain_ids),
                tuple(int(n) for n in grain_map.ids.shape),
                grain_map.spacing_um,
                {phase: (laue, counts[phase]) for phase, laue in grain_map.laue_groups.items()},
            ),
            "Scaling down: "
            + ("none needed" if scaled_down is None else f"would be {_lower(scaled_down)}"),
        ]
    )


def is_bundle(path: Path) -> bool:
    """True if path is a Bundle folder or a .zip holding one."""
    if path.is_dir():
        return (path / GRAIN_TABLE).is_file()
    if path.suffix.lower() == ".zip" and zipfile.is_zipfile(path):
        with zipfile.ZipFile(path) as zipped:
            return any(Path(name).name == GRAIN_TABLE for name in zipped.namelist())
    return False


def read_grain_table(bundle: Path) -> dict[str, Any]:
    """Read grains.json of a Bundle folder, or of a .zip holding it at its top or in one folder."""
    if bundle.is_dir():
        return json.loads((bundle / GRAIN_TABLE).read_text())
    with zipfile.ZipFile(bundle) as zipped:
        name = next(name for name in zipped.namelist() if Path(name).name == GRAIN_TABLE)
        return json.loads(zipped.read(name))


def _describe_bundle(path: Path, table: dict[str, Any]) -> str:
    metadata = table["metadata"]
    counts = Counter(int(grain["phase"]) for grain in table["grains"])
    recorded = metadata["scaled_down"]
    scaled_down = None if recorded is None else _recorded_scale_down(recorded)
    return "\n".join(
        [
            f"Bundle: {path.name} (from {metadata['source_file']}, "
            f"format version {metadata['bundle_format_version']}, "
            f"written by microGRASP {metadata['micrograsp_version']})",
            *_shared_lines(
                len(table["grains"]),
                tuple(metadata["id_volume"]["shape_zyx"]),
                tuple(metadata["spacing_um"]),
                {
                    int(phase): (entry["laue_group"], counts[int(phase)])
                    for phase, entry in metadata["phases"].items()
                },
            ),
            "Scaling down: " + ("none" if scaled_down is None else _lower(scaled_down)),
        ]
    )


def _recorded_scale_down(recorded: dict[str, Any]) -> ScaleDown:
    """The ScaleDown a Bundle's metadata recorded (JSON turned its tuples into lists)."""
    sz, sy, sx = (int(n) for n in recorded["source_shape_zyx"])
    z, y, x = (int(n) for n in recorded["shape_zyx"])
    return ScaleDown(
        factor=int(recorded["factor"]),
        source_shape_zyx=(sz, sy, sx),
        shape_zyx=(z, y, x),
        target_voxels=int(recorded["target_voxels"]),
        min_grain_voxels=int(recorded["min_grain_voxels"]),
        grains_dropped=int(recorded["grains_dropped"]),
    )


def _shared_lines(
    grain_count: int,
    shape_zyx: tuple[int, ...],
    spacing_um: tuple[float, ...],
    phases: dict[int, tuple[str, int]],
) -> list[str]:
    """The lines a raw file and its Bundle have in common (when no scaling down was needed)."""
    size_um = np.array(shape_zyx[::-1]) * np.array(spacing_um)
    return [
        f"Grains: {grain_count:,}",
        f"Size: {' x '.join(str(n) for n in shape_zyx[::-1])} voxels (x, y, z), "
        f"{' x '.join(f'{v:g}' for v in size_um)} µm",
        f"Voxel size: {' x '.join(f'{v:g}' for v in spacing_um)} µm (x, y, z)",
        *(
            f"Phase {phase} ({laue}): {count:,} Grains"
            for phase, (laue, count) in sorted(phases.items())
        ),
    ]


def _lower(scaled_down: ScaleDown) -> str:
    summary = scaled_down.summary()
    return summary[0].lower() + summary[1:]
