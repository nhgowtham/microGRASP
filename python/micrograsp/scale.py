"""Scaling down: Microstructures above the target size are shrunk to fit it."""

from dataclasses import dataclass

import numpy as np
import numpy.typing as npt

from micrograsp.model import GrainMap

# About 200³ voxels keeps meshing, the Bundle and the viewer fast enough for live demos.
TARGET_VOXELS = 200**3
# Grains with fewer voxels than this after scaling down are dropped (their voxels become 0).
MIN_GRAIN_VOXELS = 8


@dataclass(frozen=True)
class ScaleDown:
    """What scaling down did to one Microstructure, for the on-screen report and the metadata."""

    factor: int
    source_shape_zyx: tuple[int, int, int]
    shape_zyx: tuple[int, int, int]
    target_voxels: int
    min_grain_voxels: int
    grains_dropped: int

    def summary(self) -> str:
        """One line saying what was done, for the screen."""
        before = " x ".join(str(n) for n in reversed(self.source_shape_zyx))
        after = " x ".join(str(n) for n in reversed(self.shape_zyx))
        return (
            f"Scaled down by {self.factor}: {before} -> {after} voxels (x, y, z), "
            f"target {self.target_voxels:,}; "
            f"dropped {self.grains_dropped} Grains below {self.min_grain_voxels} voxels"
        )


def scale_down(grain_map: GrainMap) -> tuple[GrainMap, ScaleDown | None]:
    """Scale the GrainMap down to at most TARGET_VOXELS; return it and what was done, if anything.

    Every axis is sampled with the same integer step (the smallest that fits), keeping the
    first voxel of each step, so grain IDs are never blended. The spacing grows by the step;
    the origin, the outer corner of voxel (0, 0, 0), stays put. Grains left with fewer than
    MIN_GRAIN_VOXELS voxels are dropped and their voxels become 0 (matrix or void).
    """
    factor = 1
    while _voxel_count(grain_map.ids.shape, factor) > TARGET_VOXELS:
        factor += 1
    if factor == 1:
        return grain_map, None
    ids = np.ascontiguousarray(grain_map.ids[::factor, ::factor, ::factor])
    voxel_counts = np.bincount(ids.ravel())
    too_small = np.flatnonzero((voxel_counts > 0) & (voxel_counts < MIN_GRAIN_VOXELS))
    ids[np.isin(ids, too_small[too_small > 0])] = 0
    x, y, z = (s * factor for s in grain_map.spacing_um)
    scaled = _keep_grains_in(grain_map, ids, (x, y, z))
    report = ScaleDown(
        factor=factor,
        source_shape_zyx=_zyx(grain_map.ids.shape),
        shape_zyx=_zyx(ids.shape),
        target_voxels=TARGET_VOXELS,
        min_grain_voxels=MIN_GRAIN_VOXELS,
        grains_dropped=len(grain_map.grain_ids) - len(scaled.grain_ids),
    )
    return scaled, report


def _zyx(shape: tuple[int, ...]) -> tuple[int, int, int]:
    z, y, x = shape
    return (z, y, x)


def _voxel_count(shape_zyx: tuple[int, ...], factor: int) -> int:
    return int(np.prod([-(-n // factor) for n in shape_zyx]))


def _keep_grains_in(
    grain_map: GrainMap, ids: npt.NDArray[np.int32], spacing_um: tuple[float, float, float]
) -> GrainMap:
    """Rebuild the per-Grain rows for the Grains still present in ids."""
    keep = np.isin(grain_map.grain_ids, ids)
    phases = grain_map.phases[keep]
    return GrainMap(
        ids=ids,
        spacing_um=spacing_um,
        origin_um=grain_map.origin_um,
        grain_ids=grain_map.grain_ids[keep],
        phases=phases,
        quaternions=grain_map.quaternions[keep],
        laue_groups={
            phase: group for phase, group in grain_map.laue_groups.items() if phase in phases
        },
    )
