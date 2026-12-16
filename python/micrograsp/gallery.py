"""Gallery: the ordered Bundles of a folder, listed in gallery.json for the web app to step through.

gallery.json holds {"gallery_format_version": 1, "bundles": [{"path", "source_file"}, ...]};
each path is a Bundle folder or .zip, relative to gallery.json.
"""

import json
from pathlib import Path

from micrograsp.info import is_bundle, read_grain_table

GALLERY_FORMAT_VERSION = 1
GALLERY_FILE = "gallery.json"


def write_gallery(folder: Path) -> list[Path]:
    """List the Bundles in folder, in name order, in folder/gallery.json; return them."""
    bundles = sorted(path for path in folder.iterdir() if is_bundle(path))
    if not bundles:
        raise ValueError(f"{folder}: no Bundles found (Bundle folders or .zip files)")
    gallery = {
        "gallery_format_version": GALLERY_FORMAT_VERSION,
        "bundles": [
            {
                "path": bundle.name,
                "source_file": read_grain_table(bundle)["metadata"]["source_file"],
            }
            for bundle in bundles
        ],
    }
    (folder / GALLERY_FILE).write_text(json.dumps(gallery, indent=1))
    return bundles
