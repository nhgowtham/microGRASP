"""Scene writer: Grain surfaces as a meshopt-compressed binary glTF with one mesh per Grain.

Layout follows glTF 2.0 and EXT_meshopt_compression
(https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Vendor/EXT_meshopt_compression):
the compressed streams live in the GLB binary chunk, and the buffer views point at a
URI-less fallback buffer, so the extension is required.
"""

import json
import struct
from importlib.metadata import version
from pathlib import Path
from typing import Any

import meshoptimizer  # pyright: ignore[reportMissingTypeStubs]
import numpy as np
import numpy.typing as npt

from micrograsp.mesh import GrainSurfaces

_EXTENSION = "EXT_meshopt_compression"
_ARRAY_BUFFER = 34962
_ELEMENT_ARRAY_BUFFER = 34963
_FLOAT = 5126
_UNSIGNED_INT = 5125
_TRIANGLES = 4


def write_scene(surfaces: GrainSurfaces, grain_ids: npt.NDArray[np.int32], path: Path) -> None:
    """Write one mesh per Grain in grain_ids (N,) int32 to a binary glTF file at path.

    Each mesh's extras hold its grain_id and, since its triangles are sorted by the Grain on
    their other side, neighbour_ids and neighbour_triangle_counts: the first
    neighbour_triangle_counts[0] triangles face neighbour_ids[0], and so on; neighbour 0 is
    matrix, void or the outside of the box. Positions are µm in the sample frame (x, y, z).
    """
    # EXT_meshopt_compression accepts vertex codec version 0 and index codec version 1 only.
    meshoptimizer.encode_vertex_version(0)
    meshoptimizer.encode_index_version(1)
    writer = _GlbWriter()
    meshes: list[dict[str, Any]] = []
    for grain_id in grain_ids.tolist():
        positions_um, triangles, neighbour_ids, neighbour_counts = _grain_mesh(surfaces, grain_id)
        position_accessor = writer.add_positions(positions_um)
        index_accessor = writer.add_triangles(triangles)
        meshes.append(
            {
                "primitives": [
                    {
                        "attributes": {"POSITION": position_accessor},
                        "indices": index_accessor,
                        "mode": _TRIANGLES,
                    }
                ],
                "extras": {
                    "grain_id": grain_id,
                    "neighbour_ids": neighbour_ids,
                    "neighbour_triangle_counts": neighbour_counts,
                },
            }
        )
    nodes = [
        {"mesh": index, "extras": {"grain_id": mesh["extras"]["grain_id"]}}
        for index, mesh in enumerate(meshes)
    ]
    document: dict[str, Any] = {
        "asset": {"version": "2.0", "generator": f"microGRASP {version('micrograsp')}"},
        "extensionsUsed": [_EXTENSION],
        "extensionsRequired": [_EXTENSION],
        "scene": 0,
        "scenes": [{"nodes": list(range(len(nodes)))}],
        "nodes": nodes,
        "meshes": meshes,
    }
    path.write_bytes(writer.glb(document))


def _grain_mesh(
    surfaces: GrainSurfaces, grain_id: int
) -> tuple[npt.NDArray[np.float32], npt.NDArray[np.uint32], list[int], list[int]]:
    """Cut one Grain's closed surface out of the shared mesh, wound outward, sorted by neighbour."""
    labels = surfaces.labels
    first_side = labels[:, 0] == grain_id
    # A shared triangle belongs to the Grains on both its sides, wound out of the first.
    second_side = (labels[:, 1] == grain_id) & surfaces.shared
    triangles = np.concatenate(
        [surfaces.triangles[first_side], surfaces.triangles[second_side][:, ::-1]]
    )
    neighbours = np.concatenate([labels[first_side, 1], labels[second_side, 0]])
    order = np.argsort(neighbours, kind="stable")
    neighbour_ids, neighbour_counts = np.unique(neighbours[order], return_counts=True)
    used_vertices, local_triangles = np.unique(triangles[order], return_inverse=True)
    return (
        np.ascontiguousarray(surfaces.positions_um[used_vertices]),
        local_triangles.reshape(-1, 3).astype(np.uint32),
        neighbour_ids.tolist(),
        neighbour_counts.tolist(),
    )


class _GlbWriter:
    """Collects compressed buffer views and accessors, then assembles the GLB."""

    def __init__(self) -> None:
        self.compressed = bytearray()
        self.fallback_length = 0
        self.buffer_views: list[dict[str, Any]] = []
        self.accessors: list[dict[str, Any]] = []

    def add_positions(self, positions_um: npt.NDArray[np.float32]) -> int:
        view = self._add_view(
            meshoptimizer.encode_vertex_buffer(positions_um),
            mode="ATTRIBUTES",
            count=len(positions_um),
            stride=12,
            target=_ARRAY_BUFFER,
        )
        return self._add_accessor(
            {
                "bufferView": view,
                "componentType": _FLOAT,
                "count": len(positions_um),
                "type": "VEC3",
                "min": positions_um.min(axis=0).tolist(),
                "max": positions_um.max(axis=0).tolist(),
            }
        )

    def add_triangles(self, triangles: npt.NDArray[np.uint32]) -> int:
        indices = np.ascontiguousarray(triangles.ravel())
        view = self._add_view(
            meshoptimizer.encode_index_buffer(indices, vertex_count=int(indices.max()) + 1),
            mode="TRIANGLES",
            count=len(indices),
            stride=4,
            target=_ELEMENT_ARRAY_BUFFER,
        )
        return self._add_accessor(
            {
                "bufferView": view,
                "componentType": _UNSIGNED_INT,
                "count": len(indices),
                "type": "SCALAR",
            }
        )

    def glb(self, document: dict[str, Any]) -> bytes:
        document["buffers"] = [
            {"byteLength": len(self.compressed)},
            {"byteLength": self.fallback_length, "extensions": {_EXTENSION: {"fallback": True}}},
        ]
        document["bufferViews"] = self.buffer_views
        document["accessors"] = self.accessors
        json_chunk = _pad(json.dumps(document, separators=(",", ":")).encode(), b" ")
        binary_chunk = _pad(bytes(self.compressed), b"\0")
        total_length = 12 + 8 + len(json_chunk) + 8 + len(binary_chunk)
        return b"".join(
            [
                struct.pack("<4sII", b"glTF", 2, total_length),
                struct.pack("<I4s", len(json_chunk), b"JSON"),
                json_chunk,
                struct.pack("<I4s", len(binary_chunk), b"BIN\0"),
                binary_chunk,
            ]
        )

    def _add_view(self, encoded: bytes, mode: str, count: int, stride: int, target: int) -> int:
        compressed_offset = len(self.compressed)
        self.compressed += _pad(encoded, b"\0")
        view: dict[str, Any] = {
            "buffer": 1,
            "byteOffset": self.fallback_length,
            "byteLength": count * stride,
            "target": target,
            "extensions": {
                _EXTENSION: {
                    "buffer": 0,
                    "byteOffset": compressed_offset,
                    "byteLength": len(encoded),
                    "byteStride": stride,
                    "mode": mode,
                    "count": count,
                }
            },
        }
        if target == _ARRAY_BUFFER:
            view["byteStride"] = stride
        self.fallback_length += count * stride
        self.buffer_views.append(view)
        return len(self.buffer_views) - 1

    def _add_accessor(self, accessor: dict[str, Any]) -> int:
        self.accessors.append(accessor)
        return len(self.accessors) - 1


def _pad(data: bytes, filler: bytes) -> bytes:
    """Pad data to a multiple of 4 bytes, as GLB chunks and buffer views require."""
    return data + filler * (-len(data) % 4)
