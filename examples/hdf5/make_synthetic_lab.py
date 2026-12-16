"""Write synthetic_lab_10x8x6.h5, a small lab-style (nf-HEDM / DCT-like) HDF5 voxel map.

Run from the repository root: `uv run python examples/hdf5/make_synthetic_lab.py`.
The layout is deliberately unlike DREAM3D's, so that only the mapping file
(synthetic_lab_10x8x6.mapping.toml) tells the reader where things are:

- /scan/reconstruction/grain_id: (Z, Y, X) = (6, 8, 10) int32 voxel map, x fastest; 0 is void.
- /scan/grains/orientation: (4, 4) float64 quaternions, passive, scalar first, P = +1
  (MTEX / orix style); row k is grain ID k + 1.
- /scan/grains/phase: (4,) int32 phase of each Grain, same rows.

Grain 1 is the identity; grains 2 and 4 are Bunge Euler (0.5, 1.0, 1.5) rad; grain 3 is the
same orientation with the quaternion's sign flipped. Grains 1-3 are phase 1 (cubic), grain 4
is phase 2 (hexagonal).
"""

from pathlib import Path

import h5py  # pyright: ignore[reportMissingTypeStubs]
import numpy as np

OUT = Path(__file__).parent / "synthetic_lab_10x8x6.h5"

grain_id = np.zeros((6, 8, 10), np.int32)
grain_id[:, :, 0:3] = 1
grain_id[:, :, 3:6] = 2
grain_id[:, 0:4, 6:10] = 3
grain_id[:, 4:8, 6:10] = 4
grain_id[0, 0:2, 0:2] = 0  # a void pocket in one corner

# damask.Rotation.from_Euler_angles([0.5, 1.0, 1.5]).quaternion has vector part
# (0.42073549, -0.22984885, 0.73846026); P = +1 flips the vector part's sign.
q_p_plus_1 = np.array([0.47415988, -0.42073549, 0.22984885, -0.73846026])
orientation = np.array([[1.0, 0, 0, 0], q_p_plus_1, -q_p_plus_1, q_p_plus_1])
phase = np.array([1, 1, 1, 2], np.int32)

with h5py.File(OUT, "w") as f:
    f.attrs["instrument"] = "synthetic lab-style voxel map for microGRASP tests"
    f.create_dataset("scan/reconstruction/grain_id", data=grain_id, compression="gzip")
    f.create_dataset("scan/grains/orientation", data=orientation)
    f.create_dataset("scan/grains/phase", data=phase)
print(f"Wrote {OUT}")
