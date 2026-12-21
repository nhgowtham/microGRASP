# VTK ships type stubs whose array and pipeline methods are only partly typed.
# pyright: reportUnknownMemberType=false, reportUnknownVariableType=false, reportUnknownArgumentType=false
"""Mesher: the Grain boundary surfaces of a GrainMap, smoothed and decimated to a triangle budget.

Surfaces come from VTK's label-aware surface nets (vtkSurfaceNets3D; Schroeder, Tsalikis,
Halle, Frisken 2024, "A High-Performance SurfaceNets Discrete Isocontouring Algorithm",
arXiv:2401.14906), so every triangle separates a known pair of Grains. They are smoothed with
VTK's windowed-sinc filter (Taubin, Zhang, Golub 1996, doi:10.1007/BFb0015544) and decimated
with meshoptimizer's quadric-error simplifier, one boundary patch (label pair) at a time with
the patch borders locked, so neighbouring Grains keep sharing exactly the same boundary.

With a VTK that has no surface nets (before 9.3), per-Grain marching cubes is the fallback
(vtkDiscreteMarchingCubes; Lorensen, Cline 1987, doi:10.1145/37402.37422): each Grain is
contoured on its own into a closed surface, and the Grain on the other side of each triangle is
read from the grain-ID volume. Marching cubes contours two touching Grains differently where
more than two meet, so each Grain keeps its own surface rather than sharing one.
"""

from dataclasses import dataclass
from typing import Any

import meshoptimizer  # pyright: ignore[reportMissingTypeStubs]
import numpy as np
import numpy.typing as npt
from vtkmodules import vtkFiltersCore
from vtkmodules.util.numpy_support import (  # pyright: ignore[reportMissingTypeStubs]
    numpy_to_vtk,
    vtk_to_numpy,
)
from vtkmodules.vtkCommonCore import vtkLogger
from vtkmodules.vtkCommonDataModel import vtkImageData
from vtkmodules.vtkFiltersCore import vtkWindowedSincPolyDataFilter
from vtkmodules.vtkFiltersGeneral import vtkDiscreteMarchingCubes

from micrograsp.model import GrainMap

# Drawn triangles per Bundle, so a laptop keeps 60 fps (plan.md, "Mesh and colour").
DEFAULT_TRIANGLE_BUDGET = 1_500_000
# Drawn triangles of the light mesh a Bundle carries for phones and tablets (spec #41).
LIGHT_TRIANGLE_BUDGET = 300_000
_SMOOTHING_ITERATIONS = 20
_SMOOTHING_PASS_BAND = 0.1


@dataclass(frozen=True)
class GrainSurfaces:
    """The boundary surfaces of all Grains as one shared triangle mesh.

    positions_um: (V, 3) float32, (x, y, z) in the GrainMap's sample frame.
    triangles: (T, 3) uint32 vertex indices, wound so the normal points out of labels[:, 0].
    labels: (T, 2) int32, the pair of grain IDs each triangle separates; 0 is matrix, void or
        the outside of the box.
    shared: True when each triangle belongs to the Grains on both its sides (surface nets);
        False when each Grain has a closed surface of its own and a triangle belongs to
        labels[:, 0] only (the marching-cubes fallback).
    """

    positions_um: npt.NDArray[np.float32]
    triangles: npt.NDArray[np.uint32]
    labels: npt.NDArray[np.int32]
    shared: bool = True

    def drawn_triangle_count(self) -> int:
        """Count triangles as the viewer draws them: once per Grain they belong to."""
        if not self.shared:
            return len(self.labels)
        return int(np.count_nonzero(self.labels))


def mesh_grains(
    grain_map: GrainMap, triangle_budget: int = DEFAULT_TRIANGLE_BUDGET
) -> GrainSurfaces:
    """Extract, smooth and decimate the boundary surfaces of every Grain: with surface nets, or
    with per-Grain marching cubes where VTK has no surface nets."""
    vtkLogger.SetStderrVerbosity(vtkLogger.VERBOSITY_OFF)
    # One layer of ID 0 around the box closes the Grains that touch its faces.
    ids_zyx = np.pad(grain_map.ids, 1)
    nz, ny, nx = ids_zyx.shape
    image = vtkImageData()
    image.SetDimensions(nx, ny, nz)
    image.SetSpacing(*grain_map.spacing_um)
    # Surface nets put one image point per voxel, so point (0, 0, 0) is the centre of the
    # padding voxel just outside voxel (0, 0, 0), whose corner is the GrainMap origin.
    image.SetOrigin(
        *(o - 0.5 * s for o, s in zip(grain_map.origin_um, grain_map.spacing_um, strict=True))
    )
    image.GetPointData().SetScalars(numpy_to_vtk(ids_zyx.ravel(order="C"), deep=True))

    surface_nets = getattr(vtkFiltersCore, "vtkSurfaceNets3D", None)
    marching_cubes_labels: npt.NDArray[np.int32] | None = None
    if surface_nets is None:
        contour = vtkDiscreteMarchingCubes()
        contour.SetInputData(image)
        for index, grain_id in enumerate(grain_map.grain_ids.tolist()):
            contour.SetValue(index, grain_id)
        contour.ComputeScalarsOn()
        contour.ComputeNormalsOff()
        contour.ComputeGradientsOff()
        contour.Update()
        marching_cubes_labels = _marching_cubes_labels(contour.GetOutput(), ids_zyx, image)
    else:
        contour = surface_nets()
        contour.SetInputData(image)
        contour.SetBackgroundLabel(0)
        contour.SetNumberOfLabels(len(grain_map.grain_ids))
        for index, grain_id in enumerate(grain_map.grain_ids.tolist()):
            contour.SetLabel(index, grain_id)
        contour.SetOutputMeshTypeToTriangles()
        contour.SmoothingOff()

    smoother = vtkWindowedSincPolyDataFilter()
    smoother.SetInputConnection(contour.GetOutputPort())
    smoother.SetNumberOfIterations(_SMOOTHING_ITERATIONS)
    smoother.SetPassBand(_SMOOTHING_PASS_BAND)
    smoother.NormalizeCoordinatesOn()
    # Triple lines between Grains are non-manifold edges; smoothing them along themselves
    # keeps them from staying voxel-stepped while every Grain still shares the same vertices.
    smoother.NonManifoldSmoothingOn()
    smoother.Update()
    poly = smoother.GetOutput()

    triangles = _to_numpy(poly.GetPolys().GetConnectivityArray(), np.uint32).reshape(-1, 3)
    if marching_cubes_labels is None:
        labels = _to_numpy(poly.GetCellData().GetArray("BoundaryLabels"), np.int32)
    else:
        labels = marching_cubes_labels
    surfaces = GrainSurfaces(
        positions_um=_to_numpy(poly.GetPoints().GetData(), np.float32),
        triangles=triangles,
        labels=labels,
        shared=marching_cubes_labels is None,
    )
    decimated = decimate(surfaces, triangle_budget)
    if decimated.drawn_triangle_count() > triangle_budget:
        raise ValueError(
            f"decimation left {decimated.drawn_triangle_count()} triangles, above the budget "
            f"of {triangle_budget}: the Grain boundaries are too fragmented for this budget"
        )
    return decimated


