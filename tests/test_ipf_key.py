"""IPF colour key images: the triangle the web legend shows next to IPF-coloured Grains.

The colours come from the same orix TSL key that colours the Grains, so the corners of the cubic
(m-3m) standard triangle must be the textbook ones: [001] red, [101] green, [111] blue.
"""

from pathlib import Path

import numpy as np
from micrograsp.orient import (
    KEY_GEOMETRY_FILE,
    LAUE_GROUP_NAMES,
    ipf_key_geometry,
    ipf_key_rgba,
    write_ipf_keys,
)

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


def test_web_app_ships_the_current_key_geometry(tmp_path: Path) -> None:
    write_ipf_keys(tmp_path)

    shipped = (WEB_KEYS / KEY_GEOMETRY_FILE).read_text()
    assert shipped == (tmp_path / KEY_GEOMETRY_FILE).read_text(), (
        f"{KEY_GEOMETRY_FILE} is stale: run `uv run python -m micrograsp.orient web/src/ipf-keys`"
    )


def test_key_geometry_is_written_the_same_on_every_platform() -> None:
    # Last-digit float noise (and -0.0 against 0.0) differs between platforms' maths libraries,
    # so every number is rounded before it is written and no negative zero is left.
    for name in LAUE_GROUP_NAMES:
        geometry = ipf_key_geometry(name, width_px=200)
        numbers = [geometry["x_min"], geometry["y_max"], geometry["unit_per_px"]]
        numbers += [value for row in geometry["operations"] for value in row]
        numbers += [value for row in geometry["sector_normals"] for value in row]

        assert all(value == round(value, 9) for value in numbers), name
        assert not any(value == 0 and np.signbit(value) for value in numbers), name


def test_key_geometry_places_a_direction_where_the_key_image_has_its_colour() -> None:
    # The web app marks a Grain on the key from this geometry alone, so a direction inside the
    # sector must land on the pixel the key image colours for that direction.
    geometry = ipf_key_geometry("m-3m", width_px=200)
    key = ipf_key_rgba("m-3m", width_px=200)
    # Inside the m-3m standard triangle: 0 <= y <= x <= z.
    direction = np.array([2.0, 1.0, 5.0]) / np.sqrt(30)

    x = direction[0] / (1 + direction[2])
    y = direction[1] / (1 + direction[2])
    column = int((x - geometry["x_min"]) / geometry["unit_per_px"])
    row = int((geometry["y_max"] - y) / geometry["unit_per_px"])

    assert geometry["width_px"] == key.shape[1] and geometry["height_px"] == key.shape[0]
    assert key[row, column, 3] == 255
    normals = np.array(geometry["sector_normals"])
    assert np.all(normals @ direction > 0)
    assert len(geometry["operations"]) == 48
