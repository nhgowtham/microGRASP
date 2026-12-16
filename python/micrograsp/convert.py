"""Convert: the one entry point that turns a raw Microstructure file into a Bundle."""

from pathlib import Path

from micrograsp.bundle import write_bundle
from micrograsp.io.dream3d import read_dream3d


def convert(source: Path, bundle_dir: Path) -> None:
    """Read a raw Microstructure file and write its Bundle into bundle_dir."""
    if source.suffix.lower() != ".dream3d":
        raise ValueError(f"{source}: unsupported file type {source.suffix!r} (expected .dream3d)")
    write_bundle(read_dream3d(source), bundle_dir, source_name=source.name)