def _marching_cubes_labels(
    poly: Any, ids_zyx: npt.NDArray[Any], image: Any
) -> npt.NDArray[np.int32]:
    """The pair of grain IDs each marching-cubes triangle separates: (T, 2) int32, the Grain it
    was contoured for (its normal points out of it), then the one across it.

    ids_zyx: (Z, Y, X) the padded grain-ID volume the image holds.
    """
    own = _to_numpy(poly.GetCellData().GetScalars(), np.int32)
    triangles = _to_numpy(poly.GetPolys().GetConnectivityArray(), np.int64).reshape(-1, 3)
    # Each vertex sits half-way along the edge between the centres of two voxels, one of the
    # triangle's own Grain and one across the boundary: find the second.
    voxel = (vtk_to_numpy(poly.GetPoints().GetData()) - np.array(image.GetOrigin())) / np.array(
        image.GetSpacing()
    )
    along = np.argmax(np.abs(voxel - np.round(voxel)), axis=1)
    low = np.round(voxel).astype(np.int64)
    rows = np.arange(len(voxel))
    low[rows, along] = np.floor(voxel[rows, along]).astype(np.int64)
    high = low.copy()
    high[rows, along] += 1
    low_ids = ids_zyx[low[:, 2], low[:, 1], low[:, 0]][triangles]
    high_ids = ids_zyx[high[:, 2], high[:, 1], high[:, 0]][triangles]
    across = np.where(low_ids == own[:, None], high_ids, low_ids)
    # At a triple line the vertices disagree: take the Grain two of them see, else the first's.
    a, b, c = across.T
    other = np.where((a == b) | (a == c), a, np.where(b == c, b, a))
    return np.stack([own, other], axis=1).astype(np.int32)


def decimate(surfaces: GrainSurfaces, triangle_budget: int) -> GrainSurfaces:
    """Decimate surfaces toward triangle_budget drawn triangles, each boundary patch on its own
    with its borders locked; surfaces already within the budget are returned as they are.

    Locked borders keep neighbouring Grains sharing the same boundary, but stop a patch from
    shrinking below its border, so very fragmented boundaries may stay above the budget.
    """
    if surfaces.drawn_triangle_count() <= triangle_budget:
        return surfaces
    keep_ratio = triangle_budget / surfaces.drawn_triangle_count()
    pair_keys = surfaces.labels[:, 0].astype(np.int64) << 32 | surfaces.labels[:, 1]
    order = np.argsort(pair_keys, kind="stable")
    starts = np.flatnonzero(np.diff(pair_keys[order], prepend=-1))
    kept_triangles: list[npt.NDArray[np.uint32]] = []
    kept_labels: list[npt.NDArray[np.int32]] = []
    for patch in np.split(order, starts[1:]):
        global_vertices, local_triangles = np.unique(surfaces.triangles[patch], return_inverse=True)
        local_indices = np.ascontiguousarray(local_triangles.ravel(), dtype=np.uint32)
        patch_positions = np.ascontiguousarray(surfaces.positions_um[global_vertices])
        target_index_count = 3 * max(1, int(len(patch) * keep_ratio))
        destination = np.empty(len(local_indices), np.uint32)
        index_count = meshoptimizer.simplify(
            destination,
            local_indices,
            patch_positions,
            target_index_count=target_index_count,
            target_error=1.0,
            options=meshoptimizer.SIMPLIFY_LOCK_BORDER,
        )
        simplified = global_vertices[destination[:index_count]].reshape(-1, 3)
        kept_triangles.append(simplified.astype(np.uint32))
        kept_labels.append(np.repeat(surfaces.labels[patch[:1]], len(simplified), axis=0))
    return GrainSurfaces(
        positions_um=surfaces.positions_um,
        triangles=np.concatenate(kept_triangles),
        labels=np.concatenate(kept_labels),
        shared=surfaces.shared,
    )


def _to_numpy(vtk_array: Any, dtype: type[np.generic]) -> npt.NDArray[Any]:
    """Copy a VTK data array into a contiguous NumPy array of the given dtype."""
    return np.ascontiguousarray(vtk_to_numpy(vtk_array), dtype=dtype)
