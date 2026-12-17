"""Convert: the one entry point that turns a raw Microstructure file into a Bundle."""

from collections.abc import Mapping
from pathlib import Path

from micrograsp.bundle import write_bundle
from micrograsp.io.damask import read_damask_geometry, read_damask_result
from micrograsp.io.dream3d import read_dream3d
from micrograsp.io.hdf5_generic import read_hdf5_generic
from micrograsp.io.neper import read_tesr, read_tess
from micrograsp.model import GrainMap
from micrograsp.scale import ScaleDown, scale_down


def convert(
    source: Path,
    bundle_dir: Path,
    mapping_path: Path | None = None,
    generated_by: Mapping[str, object] | None = None,
) -> ScaleDown | None:
    """Read a raw Microstructure file, write its Bundle into bundle_dir; return any scaling down.

    mapping_path: a mapping file (docs/hdf5-mapping.md) naming the datasets of a lab HDF5 file;
    giving one reads source with the generic HDF5 reader, whatever its suffix.
    generated_by: how a generated (synthetic) Microstructure was made, such as the tool, its
    version and the commands run; recorded as-is in the Bundle metadata.
    """
    grain_map, scaled_down = scale_down(read_microstructure(source, mapping_path))
    write_bundle(
        grain_map,
        bundle_dir,
        source_name=source.name,
        scaled_down=scaled_down,
        generated_by=generated_by,
    )
    return scaled_down


def read_microstructure(source: Path, mapping_path: Path | None = None) -> GrainMap:
    """Read a raw Microstructure file with the reader its suffix (or a mapping file) calls for."""
    readers = {
        ".dream3d": read_dream3d,
        ".tesr": read_tesr,
        ".tess": read_tess,
        ".vti": read_damask_geometry,
        ".hdf5": read_damask_result,
    }
    reader = readers.get(source.suffix.lower())
    if mapping_path is not None:
        return read_hdf5_generic(source, mapping_path)
    if reader is not None:
        return reader(source)
    raise ValueError(
        f"{source}: unsupported file type {source.suffix!r} "
        f"(expected {', '.join(readers)}, or an HDF5 file with a mapping file)"
    )
