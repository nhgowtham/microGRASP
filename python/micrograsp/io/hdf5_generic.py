"""Reader for lab HDF5 voxel maps (nf-HEDM, DCT, ...) laid out as a mapping file says.

The mapping file format is documented in docs/hdf5-mapping.md.
"""

import tomllib
from collections.abc import Callable
from pathlib import Path
from typing import Any, cast

import h5py  # pyright: ignore[reportMissingTypeStubs]
import numpy as np
import numpy.typing as npt

from micrograsp.model import GrainMap
from micrograsp.orient import quaternions_from_bunge_euler

_REQUIRED_KEYS = (
    "grain_ids",
    "orientations",
    "orientation_convention",
    "phases",
    "spacing_um",
    "laue_groups",
)
# The Laue groups orient.ipf_colours can colour, as Hermann-Mauguin symbols.
_LAUE_GROUPS = {"-1", "2/m", "mmm", "4/m", "4/mmm", "-3", "-3m", "6/m", "6/mmm", "m-3", "m-3m"}


def _from_quaternion_p_minus_1(quats: npt.NDArray[np.float64]) -> npt.NDArray[np.float64]:
    return quats


def _from_quaternion_p_plus_1(quats: npt.NDArray[np.float64]) -> npt.NDArray[np.float64]:
    # P = +1 (MTEX, orix) writes the same rotation with the opposite vector part (ADR 0002).
    return quats * np.array([1.0, -1.0, -1.0, -1.0])


def _from_bunge_euler_deg(euler_deg: npt.NDArray[np.float64]) -> npt.NDArray[np.float64]:
    return quaternions_from_bunge_euler(np.radians(euler_deg))


# Each orientation convention a mapping file may name: per-Grain row width, and the conversion
# into (unnormalised) ADR 0002 quaternions. All are passive (sample to crystal).
_CONVENTIONS: dict[
    str, tuple[int, Callable[[npt.NDArray[np.float64]], npt.NDArray[np.float64]]]
] = {
    "quaternion_p-1": (4, _from_quaternion_p_minus_1),
    "quaternion_p+1": (4, _from_quaternion_p_plus_1),
    "bunge_euler_rad": (3, quaternions_from_bunge_euler),
    "bunge_euler_deg": (3, _from_bunge_euler_deg),
}


def read_hdf5_generic(path: Path, mapping_path: Path) -> GrainMap:
    """Read an HDF5 voxel map into a GrainMap, finding its datasets through the mapping file."""
    mapping = tomllib.loads(mapping_path.read_text())
    where = f"{mapping_path} (for {path})"
    missing = [key for key in _REQUIRED_KEYS if key not in mapping]
    if missing:
        raise ValueError(f"{where}: missing required key(s) {', '.join(missing)}")
    convention = mapping["orientation_convention"]
    if convention not in _CONVENTIONS:
        raise ValueError(
            f"{where}: unknown orientation_convention {convention!r} "
            f"(expected one of {', '.join(_CONVENTIONS)})"
        )
    width, to_quaternions = _CONVENTIONS[convention]

    with h5py.File(path, "r") as file:
        ids = np.asarray(_dataset(file, mapping, "grain_ids", where), dtype=np.int32)
        orientations = np.asarray(_dataset(file, mapping, "orientations", where), np.float64)
        grain_phases = np.asarray(_dataset(file, mapping, "phases", where), dtype=np.int32)

    if ids.ndim != 3:
        raise ValueError(f"{where}: grain_ids has shape {ids.shape}, expected (Z, Y, X)")
    if orientations.ndim != 2 or orientations.shape[1] != width:
        raise ValueError(
            f"{where}: orientations has shape {orientations.shape}, "
            f"expected (N, {width}) for {convention}"
        )
    if grain_phases.ndim != 1:
        raise ValueError(f"{where}: phases has shape {grain_phases.shape}, expected (N,)")

    grain_ids = np.unique(ids)
    if len(grain_ids) and grain_ids[0] < 0:
        raise ValueError(
            f"{where}: grain_ids holds negative grain ID {grain_ids[0]}; "
            "use 0 for matrix, void or unindexed voxels"
        )
    grain_ids = grain_ids[grain_ids > 0].astype(np.int32)
    # Per-Grain rows start at grain ID 1: row k describes grain ID k + 1.
    n_rows = min(len(orientations), len(grain_phases))
    if len(grain_ids) and grain_ids[-1] > n_rows:
        raise ValueError(
            f"{where}: grain ID {grain_ids[-1]} has no row in orientations or phases "
            f"({len(orientations)} and {len(grain_phases)} rows; row k is grain ID k + 1)"
        )
    rows = grain_ids - 1
    phases = grain_phases[rows]

    laue_groups = {int(phase): str(group) for phase, group in mapping["laue_groups"].items()}
    for phase in np.unique(phases).tolist():
        group = laue_groups.get(phase)
        if group not in _LAUE_GROUPS:
            raise ValueError(
                f"{where}: phase {phase} has Laue group {group!r} in laue_groups "
                f"(expected one of {', '.join(sorted(_LAUE_GROUPS))})"
            )

    quats = to_quaternions(orientations[rows])
    quats = quats / np.linalg.norm(quats, axis=1, keepdims=True)
    return GrainMap(
        ids=ids,
        spacing_um=_xyz(mapping["spacing_um"]),
        origin_um=_xyz(mapping.get("origin_um", [0.0, 0.0, 0.0])),
        grain_ids=grain_ids,
        phases=phases,
        quaternions=np.where(quats[:, :1] < 0, -quats, quats),
        laue_groups={phase: laue_groups[phase] for phase in np.unique(phases).tolist()},
    )


def _dataset(file: Any, mapping: dict[str, Any], key: str, where: str) -> Any:
    """Read the dataset the mapping names under key, naming both if it is missing."""
    name = mapping[key]
    dataset = file.get(name)
    if not isinstance(dataset, h5py.Dataset):
        raise ValueError(f"{where}: {key} names dataset {name!r}, which is not in the HDF5 file")
    return cast(Any, dataset)[()]


def _xyz(values: Any) -> tuple[float, float, float]:
    x, y, z = (float(v) for v in values)
    return (x, y, z)
