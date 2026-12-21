"""Bundle-load seam, Python side: the Bundle the web loader tests open is what Convert writes.

web/src/bundle.test.ts loads tests/fixtures/bundles/synthetic_cubic_24x20x16.bundle. This test
converts the same DREAM3D example afresh and checks the fixture still matches it, so the web
tests always open a Bundle in the current format. If it fails after a deliberate change to the
Bundle, regenerate the fixture:

    uv run micrograsp convert examples/dream3d/synthetic_cubic_24x20x16.dream3d
    # then replace tests/fixtures/bundles/synthetic_cubic_24x20x16.bundle with the new folder
"""

import json
from pathlib import Path
from typing import Any

import zstandard
from micrograsp.convert import convert
from test_convert_meshes import read_glb_json

ROOT = Path(__file__).parents[1]
EXAMPLE = ROOT / "examples" / "dream3d" / "synthetic_cubic_24x20x16.dream3d"
FIXTURE = ROOT / "tests" / "fixtures" / "bundles" / "synthetic_cubic_24x20x16.bundle"


def read_grain_table(bundle: Path) -> dict[str, Any]:
    """Read a Bundle's grains.json, rounding numbers to 9 significant digits.

    Rounding keeps the comparison exact while forgiving last-bit differences in floating-point
    maths between machines.
    """
    table = json.loads(
        (bundle / "grains.json").read_text(), parse_float=lambda text: float(f"{float(text):.9g}")
    )
    # The version that wrote the fixture may differ; everything it wrote must not.
    del table["metadata"]["micrograsp_version"]
    return table


def test_the_web_fixture_bundle_matches_a_fresh_conversion(tmp_path: Path) -> None:
    fresh = tmp_path / "fresh.bundle"
    convert(EXAMPLE, fresh)

    assert read_grain_table(FIXTURE) == read_grain_table(fresh)

    decompress = zstandard.ZstdDecompressor().decompress
    assert decompress((FIXTURE / "ids.bin").read_bytes()) == decompress(
        (fresh / "ids.bin").read_bytes()
    )

    def mesh_extras(bundle: Path, scene: str) -> list[Any]:
        return [mesh["extras"] for mesh in read_glb_json(bundle / scene)["meshes"]]

    for scene in set(read_grain_table(FIXTURE)["metadata"]["meshes"].values()):
        assert mesh_extras(FIXTURE, scene) == mesh_extras(fresh, scene)
