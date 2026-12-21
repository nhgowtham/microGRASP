"""Gallery: the ordered Bundles of a folder, listed in gallery.json for the web app to step through.

gallery.json holds {"gallery_format_version": 1, "bundles": [{"path", "source_file"}, ...]};
each path is a Bundle folder or .zip, relative to gallery.json. A Reconstruction from EBSD slices
also has "reconstructed": true, as its source_file is a folder name, which may hold dots. A
Bundle with a picture named like it beside it (a_equiaxed.webp for a_equiaxed.bundle or .zip) has
"thumbnail": that picture's path, for its card on the Import page; the pictures are made by the
web app's scripts/make-gallery-thumbnails.mjs, never here.
"""

import json
from pathlib import Path

from micrograsp.info import is_bundle, read_grain_table

GALLERY_FORMAT_VERSION = 1
GALLERY_FILE = "gallery.json"
THUMBNAIL_SUFFIX = ".webp"


def write_gallery(folder: Path) -> list[Path]:
    """List the Bundles in folder, in name order, in folder/gallery.json; return them."""
    bundles = sorted(path for path in folder.iterdir() if is_bundle(path))
    if not bundles:
        raise ValueError(f"{folder}: no Bundles found (Bundle folders or .zip files)")
    gallery = {
        "gallery_format_version": GALLERY_FORMAT_VERSION,
        "bundles": [_entry(bundle) for bundle in bundles],
    }
    (folder / GALLERY_FILE).write_text(json.dumps(gallery, indent=1))
    return bundles


def _entry(bundle: Path) -> dict[str, object]:
    """bundle's gallery.json entry."""
    metadata = read_grain_table(bundle)["metadata"]
    entry: dict[str, object] = {"path": bundle.name, "source_file": metadata["source_file"]}
    if metadata.get("reconstruction") is not None:
        entry["reconstructed"] = True
    thumbnail = bundle.with_suffix(THUMBNAIL_SUFFIX)
    if thumbnail.is_file():
        entry["thumbnail"] = thumbnail.name
    return entry
