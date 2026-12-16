"""IPF colour key images: the triangle the web legend shows next to IPF-coloured Grains.

The colours come from the same orix TSL key that colours the Grains, so the corners of the cubic
(m-3m) standard triangle must be the textbook ones: [001] red, [101] green, [111] blue.
"""

from pathlib import Path

import numpy as np
from micrograsp.orient import LAUE_GROUP_NAMES, ipf_key_rgba, write_ipf_keys

WEB_KEYS = Path(__file__).parents[1] / "web" / "src" / "ipf-keys"


def test_cubic_key_has_red_green_blue_corners_and_is_transparent_outside_the_triangle() -> None:
    key = ipf_key_rgba("m-3m", width_px=200)

    height_px = key.shape[0]
    # Stereographic projection: [001] at (0, 0), [101] at (tan 22.5°, 0), [111] at
    # (0.366, 0.366); the image spans x 0 to 0.414 and y 0 to 0.366, row 0 at the top.
    px_per_unit = 200 / np.tan(np.pi / 8)
    corners = {
        "001": key[height_px - 1, 0],
        "101": key[height_px - 1, 199],
        "111": key[1, round(0.366 * px_per_unit) - 1],
    }
    assert key.shape == (round(0.366 * px_per_unit), 200, 4)
    assert corners["001"][0] > 240 and max(corners["001"][1:3]) < 30
    assert corners["101"][1] > 240 and max(corners["101"][[0, 2]]) < 30
    assert corners["111"][2] > 220 and max(corners["111"][0:2]) < 60
    assert all(corner[3] == 255 for corner in corners.values())
    assert key[0, 0, 3] == 0  # above the [001]-[111] edge: outside the triangle


def test_web_app_ships_the_current_key_of_every_laue_group(tmp_path: Path) -> None:
    write_ipf_keys(tmp_path)

    for name in LAUE_GROUP_NAMES:
        file_name = f"{name.replace('/', '_')}.png"
        assert (WEB_KEYS / file_name).read_bytes() == (tmp_path / file_name).read_bytes(), (
            f"{file_name} is stale: run `uv run python -m micrograsp.orient web/src/ipf-keys`"
        )
