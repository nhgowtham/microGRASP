"""The `micrograsp` command line interface."""

import argparse
from importlib.metadata import version
from pathlib import Path

from micrograsp.convert import convert


def main() -> None:
    """Run the `micrograsp` command with the process arguments."""
    parser = argparse.ArgumentParser(prog="micrograsp")
    parser.add_argument(
        "--version", action="version", version=f"micrograsp {version('micrograsp')}"
    )
    commands = parser.add_subparsers(dest="command")
    convert_parser = commands.add_parser(
        "convert", help="convert a raw Microstructure file into a Bundle (<name>.bundle beside it)"
    )
    convert_parser.add_argument(
        "source",
        type=Path,
        help="a DREAM3D 6.x .dream3d file, a Neper .tesr raster or .tess tessellation, "
        "a DAMASK .vti geometry (with material.yaml beside it), "
        "a DAMASK DADF5 .hdf5 result, or a lab HDF5 file with --mapping",
    )
    convert_parser.add_argument(
        "--mapping",
        type=Path,
        help="a mapping file naming the lab HDF5 file's datasets (docs/hdf5-mapping.md)",
    )
    args = parser.parse_args()

    if args.command == "convert":
        source: Path = args.source
        bundle_dir = source.with_suffix(".bundle")
        try:
            scaled_down = convert(source, bundle_dir, mapping=args.mapping)
        except (OSError, ValueError) as error:
            parser.exit(1, f"micrograsp convert: {error}\n")
        if scaled_down is not None:
            print(scaled_down.summary())
        print(f"Wrote {bundle_dir}")
