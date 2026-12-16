# VTK's and scipy.ndimage's type stubs are only partly typed.
# pyright: reportUnknownMemberType=false, reportUnknownVariableType=false, reportUnknownArgumentType=false
"""Reader for DAMASK grid geometry (.vti with material.yaml) and DADF5 result files.

DAMASK maps each cell to a material entry, and several Grains may share one entry (same phase
and orientation). A Grain is therefore a face-connected region of one material entry, not the
entry itself. Labelling is not periodic: a Grain that wraps around the periodic box becomes two.
DAMASK lengths are in metres. Its quaternions already follow ADR 0002.
"""

from pathlib import Path
from typing import Any

import h5py  # pyright: ignore[reportMissingTypeStubs]
import numpy as np
import numpy.typing as npt
import yaml
from scipy import ndimage  # pyright: ignore[reportMissingTypeStubs]
from vtkmodules.util.numpy_support import vtk_to_numpy  # pyright: ignore[reportMissingTypeStubs]
from vtkmodules.vtkIOXML import vtkXMLImageDataReader

from micrograsp.model import GrainMap

_UM_PER_M = 1e6
# DAMASK's lattice families (first letter of e.g. "cF", "hP") as Laue group symbols.
_LAUE_GROUPS = {"a": "-1", "m": "2/m", "o": "mmm", "t": "4/mmm", "h": "6/mmm", "c": "m-3m"}


def read_damask_geometry(path: Path) -> GrainMap:
    """Read a DAMASK grid geometry (.vti) and the material.yaml beside it into a GrainMap."""
    material_path = path.with_name("material.yaml")
    if not material_path.is_file():
        raise ValueError(f"{path}: no material.yaml beside it, so its orientations are unknown")
    reader: Any = vtkXMLImageDataReader()
    reader.SetFileName(str(path))
    return _grain_map(reader, material_path.read_text(), path)


def read_damask_result(path: Path) -> GrainMap:
    """Read the geometry and initial orientations of a DAMASK grid-solver DADF5 file.

    Only the copies of the geometry and material.yaml that DAMASK stores under /setup are read;
    no result dataset is touched.
    """
    file: Any
    with h5py.File(path, "r") as file:
        if "DADF5_version_major" not in file.attrs:
            raise ValueError(
                f"{path}: not a DAMASK result (DADF5) file; a lab HDF5 file needs a mapping file"
            )
        setup: Any = file.get("setup", {})
        geometry_names = [str(name) for name in setup if str(name).endswith(".vti")]
        if len(geometry_names) != 1 or "material.yaml" not in setup:
            raise ValueError(
                f"{path}: expected one /setup/<name>.vti and /setup/material.yaml "
                "(a DADF5 file written by DAMASK_grid)"
            )
        geometry_text = _text(setup[geometry_names[0]][()])
        material_text = _text(setup["material.yaml"][()])
    reader: Any = vtkXMLImageDataReader()
    reader.ReadFromInputStringOn()
    reader.SetInputString(geometry_text)
    return _grain_map(reader, material_text, path)


def _grain_map(reader: Any, material_text: str, path: Path) -> GrainMap:
    """Build the GrainMap from a set-up vtkXMLImageDataReader and the material.yaml text."""
    reader.Update()
    image: Any = reader.GetOutput()
    materials: Any = image.GetCellData().GetArray("material")
    if materials is None:
        raise ValueError(f"{path}: the geometry has no 'material' cell array")
    nx, ny, nz = (int(n) - 1 for n in image.GetDimensions())
    # VTK cell data has x varying fastest, so it reshapes straight to (Z, Y, X).
    material_ids = np.asarray(vtk_to_numpy(materials), dtype=np.int64).reshape(nz, ny, nx)
    spacing_um = _xyz_um(image.GetSpacing())
    origin_um = _xyz_um(image.GetOrigin())

    phase_names, quats, laue_by_name = _material_entries(material_text, path)
    if material_ids.min() < 0 or material_ids.max() >= len(phase_names):
        raise ValueError(
            f"{path}: material IDs run from {material_ids.min()} to {material_ids.max()}, "
            f"but material.yaml has {len(phase_names)} entries"
        )
    ids, grain_materials = _split_into_grains(material_ids)
    # Phases are numbered from 1 in alphabetical order of their names.
    phase_numbers = {name: i + 1 for i, name in enumerate(sorted(laue_by_name))}
    grain_phase_names = [phase_names[m] for m in grain_materials.tolist()]
    return GrainMap(
        ids=ids,
        spacing_um=spacing_um,
        origin_um=origin_um,
        grain_ids=np.arange(1, len(grain_materials) + 1, dtype=np.int32),
        phases=np.array([phase_numbers[name] for name in grain_phase_names], dtype=np.int32),
        quaternions=quats[grain_materials],
        laue_groups={phase_numbers[name]: laue_by_name[name] for name in set(grain_phase_names)},
    )


