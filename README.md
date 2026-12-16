# microGRASP

Hand-gesture viewer for 3D grain microstructures of metals. See `plan.md` for the plan.

## Python core

The `micrograsp` package lives in `python/micrograsp` and is managed with [uv](https://docs.astral.sh/uv/).

```sh
uv sync
uv run micrograsp --version
uv run pytest
uv run ruff check . && uv run ruff format --check .
uv run pyright
```

Convert a raw file into a Bundle with `uv run micrograsp convert <file>`. Lab HDF5 voxel maps (nf-HEDM, DCT, ...) need a mapping file naming their datasets: `micrograsp convert scan.h5 --mapping lab.mapping.toml`; see `docs/hdf5-mapping.md`.

## Web app

The viewer lives in `web/` (pnpm, Vite, TypeScript strict, vitest).

```sh
cd web
pnpm install
pnpm dev
pnpm lint && pnpm test && pnpm build
```

To view a Microstructure, convert it and open the Bundle in the web app: drop the Bundle folder
(or a .zip of it) on the page, or link to one with `?bundle=<url>`. Drag to orbit, scroll to zoom.

```sh
uv run micrograsp convert examples/dream3d/synthetic_cubic_24x20x16.dream3d
```
