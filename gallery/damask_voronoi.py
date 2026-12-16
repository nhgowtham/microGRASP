"""Make a DAMASK Voronoi grid with a random or rolling texture: <name>.vti and material.yaml.

Run with a Python that has DAMASK (tested with 3.0.1); generate.py calls it, e.g.

    python damask_voronoi.py rolling 40 120 7 damask_voronoi_rolling.vti

Each Grain gets its own material entry. The rolling texture scatters orientations by 8° about
the Copper, S and Brass components of FCC rolling textures (their usual Bunge Euler angles),
in equal parts.
"""

import sys
from pathlib import Path

import damask
import numpy as np

ROLLING_COMPONENTS_DEG = {
    "Copper": (90.0, 35.0, 45.0),
    "S": (59.0, 37.0, 63.0),
    "Brass": (35.0, 45.0, 0.0),
}
SCATTER_DEG = 8.0


def main() -> None:
    texture, cells_per_side, n_grains, seed, vti = sys.argv[1:]
    cells = np.full(3, int(cells_per_side))
    size_m = cells * 1e-6  # 1 µm cells
    rng = np.random.default_rng(int(seed))
    seeds = damask.seeds.from_random(size_m, int(n_grains), cells, rng_seed=int(seed))
    grid = damask.GeomGrid.from_Voronoi_tessellation(cells, size_m, seeds, periodic=False)
    grid.comments = [f"microGRASP Gallery: DAMASK Voronoi grid, {texture} texture"]

    if texture == "random":
        rotations = damask.Rotation.from_random(int(n_grains), rng_seed=int(seed))
    elif texture == "rolling":
        # Grain i gets component i % 3, so the three components share the Grains equally.
        quats = np.empty((int(n_grains), 4))
        for i, euler_deg in enumerate(ROLLING_COMPONENTS_DEG.values()):
            quats[i :: len(ROLLING_COMPONENTS_DEG)] = damask.Rotation.from_spherical_component(
                damask.Rotation.from_Euler_angles(euler_deg, degrees=True),
                SCATTER_DEG,
                shape=len(quats[i :: len(ROLLING_COMPONENTS_DEG)]),
                degrees=True,
                rng_seed=rng,
            ).quaternion
        rotations = damask.Rotation(quats)
    else:
        raise SystemExit(f"unknown texture {texture!r} (expected random or rolling)")

    material = damask.ConfigMaterial()
    material["homogenization"]["SX"] = {"N_constituents": 1, "mechanical": {"type": "pass"}}
    material["phase"]["Aluminum"] = {
        "lattice": "cF",
        "mechanical": {
            "output": ["O"],
            "elastic": {"type": "Hooke", "C_11": 106.9e9, "C_12": 60.5e9, "C_44": 28.4e9},
        },
    }
    out = Path(vti)
    out.parent.mkdir(parents=True, exist_ok=True)
    grid.save(out)
    material.material_add(homogenization="SX", phase="Aluminum", O=rotations).save(
        out.parent / "material.yaml"
    )


if __name__ == "__main__":
    main()
