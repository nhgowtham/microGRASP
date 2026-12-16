"""Reader for DREAM3D 6.x (SIMPL, file version 7.0) files."""

from pathlib import Path
from typing import Any

import h5py  # pyright: ignore[reportMissingTypeStubs]
import numpy as np

from micrograsp.model import GrainMap
from micrograsp.orient import quaternions_from_bunge_euler

# DREAM3D's AttributeMatrixType values.
_CELL = 3
_CELL_FEATURE = 7


def read_dream3d(path: Path) -> GrainMap:
    """Read the image-geometry data container of a DREAM3D 6.x file into a GrainMap."""
    with h5py.File(path, "r") as file:
        container = _image_container(file, path)
        geometry: Any = container["_SIMPL_GEOMETRY"]
        cell = _attribute_matrix(container, _CELL, path)
        feature = _attribute_matrix(container, _CELL_FEATURE, path)
        # Cell arrays are stored (Z, Y, X, components); geometry vectors are (x, y, z).
        ids = np.asarray(_array(cell, "FeatureIds", path)[..., 0], dtype=np.int32)
        feature_euler_rad = np.asarray(_array(feature, "EulerAngles", path), dtype=np.float64)
        feature_phases = np.asarray(_array(feature, "Phases", path)[:, 0], dtype=np.int32)
        spacing_um = _xyz(geometry["SPACING"][()])
        origin_um = _xyz(geometry["ORIGIN"][()])

    grain_ids = np.unique(ids)
    grain_ids = grain_ids[grain_ids > 0].astype(np.int32)
    return GrainMap(
        ids=ids,
        spacing_um=spacing_um,
        origin_um=origin_um,
        grain_ids=grain_ids,
        phases=feature_phases[grain_ids],
        quaternions=quaternions_from_bunge_euler(feature_euler_rad[grain_ids]),
    )


def _image_container(file: Any, path: Path) -> Any:
    """Return the one data container whose geometry is an image (voxel) geometry."""
    containers: Any = file.get("DataContainers", {})
    for container in containers.values():
        geometry = container.get("_SIMPL_GEOMETRY")
        if geometry is not None and _attr_text(geometry, "GeometryTypeName") == "ImageGeometry":
            return container
    raise ValueError(f"{path}: no DataContainers/<name>/_SIMPL_GEOMETRY of type ImageGeometry")


def _attribute_matrix(container: Any, matrix_type: int, path: Path) -> Any:
    """Return the attribute matrix of this DREAM3D AttributeMatrixType in the container."""
    for group in container.values():
        found = group.attrs.get("AttributeMatrixType")
        if found is not None and int(np.asarray(found).ravel()[0]) == matrix_type:
            return group
    raise ValueError(f"{path}: no attribute matrix of type {matrix_type} in {container.name}")


def _array(matrix: Any, name: str, path: Path) -> Any:
    """Read a data array from an attribute matrix, naming it if it is missing."""
    if name not in matrix:
        raise ValueError(f"{path}: missing {matrix.name}/{name}")
    return matrix[name][()]


def _attr_text(group: Any, name: str) -> str:
    value = group.attrs.get(name, b"")
    return value.decode() if isinstance(value, bytes) else str(value)


def _xyz(values: Any) -> tuple[float, float, float]:
    x, y, z = (float(v) for v in values)
    return (x, y, z)
