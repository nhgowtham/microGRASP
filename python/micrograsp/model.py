"""The GrainMap that every reader produces, and the per-Grain table measured from it."""

from dataclasses import dataclass

import numpy as np
import numpy.typing as npt


@dataclass(frozen=True)
class GrainMap:
    """Grain IDs per voxel plus one phase and orientation per Grain.

    ids: (Z, Y, X) int32, x varies fastest; 0 is matrix or void and is not a Grain.
    spacing_um, origin_um: (x, y, z); the origin is the outer corner of voxel (0, 0, 0).
    grain_ids: (N,) int32, ascending, all > 0.
    phases: (N,) int32, the phase of each Grain in grain_ids.
    quaternions: (N, 4) float64, ADR 0002 convention: passive (sample to crystal), P = -1,
        scalar first and non-negative.
    laue_groups: the crystal symmetry of each phase in phases, as a Hermann-Mauguin Laue group
        symbol such as "m-3m" or "6/mmm".
    """

    ids: npt.NDArray[np.int32]
    spacing_um: tuple[float, float, float]
    origin_um: tuple[float, float, float]
    grain_ids: npt.NDArray[np.int32]
    phases: npt.NDArray[np.int32]
    quaternions: npt.NDArray[np.float64]
    laue_groups: dict[int, str]


@dataclass(frozen=True)
class GrainTable:
    """Per-Grain geometry measured from a GrainMap, row i belonging to grain_ids[i].

    volume_um3: (N,) float64.
    equivalent_diameter_um: (N,) float64, diameter of the sphere of the same volume.
    centroid_um: (N, 3) float64, (x, y, z), mean of the Grain's voxel centres.
    neighbours: N ascending lists of the grain IDs sharing a voxel face with the Grain.
    on_surface: (N,) bool, True if the Grain touches the box faces or matrix/void (ID 0).
    """

    volume_um3: npt.NDArray[np.float64]
    equivalent_diameter_um: npt.NDArray[np.float64]
    centroid_um: npt.NDArray[np.float64]
    neighbours: list[list[int]]
    on_surface: npt.NDArray[np.bool_]


def measure_grains(grain_map: GrainMap) -> GrainTable:
    """Measure each Grain's geometry from the voxel grid."""
    ids = grain_map.ids
    flat_ids = ids.ravel()
    n_labels = int(max(flat_ids.max(), grain_map.grain_ids.max())) + 1
    rows = grain_map.grain_ids

    voxel_counts = np.bincount(flat_ids, minlength=n_labels)
    volume_um3 = voxel_counts[rows].astype(np.float64) * float(np.prod(grain_map.spacing_um))

    # Voxel-centre coordinates per axis, summed per grain ID; ids is (Z, Y, X), centroids (x, y, z).
    centroid_um = np.empty((len(rows), 3))
    for xyz_axis, zyx_axis in enumerate((2, 1, 0)):
        index = np.indices(ids.shape)[zyx_axis].ravel().astype(np.float64)
        coordinate_um: npt.NDArray[np.float64] = (
            grain_map.origin_um[xyz_axis] + (index + 0.5) * grain_map.spacing_um[xyz_axis]
        )
        sums = np.bincount(flat_ids, weights=coordinate_um, minlength=n_labels)
        centroid_um[:, xyz_axis] = sums[rows] / voxel_counts[rows]

    pairs: set[tuple[int, int]] = set()
    for axis in range(3):
        a = np.moveaxis(ids, axis, 0)[:-1].ravel()
        b = np.moveaxis(ids, axis, 0)[1:].ravel()
        differ = a != b
        pairs.update(zip(a[differ].tolist(), b[differ].tolist(), strict=True))
    touching: dict[int, set[int]] = {int(g): set() for g in rows}
    for a, b in pairs:
        touching.setdefault(a, set()).add(b)
        touching.setdefault(b, set()).add(a)

    boundary = np.zeros(ids.shape, dtype=bool)
    for axis in range(3):
        np.moveaxis(boundary, axis, 0)[[0, -1]] = True
    on_box_face = np.zeros(n_labels, dtype=bool)
    on_box_face[np.unique(ids[boundary])] = True

    return GrainTable(
        volume_um3=volume_um3,
        equivalent_diameter_um=np.cbrt(6 * volume_um3 / np.pi),
        centroid_um=centroid_um,
        neighbours=[sorted(touching[int(g)] - {0}) for g in rows],
        on_surface=on_box_face[rows] | np.array([0 in touching[int(g)] for g in rows], dtype=bool),
    )
