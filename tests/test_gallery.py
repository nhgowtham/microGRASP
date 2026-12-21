"""`micrograsp gallery`: a folder of Bundles becomes a Gallery (gallery.json) the web app opens."""

import json
import shutil
import subprocess
import sys
from pathlib import Path

from micrograsp.convert import convert
from micrograsp.gallery import write_gallery

ROOT = Path(__file__).parents[1]
EXAMPLE = ROOT / "examples" / "dream3d" / "synthetic_cubic_24x20x16.dream3d"
# The curated Gallery that `gallery/generate.py` writes and the web app is published with.
CURATED = ROOT / "web" / "public" / "gallery"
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


def test_gallery_marks_a_reconstruction_so_its_folder_name_is_not_read_as_a_file(
    tmp_path: Path,
) -> None:
    bundle = tmp_path / "talk" / "ni.bundle"
    convert(EXAMPLE, bundle)
    table = json.loads((bundle / "grains.json").read_text())
    table["metadata"]["source_file"] = "ni_0.5um"
    table["metadata"]["reconstruction"] = {"slice_spacing_um": 0.5}
    (bundle / "grains.json").write_text(json.dumps(table))

    write_gallery(tmp_path / "talk")

    gallery = json.loads((tmp_path / "talk" / "gallery.json").read_text())
    assert gallery["bundles"] == [
        {"path": "ni.bundle", "source_file": "ni_0.5um", "reconstructed": True}
    ]


def test_gallery_lists_the_thumbnail_named_like_a_bundle_beside_it(tmp_path: Path) -> None:
    convert(EXAMPLE, tmp_path / "a_equiaxed.bundle")
    convert(EXAMPLE, tmp_path / "b_rolled.bundle")
    (tmp_path / "a_equiaxed.webp").write_bytes(b"RIFF")

    write_gallery(tmp_path)

    gallery = json.loads((tmp_path / "gallery.json").read_text())
    assert [entry.get("thumbnail") for entry in gallery["bundles"]] == ["a_equiaxed.webp", None]


def test_gallery_of_a_folder_without_bundles_is_refused(tmp_path: Path) -> None:
    (tmp_path / "notes.txt").write_text("not a Bundle")

    result = subprocess.run([COMMAND, "gallery", tmp_path], capture_output=True, text=True)

    assert result.returncode == 1
    assert "no Bundles" in result.stderr
    assert not (tmp_path / "gallery.json").exists()


def test_a_bundle_records_how_its_microstructure_was_generated(tmp_path: Path) -> None:
    generated_by = {
        "tool": "DREAM.3D 6.5",
        "commands": ["PipelineRunner -p single_phase.pipeline.json"],
        "seed": None,
    }

    convert(EXAMPLE, tmp_path / "made.bundle", generated_by=generated_by)
    convert(EXAMPLE, tmp_path / "found.bundle")

    made = json.loads((tmp_path / "made.bundle" / "grains.json").read_text())
    found = json.loads((tmp_path / "found.bundle" / "grains.json").read_text())
    assert made["metadata"]["generated_by"] == generated_by
    assert found["metadata"]["generated_by"] is None


def test_the_curated_gallery_holds_every_generated_microstructure_with_its_recipe(
    tmp_path: Path,
) -> None:
    gallery = json.loads((CURATED / "gallery.json").read_text())

    assert [entry["path"] for entry in gallery["bundles"]] == [
        "01_neper_equiaxed.bundle",
        "02_neper_elongated.bundle",
        "03_dream3d_single_phase.bundle",
        "04_dream3d_dual_phase.bundle",
        "05_damask_voronoi_random.bundle",
        "06_damask_voronoi_rolling.bundle",
    ]
    tools: list[str] = []
    phase_counts: list[int] = []
    for entry in gallery["bundles"]:
        metadata = json.loads((CURATED / entry["path"] / "grains.json").read_text())["metadata"]
        generated_by = metadata["generated_by"]
        assert generated_by["commands"], entry["path"]
        assert metadata["source_file"] == entry["source_file"]
        assert (CURATED / entry["thumbnail"]).is_file(), entry["path"]
        tools.append(generated_by["tool"].split()[0])
        phase_counts.append(len(metadata["phases"]))
    assert tools == ["Neper", "Neper", "DREAM.3D", "DREAM.3D", "DAMASK", "DAMASK"]
    assert phase_counts == [1, 1, 1, 2, 1, 1]
    # gallery.json is what `micrograsp gallery` makes of the folder, so nothing is stale.
    shutil.copytree(CURATED, tmp_path / "copy")
    subprocess.run([COMMAND, "gallery", tmp_path / "copy"], check=True, capture_output=True)
    assert json.loads((tmp_path / "copy" / "gallery.json").read_text()) == gallery
