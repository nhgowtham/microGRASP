"""The `micrograsp` command line interface."""

import argparse
import sys
from importlib.metadata import version
from pathlib import Path

from micrograsp.convert import convert
from micrograsp.desktop import BUNDLED_WEB_APP, WindowUnavailable, open_window, run_desktop
from micrograsp.gallery import GALLERY_FILE, write_gallery
from micrograsp.info import describe
from micrograsp.reconstruction import DEFAULT_THRESHOLD_DEG
from micrograsp.server import DEFAULT_PORT, default_cache_dir, make_server


def main() -> None:
    """Run the `micrograsp` command with the process arguments."""
    parser = argparse.ArgumentParser(prog="micrograsp")
    parser.add_argument(
        "--version", action="version", version=f"micrograsp {version('micrograsp')}"
    )
    commands = parser.add_subparsers(dest="command")
    convert_parser = commands.add_parser(
        "convert",
        help="convert raw Microstructure files into Bundles (<name>.bundle beside each)",
    )
    convert_parser.add_argument(
        "sources",
        type=Path,
        nargs="+",
        metavar="source",
        help="a DREAM3D 6.x .dream3d file, a Neper .tesr raster or .tess tessellation, "
        "a DAMASK .vti geometry (with material.yaml beside it), "
        "a DAMASK DADF5 .hdf5 result, a lab HDF5 file with --mapping, "
        "or an EBSD slice stack with --spacing (needs DREAM.3D 6.5): a folder of serial-section "
        ".ctf or .ang slices, or a Bruker h5ebsd file holding one scan per slice",
    )
    convert_parser.add_argument(
        "--mapping",
        type=Path,
        help="a mapping file naming the lab HDF5 file's datasets (docs/hdf5-mapping.md)",
    )
    convert_parser.add_argument(
        "--spacing",
        type=float,
        metavar="µm",
        help="the distance between the slices of an EBSD slice stack, in µm",
    )
    convert_parser.add_argument(
        "--threshold",
        type=float,
        default=DEFAULT_THRESHOLD_DEG,
        metavar="deg",
        help="the misorientation (degrees) that separates Grains in an EBSD slice stack "
        f"(default {DEFAULT_THRESHOLD_DEG:g})",
    )
    info_parser = commands.add_parser(
        "info", help="summarise a raw Microstructure file or a Bundle (grains, size, phases)"
    )
    info_parser.add_argument("path", type=Path, help="a raw file, a Bundle folder or a .zip Bundle")
    info_parser.add_argument(
        "--mapping", type=Path, help="the mapping file of a lab HDF5 file (docs/hdf5-mapping.md)"
    )
    gallery_parser = commands.add_parser(
        "gallery", help=f"build a Gallery ({GALLERY_FILE}) from a folder of Bundles, in name order"
    )
    gallery_parser.add_argument(
        "folder", type=Path, help="a folder of Bundle folders or .zip files"
    )
    commands.add_parser(
        "serve",
        help=f"run the local helper on 127.0.0.1:{DEFAULT_PORT}, so the web app accepts raw files",
    )
    desktop_parser = commands.add_parser(
        "desktop",
        help="open the desktop app: the web app in a window, converting dropped raw files",
    )
    desktop_parser.add_argument(
        "--web-app",
        type=Path,
        default=BUNDLED_WEB_APP,
        help="the built web app to show (default: the one installed with the app; "
        "from a checkout, web/dist after `pnpm build`)",
    )
    args = parser.parse_args()

    if args.command == "convert":
        failed = False
        for source in args.sources:
            bundle_dir = source.with_suffix(".bundle")
            try:
                scaled_down = convert(
                    source,
                    bundle_dir,
                    mapping_path=args.mapping,
                    slice_spacing_um=args.spacing,
                    threshold_deg=args.threshold,
                )
            except (OSError, ValueError) as error:
                # Carry on, so one bad file does not stop a batch; fail at the end.
                print(f"micrograsp convert: {error}", file=sys.stderr)
                failed = True
                continue
            if scaled_down is not None:
                print(scaled_down.summary())
            print(f"Wrote {bundle_dir}")
        if failed:
            parser.exit(1)
    elif args.command == "info":
        try:
            print(describe(args.path, mapping_path=args.mapping))
        except (OSError, ValueError) as error:
            parser.exit(1, f"micrograsp info: {error}\n")
    elif args.command == "gallery":
        try:
            bundles = write_gallery(args.folder)
        except (OSError, ValueError) as error:
            parser.exit(1, f"micrograsp gallery: {error}\n")
        print(f"Wrote {args.folder / GALLERY_FILE} with {len(bundles)} Bundles")
    elif args.command == "serve":
        cache_dir = default_cache_dir()
        server = make_server(cache_dir, version("micrograsp"))
        print(f"microGRASP helper on http://127.0.0.1:{DEFAULT_PORT}")
        print(f"Bundles are cached in {cache_dir}")
        print("Drop raw files into the web app; press Ctrl+C to stop.", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            server.server_close()
    elif args.command == "desktop":
        web_app: Path = args.web_app
        if not (web_app / "index.html").is_file():
            parser.exit(
                1,
                f"micrograsp desktop: no built web app in {web_app}; run `pnpm build` in web/ "
                "and pass --web-app web/dist\n",
            )
        try:
            helper = make_server(default_cache_dir(), version("micrograsp"))
        except OSError as error:
            parser.exit(
                1,
                f"micrograsp desktop: cannot run the helper on 127.0.0.1:{DEFAULT_PORT} "
                f"({error.strerror}); close `micrograsp serve` or the other microGRASP window "
                "using it\n",
            )
        try:
            run_desktop(helper, web_app, open_window)
        except WindowUnavailable as error:
            parser.exit(1, f"micrograsp desktop: {error}\n")
