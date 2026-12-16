"""Make the DAMASK example: a 12x10x8 Voronoi grid of 9 Grains that use only 6 material entries.

Run with DAMASK 3.0.1 (Python package and DAMASK_grid on PATH), from this folder:

    python generate.py
    DAMASK_grid -g shared_materials_12x10x8.vti -l load.yaml -m material.yaml \
        -j shared_materials_12x10x8

Seeds 1, 4 and 8 share material 1, and seeds 2 and 3 share material 2; no two seeds that share
an entry touch, so each stays its own Grain. Material 1 (Aluminum, cF) and material 4
(Titanium, hP) both have Bunge Euler angles (0.5, 1.0, 1.5) rad.
"""

import damask
import numpy as np

cells = np.array([12, 10, 8])
size_m = np.array([12e-6, 12.5e-6, 12e-6])
origin_m = np.array([5e-6, -3e-6, 2e-6])
seeds = damask.seeds.from_random(size_m, 9, cells, rng_seed=1)
seed_ids = damask.GeomGrid.from_Voronoi_tessellation(cells, size_m, seeds, periodic=False).material

seed_to_material = np.array([0, 1, 2, 2, 1, 3, 4, 5, 1])
damask.GeomGrid(
    seed_to_material[seed_ids],
    size_m,
    origin_m,
    comments=["microGRASP DAMASK example: 9 Grains, 6 material entries"],
).save("shared_materials_12x10x8.vti")

quats = damask.Rotation.from_random(6, rng_seed=27).quaternion
quats[[1, 4]] = damask.Rotation.from_Euler_angles([0.5, 1.0, 1.5]).quaternion
phases = np.array(["Aluminum", "Aluminum", "Aluminum", "Aluminum", "Titanium", "Aluminum"])
material = damask.ConfigMaterial()
material["homogenization"]["SX"] = {"N_constituents": 1, "mechanical": {"type": "pass"}}
material["phase"]["Aluminum"] = {
    "lattice": "cF",
    "mechanical": {
        "output": ["O"],
        "elastic": {"type": "Hooke", "C_11": 106.9e9, "C_12": 60.5e9, "C_44": 28.4e9},
    },
}
material["phase"]["Titanium"] = {
    "lattice": "hP",
    "c/a": 1.587,
    "mechanical": {
        "output": ["O"],
        "elastic": {
            "type": "Hooke",
            "C_11": 162.4e9,
            "C_12": 92.0e9,
            "C_13": 69.0e9,
            "C_33": 180.7e9,
            "C_44": 46.7e9,
        },
    },
}
material.material_add(homogenization="SX", phase=phases, O=damask.Rotation(quats)).save(
    "material.yaml"
)
