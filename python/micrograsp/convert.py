"""Convert: the one entry point that turns a raw Microstructure file into a Bundle."""

from collections.abc import Callable
from pathlib import Path

from micrograsp.bundle import write_bundle
from micrograsp.io.dream3d import read_dream3d
from micrograsp.io.hdf5_generic import read_hdf5_generic
from micrograsp.io.neper import read_tesr, read_tess
from micrograsp.model import GrainMap
from micrograsp.scale import ScaleDown, scale_down

_READERS: dict[str, Callable[[Path], GrainMap]] = {
    ".dream3d": read_dream3d,
    ".tesr": read_tesr,
    ".tess": read_tess,
}


def convert(source: Path, bundle_dir: Path, mapping: Path | None = None) -> ScaleDown | None:
    """Read a raw Microstructure file, write its Bundle into bundle_dir; return any scaling down.

    mapping: a mapping file (docs/hdf5-mapping.md) naming the datasets of a lab HDF5 file;
    giving one reads source with the generic HDF5 reader, whatever its suffix.
    """
    reader = _READERS.get(source.suffix.lower())
    if mapping is not None:
        grain_map = read_hdf5_generic(source, mapping)
    elif reader is not None:
        grain_map = reader(source)
    else:
        raise ValueError(
            f"{source}: unsupported file type {source.suffix!r} "
            f"(expected {', '.join(_READERS)}, or an HDF5 file with a mapping file)"
        )
    grain_map, scaled_down = scale_down(grain_map)
    write_bundle(grain_map, bundle_dir, source_name=source.name, scaled_down=scaled_down)
    return scaled_down
