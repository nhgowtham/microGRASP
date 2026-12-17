# microGRASP — Hand-Gesture 3D Microstructure Viewer: Plan

*As of 2026-12-06*

## Goal and scope

microGRASP (Gesture-driven Rendering And Slicing of Polycrystals) is an open-source, MIT-licensed viewer for 3D grain microstructures of metals that you control with hand gestures through a webcam. It works like [Atomic Hand](https://atomic-hand.schoung.com/) ([source](https://github.com/s-choung/atomic-hand)), but it reads voxel and tessellation grain maps instead of atoms.

Decisions so far:

| Topic | Decision |
| --- | --- |
| Inputs in v1 | DREAM3D .dream3d, Neper .tess/.tesr, DAMASK .vti + material.yaml / DADF5 .hdf5, nf-HEDM / DCT / 3D EBSD voxel maps |
| Platforms | Web app from M0; desktop app from M3, wrapping the same web app: Linux and Windows first, macOS later |
| v1 interactions | Rotate, zoom, slice; pick a grain and explode grains apart; swipe between microstructures; snapshot |
| Main audience | Talks, outreach and teaching |
| Target size | Up to about 200³ voxels and about 5,000 grains per microstructure, which is enough for live demos |
| Out of v1 | CPFEM field colouring, grain-boundary character views, grain-graph overlay, time series |

microGRASP is developed independently: it does not share code with the microstructure-to-graph tool, and v1 is not shaped around it.

## Architecture

The plan has one Python core, one web front end and two thin builds, so adding the desktop app in M3 does not mean writing the viewer twice. Heavy work happens offline in Python: parsing, meshing and colouring. The front end only loads a compact Bundle.

```mermaid
flowchart TB
    subgraph IN[Inputs]
        D3[DREAM3D .dream3d]
        NP[Neper .tess/.tesr]
        DM[DAMASK .vti/.hdf5]
        HD[nf-HEDM, DCT, 3D EBSD]
    end
    subgraph CORE[Python core: micrograsp package, also used by the CLI]
        R[Readers<br/>one per format<br/>h5py, damask, orix] --> M[Grain model<br/>IDs, orientations,<br/>phases, neighbours]
        M --> MC[Mesh and colour<br/>surface nets, decimate<br/>IPF colours]
        MC --> BE[Bundle export<br/>GLB + grain table<br/>+ grain-ID volume]
    end
    IN --> R
    BE --> B[(Bundle<br/>.glb + grains.json + ids.bin)]
    subgraph WEB[Web app: TypeScript, three.js, MediaPipe Tasks]
        L[Loader<br/>bundles, gallery,<br/>drag and drop] --> V[Viewer<br/>grains as one mesh<br/>slice, pick, explode]
        V --> G[Gesture engine<br/>poses, modes,<br/>smoothing]
        G --> U[UI and HUD<br/>mode badge, hand overlay,<br/>grain card]
    end
    B --> L
    CAM[Webcam<br/>21 landmarks/hand] --> G
    FB[Mouse and keyboard<br/>for development] --> U
    WB[Web build<br/>static site, no install] -.packages.- WEB
    DB[Desktop build<br/>pywebview + core] -.packages.- WEB
```

- **Python core** (`micrograsp`): reads the raw files, builds a GrainMap and writes a Bundle. It runs as a CLI (`micrograsp convert scan.dream3d`) and inside the desktop build.
- **Web app**: one TypeScript codebase containing the viewer, gesture engine and HUD. Deployed as a static site, it opens prebuilt Bundles and a curated Gallery. When the local helper `micrograsp serve` is running, it also accepts raw files and has them converted (ADR 0001).
- **Desktop build**: a [pywebview](https://pywebview.flowz.dev/) window running the same web app, plus the local Python core. That lets users drag in raw .dream3d/.tess/.hdf5 files, which are converted on the spot. Converted Bundles are cached by the source file's hash, so reopening a file is instant. A later version adds offline high-quality renders, the way Atomic Hand uses OVITO's ray tracer.
- **Alternative considered**: a fully Python desktop app (PyVista + MediaPipe Python). It would render big volumes well, but the gesture and UI logic would exist twice. Rejected for v1.

## Data ingestion

Each reader turns one format into the same in-memory grain model. Everything downstream depends only on that model.

**Common grain model** (`GrainMap`):

- `ids`: int32 voxel array of grain IDs (0 = matrix/void), with `spacing` and `origin` in µm
- `orientations`: one unit quaternion per Grain in DAMASK's convention (passive, P = −1, scalar first and non-negative), converted by each reader ([ADR 0002](docs/adr/0002-one-orientation-convention-damask.md)), plus `phases` and per-phase crystal symmetry
- Per-grain table: volume, equivalent diameter, centroid, neighbour list, surface flag, mean orientation, IPF colour
- Optional per-voxel fields (KAM, stress, strain) are kept for later versions

| Format | Reader approach | Gotchas |
| --- | --- | --- |
| DREAM3D .dream3d | h5py: `FeatureIds`, `EulerAngles` or `AvgQuats`, `Phases` under the cell and feature attribute matrices | DREAM3D 6.x and DREAM3D-NX lay out the HDF5 differently, so test both; Euler angles are Bunge, in radians |
| Neper .tesr | Raster grain IDs and orientations read directly | Orientation descriptor and convention set in the file header |
| Neper .tess | Rasterise the polyhedra to a voxel grid, or mesh the faces directly | Direct meshing gives exact flat facets, a nice option for teaching |
| DAMASK geometry | `damask.GeomGrid.load` (.vti) + `material.yaml` for orientations | Material ID is not the grain ID when several grains share one material entry |
| DAMASK results (DADF5) | `damask.Result`: geometry and orientations now; fields later | Big files, so read only what is needed |
| nf-HEDM / DCT / 3D EBSD | Generic HDF5/NumPy reader with a small mapping config (dataset paths, convention); 3D EBSD usually arrives via DREAM3D | Every lab's layout differs, so the config file is the extension point |

Orientation maths and IPF colouring use [orix](https://orix.readthedocs.io/). Unit tests compare IPF colours of known orientations against MTEX/orix reference maps, because a convention mix-up is the most likely silent error.

## Preprocessing and the Bundle

Grains are meshed once, offline, with label-aware surface nets. Every boundary triangle then knows the two grains it separates, which is the base for later grain-boundary views.

1. **Scale down** to the target size (≤ about 200³ voxels) and drop Grains below a minimum voxel count. This always happens automatically for larger Microstructures, and the converter reports what it did, on screen and in the Bundle's metadata. It refuses only if more than 65,535 Grains remain, since `ids.bin` stores 16-bit IDs. Cropping to a region waits until someone asks for it.
2. **Extract surfaces** with VTK's `vtkSurfaceNets3D`, which meshes all labels in one pass and outputs shared boundary patches tagged with the label pair. Fallback: per-grain marching cubes in scikit-image, which is slower but simple.
3. **Smooth and decimate**: windowed-sinc smoothing, then quadric decimation to an overall budget of about 1–2 million triangles so a laptop holds 60 fps.
4. **Colour**: IPF colour per grain (choosable reference direction), plus a phase colour and a random colour for contrast.
5. **Export the bundle**:
    - `scene.glb`: one mesh per grain with grain ID in `extras`, compressed with meshopt
    - `grains.json`: the per-grain table (ID, phase, quaternion, Euler angles, volume, diameter, centroid, neighbours, colours) plus source metadata such as file, voxel size and convention, the Bundle format version (starting at 1), the microGRASP version that made it, and any scaling-down applied. The viewer refuses a Bundle with a newer format version, with a clear message. The conversion cache is keyed on the source file's hash plus the microGRASP version
    - `ids.bin`: the uint16 grain-ID volume, zstd-compressed (about 1–2 MB at 200³), used for solid cross-sections on the slice plane

A Bundle is a plain folder or a .zip, so the web app can open it from a URL, the Gallery or drag and drop. The browser never reads raw formats: see [ADR 0001](docs/adr/0001-raw-files-become-bundles-in-python.md).

## Gesture vocabulary and engine

Gestures are split into three modes, so the same hand shape never means two things. Navigation copies Atomic Hand so its users feel at home; picking and slicing are new. A V-sign cycles the mode, and the HUD always shows the current mode in large type, which matters on a projector.

| Gesture | Mode | Action |
| --- | --- | --- |
| Open hand, move | Navigate | Orbit the microstructure |
| Wrist twist | Navigate | Spin about the vertical axis |
| Two open hands spread or close | Navigate | Zoom in or out |
| Swipe left or right | Navigate | Previous or next microstructure in the gallery |
| Index point | Pick | 3D cursor; the grain under it is highlighted |
| Pinch (thumb + index) | Pick | Select that grain and show its info card; neighbours outlined |
| Pinch and drag | Pick | Pull the selected grain out of the aggregate |
| Little finger only, held | Pick | Deselect the selected grain and put it back |
| Two hands pull apart or push together | Pick | Explode all grains radially, or reassemble |
| Flat palm, raise or lower | Slice | Move the clipping plane along its normal |
| Flat palm, tilt | Slice | Rotate the plane normal; snaps to X, Y, Z |
| V-sign (any mode) | All | Next mode: Navigate → Pick → Slice |
| Fist (any mode) | All | Pause tracking or freeze the view |
| Thumbs up (any mode) | All | Save a transparent PNG at 2–4× resolution |

The engine has four layers:

1. **Tracking**: MediaPipe Hand Landmarker (Tasks Vision, same model in JS and Python), 21 landmarks per hand, run on the GPU. Only Presenter hands count: at most two, and only hands larger than a size threshold (roughly within 2 m); the HUD shows a small marker when a hand is ignored.
2. **Pose classification**: static poses (fist, open palm, point, thumbs up, V) come from finger-extension angles and pinch distance normalised by palm size. MediaPipe's Gesture Recognizer is a cross-check.
3. **Dynamics**: One Euro filtering on landmarks, velocity thresholds for swipes, dwell times (about 150 ms) and hysteresis before a pose counts, and a short cooldown after mode switches.
4. **Command mapping**: one typed table in code from Pose and Mode to viewer Commands. Loading the table from JSON, so a teacher can remap Gestures, waits until someone asks for it.

Hand gestures are the only control used in talks; no presentation clicker. Mouse and keyboard trigger the same Commands, for development and for testing without a webcam.

**What resets when:** switching Mode keeps the whole view (Selected Grain, Pull-out, Explode, Slice plane), so you can slice an exploded Microstructure. Swiping to another Microstructure resets all of it except the camera angle. A fist freezes the view as it is.

**Prototypes first** (per `CODING_STANDARDS.md`): at the start of M1, a logic prototype of the Mode and Pose state machine (one HTML file with a button per Pose, showing Mode, dwell time, cooldown and the Command fired, with scenarios such as a V-sign mid-pinch). During M1, a UI prototype with three HUD variants (Mode badge, hand overlay, Grain info card), judged on a projector.

## Rendering and interactions

The viewer is three.js on WebGL2. All grains go into one `BatchedMesh`, which keeps thousands of grains to a few draw calls and still gives each grain its own transform for explode and pull-out.

- **Rotate and zoom**: orbit camera driven by gesture commands, with damping. Reset to an isometric view on a double fist.
- **Slice**: a three.js clipping plane cuts the grain shells. A cap quad on the plane samples `ids.bin` as a 3D texture and looks up each grain's colour, so the section looks solid, like an EBSD map, instead of hollow.
- **Pick**: the fingertip position is mapped to screen space and ray-cast against the batch. The hit grain ID gives the info card: ID, phase, Euler angles, volume, equivalent diameter, neighbour count, and an IPF triangle with the grain marked.
- **Explode**: each grain moves along (centroid − aggregate centroid) × k, with k set by the two-hand distance and animated with easing. Pull-out moves one grain along the pinch-drag vector, and the rest fade to 30% opacity.
- **Colour modes in v1**: IPF (X/Y/Z reference), phase, random. A legend and the IPF key are always visible.
- **Gallery**: swipe moves through the loaded bundles and preloads the next one, for multi-microstructure demos.
- **Snapshot**: render offscreen at 2–4× with a transparent background. The desktop build later adds offline path-traced renders from the same GLB, for example with Blender in headless mode.

## Repository structure

One monorepo under `nhgowtham/microGRASP`, public from the start of M0, MIT licence, with CI on GitHub Actions (pytest, vitest, web build deployed to GitHub Pages).

Tools: Python ≥ 3.11 managed with `uv`, `ruff` for lint and format, `pyright` for types; `pnpm`, Vite and vitest for the web app, TypeScript in strict mode. Nothing else.

```
micrograsp/
├── python/micrograsp/
│   ├── io/            dream3d.py, neper.py, damask.py, hdf5_generic.py
│   ├── model.py       GrainMap, per-grain table, neighbours
│   ├── orient.py      conventions, IPF colours (orix)
│   ├── mesh.py        surface nets, smoothing, decimation
│   ├── bundle.py      GLB + grains.json + ids.bin writer
│   ├── cli.py         micrograsp convert / info / gallery
│   └── server.py      local API: `micrograsp serve` for the web app, also used by the desktop app; converts raw files and caches Bundles by file hash
├── web/               Vite + TypeScript
│   └── src/  gestures/  viewer/  ui/  loaders/
├── desktop/           pywebview launcher and installers: Linux (Qt backend) and Windows (WebView2) first, macOS later
├── gallery/           curated demo bundles + generation scripts
├── examples/          small raw files for each format (tests)
├── docs/              user guide, gesture card, format notes; adr/ for decision records
├── tests/             includes fixtures/hands/: recorded hand data for gesture tests
├── GLOSSARY.md
└── CODING_STANDARDS.md
```

## Roadmap

The build order goes data first, then gestures, then the new interactions, then breadth. The tool is demo-able after M1 and complete for v1 at M2. Durations and dates are set after M0 is finished.

| Phase | Scope | Gate |
| --- | --- | --- |
| M0 Foundations | repo, CI, GrainMap; DREAM3D reader; surface nets; bundle export; mouse-only viewer | DREAM3D sample renders |
| M1 Gestures | MediaPipe tracking; hand-data recording and replay tests; navigate mode; HUD and hand overlay; swipe gallery; snapshot | Parity with Atomic Hand |
| **M2 Pick and slice** (first full v1 demo) | pick mode and grain card; explode and pull-out; slice mode with solid caps; mode switching; gesture config | Live demo to the group |
| M3 All formats | Neper reader; DAMASK reader; HEDM/DCT/EBSD config reader; desktop build; CLI batch convert | All four formats load and render |
| M4 Release | curated gallery; tutorial overlay; docs and gesture card; GitHub Pages deploy; Linux and Windows installers checked (macOS after v0.1) | v0.1 tagged and announced |

M0 uses DREAM3D only, so the whole pipeline from file to bundle to viewer works end to end before more readers are added.

## Risks, open questions and test data

| Risk | Mitigation |
| --- | --- |
| False triggers on stage (lighting, people behind the speaker, nervous hands) | Modes, dwell times, fist-to-pause, always-on mode HUD, Presenter-hand size threshold; rehearsal mode that logs misfires and records hand data, which becomes replay test fixtures |
| Frame rate drops on big grain counts | Triangle budget at export, `BatchedMesh`, level of detail for interior grains, cap of about 5,000 grains in v1 |
| Wrong colours from orientation conventions | One internal convention, round-trip unit tests per reader, comparison with MTEX/orix IPF maps |
| Format drift (DREAM3D 6 vs NX, lab-specific HDF5) | Version-aware DREAM3D reader; config-driven generic HDF5 reader |
| Two builds drifting apart | Desktop embeds the identical web build; no desktop-only viewer code |

**Open questions**

- [x] Project name: **microGRASP** (repository, Python package and CLI: `micrograsp`), decided 2026-12-16
- [x] Raw files: converted only by the Python core (CLI, desktop app or `micrograsp serve`), never in the browser; see ADR 0001.
- [x] Gallery for v0.1: generated Microstructures only (Neper, DREAM3D, DAMASK). Experimental maps are added later, once permission is given, with their licence recorded in the Bundle metadata.
- [x] Interface language: English only in v1, with all on-screen text in one strings file so Dutch can be added later.

**Test and gallery data**

- Synthetic, generated by scripts in `gallery/`: Neper equiaxed and elongated grains (`neper -T -n 500`), DREAM3D synthetic builder (single phase and dual phase), DAMASK Voronoi grid (`damask.GeomGrid.from_Voronoi_tessellation`) with random and rolling textures
- Experimental: one 3D EBSD and one nf-HEDM/DCT map that you share later
- Small cut-downs (≤ 64³) of each format go in `examples/` for CI