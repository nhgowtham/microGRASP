"""`micrograsp gallery`: a folder of Bundles becomes a Gallery (gallery.json) the web app opens."""

import json
import shutil
import subprocess
import sys
from pathlib import Path

from micrograsp.convert import convert

EXAMPLE = Path(__file__).parents[1] / "examples" / "dream3d" / "synthetic_cubic_24x20x16.dream3d"
COMMAND = Path(sys.executable).parent / "micrograsp"


def test_gallery_lists_the_bundles_of_a_folder_in_name_order(tmp_path: Path) -> None:
    talk = tmp_path / "talk"
    convert(EXAMPLE, talk / "b_rolled.bundle")
    convert(EXAMPLE, tmp_path / "zipped.bundle")
    shutil.make_archive(str(talk / "a_equiaxed"), "zip", tmp_path / "zipped.bundle")
    (talk / "notes.txt").write_text("not a Bundle")
    (talk / "raw.dream3d").write_bytes(EXAMPLE.read_bytes())

    result = subprocess.run([COMMAND, "gallery", talk], capture_output=True, text=True)

    assert result.returncode == 0, result.stderr
    gallery = json.loads((talk / "gallery.json").read_text())
    assert gallery == {
        "gallery_format_version": 1,
        "bundles": [
            {"path": "a_equiaxed.zip", "source_file": "synthetic_cubic_24x20x16.dream3d"},
            {"path": "b_rolled.bundle", "source_file": "synthetic_cubic_24x20x16.dream3d"},
        ],
    }
    assert "2 Bundles" in result.stdout


def test_gallery_of_a_folder_without_bundles_is_refused(tmp_path: Path) -> None:
    (tmp_path / "notes.txt").write_text("not a Bundle")

    result = subprocess.run([COMMAND, "gallery", tmp_path], capture_output=True, text=True)

    assert result.returncode == 1
    assert "no Bundles" in result.stderr
    assert not (tmp_path / "gallery.json").exists()
