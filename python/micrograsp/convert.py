"""Convert: the one entry point that turns a raw Microstructure file into a Bundle."""

from pathlib import Path

from micrograsp.bundle import write_bundle
from micrograsp.io.damask import read_damask_geometry, read_damask_result
from micrograsp.io.dream3d import read_dream3d
from micrograsp.scale import ScaleDown, scale_down


def convert(source: Path, bundle_dir: Path) -> ScaleDown | None:
    """Read a raw Microstructure file, write its Bundle into bundle_dir; return any scaling down."""
    readers = {
        ".dream3d": read_dream3d,
        ".vti": read_damask_geometry,
        ".hdf5": read_damask_result,
    }
    reader = readers.get(source.suffix.lower())
    if reader is None:
        raise ValueError(
            f"{source}: unsupported file type {source.suffix!r} (expected {', '.join(readers)})"
        )
    grain_map, scaled_down = scale_down(reader(source))
    write_bundle(grain_map, bundle_dir, source_name=source.name, scaled_down=scaled_down)
    return scaled_down
