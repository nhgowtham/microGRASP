"""Convert: the one entry point that turns a raw Microstructure file into a Bundle."""

from collections.abc import Callable
from pathlib import Path

from micrograsp.bundle import write_bundle
from micrograsp.io.dream3d import read_dream3d
from micrograsp.io.neper import read_tesr, read_tess
from micrograsp.model import GrainMap
from micrograsp.scale import ScaleDown, scale_down

_READERS: dict[str, Callable[[Path], GrainMap]] = {
    ".dream3d": read_dream3d,
    ".tesr": read_tesr,
    ".tess": read_tess,
}


def convert(source: Path, bundle_dir: Path) -> ScaleDown | None:
    """Read a raw Microstructure file, write its Bundle into bundle_dir; return any scaling down."""
    reader = _READERS.get(source.suffix.lower())
    if reader is None:
        raise ValueError(
            f"{source}: unsupported file type {source.suffix!r} (expected {', '.join(_READERS)})"
        )
    grain_map, scaled_down = scale_down(reader(source))
    write_bundle(grain_map, bundle_dir, source_name=source.name, scaled_down=scaled_down)
    return scaled_down
