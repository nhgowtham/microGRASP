"""Convert seam: the Grain surfaces in a Bundle's binary glTF scene (scene.glb).

Uses the DREAM3D example described in test_convert_dream3d.py; its grain table is the
independent truth the meshes are checked against.
"""

import json
import struct
from pathlib import Path
from typing import Any

import meshoptimizer  # pyright: ignore[reportMissingTypeStubs]
import numpy as np
import numpy.typing as npt
import pytest
from micrograsp.convert import convert
from vtkmodules import vtkFiltersCore

EXAMPLE = Path(__file__).parents[1] / "examples" / "dream3d" / "synthetic_cubic_24x20x16.dream3d"


def read_glb_json(path: Path) -> dict[str, Any]:
    """Return the JSON chunk of a binary glTF file."""
    data = path.read_bytes()
    magic, gltf_version, _ = struct.unpack_from("<4sII", data, 0)
    assert (magic, gltf_version) == (b"glTF", 2)
    json_length, json_type = struct.unpack_from("<I4s", data, 12)
    assert json_type == b"JSON"
    return json.loads(data[20 : 20 + json_length])


def read_glb_meshes(
    path: Path,
) -> dict[int, tuple[npt.NDArray[np.float32], npt.NDArray[np.uint32]]]:
    """Decode every Grain mesh as (positions (V, 3), triangles (T, 3)), keyed by grain ID.

    Reads the compressed streams only through their EXT_meshopt_compression fields.
    """
    data = path.read_bytes()
    gltf = read_glb_json(path)
    json_length = struct.unpack_from("<I", data, 12)[0]
    binary = data[20 + json_length + 8 :]

    def decode(accessor_index: int) -> npt.NDArray[Any]:
        accessor = gltf["accessors"][accessor_index]
        stream = gltf["bufferViews"][accessor["bufferView"]]["extensions"][
            "EXT_meshopt_compression"
        ]
        assert stream["buffer"] == 0 and stream["count"] == accessor["count"]
        encoded = binary[stream["byteOffset"] : stream["byteOffset"] + stream["byteLength"]]
        if stream["mode"] == "TRIANGLES":
            return meshoptimizer.decode_index_buffer(stream["count"], stream["byteStride"], encoded)
        return meshoptimizer.decode_vertex_buffer(stream["count"], stream["byteStride"], encoded)

    meshes: dict[int, tuple[npt.NDArray[np.float32], npt.NDArray[np.uint32]]] = {}
    for mesh in gltf["meshes"]:
        (primitive,) = mesh["primitives"]
        positions = decode(primitive["attributes"]["POSITION"])
        triangles = decode(primitive["indices"]).reshape(-1, 3)
        meshes[mesh["extras"]["grain_id"]] = (positions, triangles)
    return meshes


def grain(table: dict[str, Any], grain_id: int) -> dict[str, Any]:
    """Return the grain-table entry with this ID."""
    (entry,) = [g for g in table["grains"] if g["id"] == grain_id]
    return entry


@pytest.fixture(scope="module", params=["surface nets", "marching cubes"])
def example_bundle_dir(
    request: pytest.FixtureRequest, tmp_path_factory: pytest.TempPathFactory
) -> Path:
    """The example converted with surface nets, and as with a VTK that has none (before 9.3),
    where per-Grain marching cubes is the fallback."""
    bundle_dir = tmp_path_factory.mktemp("bundle")
    with pytest.MonkeyPatch.context() as monkeypatch:
        if request.param == "marching cubes":
            monkeypatch.delattr(vtkFiltersCore, "vtkSurfaceNets3D")
        convert(EXAMPLE, bundle_dir)
    return bundle_dir


def test_every_grain_has_exactly_one_mesh_with_its_grain_id(example_bundle_dir: Path) -> None:
    gltf = read_glb_json(example_bundle_dir / "scene.glb")
    table = json.loads((example_bundle_dir / "grains.json").read_text())

    mesh_grain_ids = sorted(mesh["extras"]["grain_id"] for mesh in gltf["meshes"])
    assert mesh_grain_ids == [g["id"] for g in table["grains"]]
    assert 0 not in mesh_grain_ids


def test_each_triangle_knows_the_pair_of_grains_it_separates(example_bundle_dir: Path) -> None:
    gltf = read_glb_json(example_bundle_dir / "scene.glb")
    table = json.loads((example_bundle_dir / "grains.json").read_text())

    for mesh in gltf["meshes"]:
        entry = grain(table, mesh["extras"]["grain_id"])
        # Triangles are sorted by the Grain on their other side; 0 is matrix, void or outside.
        expected_neighbours = ([0] if entry["on_surface"] else []) + entry["neighbours"]
        assert mesh["extras"]["neighbour_ids"] == expected_neighbours
        (primitive,) = mesh["primitives"]
        triangle_count = gltf["accessors"][primitive["indices"]]["count"] // 3
        assert sum(mesh["extras"]["neighbour_triangle_counts"]) == triangle_count
        assert min(mesh["extras"]["neighbour_triangle_counts"]) > 0


def test_grain_meshes_enclose_their_grain_volume_and_centroid(
    request: pytest.FixtureRequest, example_bundle_dir: Path
) -> None:
    meshes = read_glb_meshes(example_bundle_dir / "scene.glb")
    # Marching cubes cuts every convex voxel edge and corner, so a small Grain loses more of
    # its volume than with surface nets.
    volume_tolerance = 0.2 if "marching cubes" in request.node.name else 0.1
    table = json.loads((example_bundle_dir / "grains.json").read_text())

    for entry in table["grains"]:
        positions, triangles = meshes[entry["id"]]
        a, b, c = (positions[triangles[:, k]].astype(np.float64) for k in range(3))
        # Signed tetrahedron volumes: positive only for a closed surface wound outward.
        tetra_volumes = np.einsum("ij,ij->i", a, np.cross(b, c)) / 6
        volume_um3 = tetra_volumes.sum()
        centroid_um = (tetra_volumes[:, None] * (a + b + c) / 4).sum(axis=0) / volume_um3
        assert volume_um3 == pytest.approx(entry["volume_um3"], rel=volume_tolerance)
        assert centroid_um == pytest.approx(entry["centroid_um"], abs=0.5)
