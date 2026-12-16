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
`convert` takes many files at once (`micrograsp convert talk/*.dream3d`). `micrograsp info <file or Bundle>` prints the grain count, size, phases and any scaling down, and `micrograsp gallery <folder>` lists the folder's Bundles, in name order, in a `gallery.json`.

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
Link to a Gallery with `?gallery=<url of gallery.json>` and step through it with the left and right
arrow keys; the next Microstructure is preloaded. Without `?bundle=` or `?gallery=`, the page opens
the curated Gallery in `web/public/gallery/`.

The curated Gallery holds generated Microstructures only (Neper, DREAM.3D and DAMASK), and each
Bundle's `metadata.generated_by` records the tool and commands that made it. Regenerate it with
`uv run python gallery/generate.py`, which needs Neper and DREAM.3D's `PipelineRunner` (on `PATH`,
or named by `NEPER` and `PIPELINE_RUNNER`) and a Python with DAMASK named by `DAMASK_PYTHON`.

```sh
uv run micrograsp convert examples/dream3d/synthetic_cubic_24x20x16.dream3d
```

To drop raw files (such as a .dream3d file) straight on the page, run the local helper while the
web app is open. It converts each dropped file on 127.0.0.1:8737 and caches the Bundle by the
file's hash and the microGRASP version, so a file opened before appears at once. Only the web
app itself may use the helper: pages on https://nhgowtham.github.io, and on http://localhost or
http://127.0.0.1 at any port (`pnpm dev`, `pnpm preview`). Requests from any other web page are
refused, so other sites you have open cannot send it files.

```sh
uv run micrograsp serve
```