def _material_entries(
    material_text: str, path: Path
) -> tuple[list[str], npt.NDArray[np.float64], dict[str, str]]:
    """Return each material entry's phase name and quaternion, and each phase's Laue group.

    The quaternions are (M, 4) float64, normalised and with a non-negative scalar part.
    """
    config: Any = yaml.safe_load(material_text)
    laue_by_name: dict[str, str] = {}
    phase_config: dict[Any, Any] = config["phase"]
    for name, phase in phase_config.items():
        lattice = str(phase.get("lattice", ""))
        if lattice[:1] not in _LAUE_GROUPS:
            raise ValueError(f"{path}: phase {name!r} has unknown lattice {lattice!r}")
        laue_by_name[str(name)] = _LAUE_GROUPS[lattice[:1]]
    phase_names: list[str] = []
    quat_rows: list[list[float]] = []
    entries: list[Any] = config["material"]
    for index, entry in enumerate(entries):
        constituents: list[Any] = entry["constituents"]
        if len(constituents) != 1:
            raise ValueError(
                f"{path}: material entry {index} has {len(constituents)} constituents; "
                "only one orientation per cell is supported"
            )
        phase_names.append(str(constituents[0]["phase"]))
        quat_rows.append([float(q) for q in constituents[0]["O"]])
    quats = np.array(quat_rows, dtype=np.float64).reshape(-1, 4)
    quats /= np.linalg.norm(quats, axis=1, keepdims=True)
    return phase_names, np.where(quats[:, :1] < 0, -quats, quats), laue_by_name


def _split_into_grains(
    material_ids: npt.NDArray[np.int64],
) -> tuple[npt.NDArray[np.int32], npt.NDArray[np.int64]]:
    """Label face-connected regions of one material entry as Grains.

    material_ids: (Z, Y, X) int64, all >= 0. Returns ids (Z, Y, X) int32 with Grains numbered
    from 1 in the order of their first voxel (x fastest), and (N,) int64 the material entry of
    each Grain.
    """
    labels = np.zeros(material_ids.shape, dtype=np.int64)
    n_labels = 0
    # find_objects needs labels > 0, so material m is looked up as m + 1. Each material is
    # labelled only inside its bounding box, so the work stays near the grid size.
    boxes: list[Any] = ndimage.find_objects(material_ids + 1)
    for material, box in enumerate(boxes):
        if box is None:
            continue
        in_box = material_ids[box] == material
        labelled: Any = ndimage.label(in_box)
        pieces: npt.NDArray[np.int64] = labelled[0]
        labels[box][in_box] = pieces[in_box] + n_labels
        n_labels += int(labelled[1])
    _, first_voxel = np.unique(labels.ravel(), return_index=True)
    order = np.argsort(first_voxel)  # label - 1, in order of first voxel
    renumber = np.empty(n_labels + 1, dtype=np.int32)
    renumber[order + 1] = np.arange(1, n_labels + 1, dtype=np.int32)
    return renumber[labels], material_ids.ravel()[first_voxel[order]]


def _text(value: Any) -> str:
    """Decode a DADF5 /setup dataset, a one-element array of bytes, to text."""
    raw = np.asarray(value).ravel()[0]
    return raw.decode() if isinstance(raw, bytes) else str(raw)


def _xyz_um(values_m: Any) -> tuple[float, float, float]:
    x, y, z = (float(v) * _UM_PER_M for v in values_m)
    return (x, y, z)
