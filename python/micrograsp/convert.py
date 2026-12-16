"""Convert: the one entry point that turns a raw Microstructure file into a Bundle."""

from pathlib import Path

from micrograsp.bundle import write_bundle
from micrograsp.io.dream3d import read_dream3d
from micrograsp.scale import ScaleDown, scale_down


def convert(source: Path, bundle_dir: Path) -> ScaleDown | None:
    """Read a raw Microstructure file, write its Bundle into bundle_dir; return any scaling down."""
    if source.suffix.lower() != ".dream3d":
        raise ValueError(f"{source}: unsupported file type {source.suffix!r} (expected .dream3d)")
    grain_map, scaled_down = scale_down(read_dream3d(source))
    write_bundle(grain_map, bundle_dir, source_name=source.name, scaled_down=scaled_down)
    return scaled_down
