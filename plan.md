# microGRASP — Hand-Gesture 3D Microstructure Viewer: Plan

*As of 2026-12-06*

## Goal and scope

microGRASP (Gesture-driven Rendering And Slicing of Polycrystals) is an open-source, MIT-licensed viewer for 3D grain microstructures of metals that you control with hand gestures through a webcam. It works like [Atomic Hand](https://atomic-hand.schoung.com/) ([source](https://github.com/s-choung/atomic-hand)), but it reads voxel and tessellation grain maps instead of atoms.

Decisions so far:

| Topic | Decision |
| --- | --- |
| Inputs in v1 | DREAM3D .dream3d, Neper .tess/.tesr, DAMASK .vti + material.yaml / DADF5 .hdf5, nf-HEDM / DCT / 3D EBSD voxel maps |
| Platforms | Web and desktop from day one |
| v1 interactions | Rotate, zoom, slice; pick a grain and explode grains apart; swipe between microstructures; snapshot |
| Main audience | Talks, outreach and teaching |
| Target size | Up to about 200³ voxels and about 5,000 grains per microstructure, which is enough for live demos |
| Out of v1 | CPFEM field colouring, grain-boundary character views, grain-graph overlay, time series |

The file readers and the common data model should be shared with the planned microstructure-to-graph tool. Both tools parse the same four formats into grain IDs, orientations and adjacency.

## Architecture

The plan has one Python core, one web front end and two thin builds, so "web and desktop from day one" does not mean writing the viewer twice. Heavy work happens offline in Python: parsing, meshing and colouring. The front end only loads a compact scene bundle.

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
    BE --> B[(Scene bundle<br/>.glb + grains.json + ids.bin)]
    subgraph WEB[Web app: TypeScript, three.js, MediaPipe Tasks]
        L[Loader<br/>bundles, gallery,<br/>drag and drop] --> V[Viewer<br/>grains as one mesh<br/>slice, pick, explode]
        V --> G[Gesture engine<br/>poses, modes,<br/>smoothing]
        G --> U[UI and HUD<br/>mode badge, hand overlay,<br/>grain card]
    end
    B --> L
    CAM[Webcam<br/>21 landmarks/hand] --> G
    FB[Fallback input<br/>mouse, keys, clicker] --> U
    WB[Web build<br/>static site, no install] -.packages.- WEB
    DB[Desktop build<br/>pywebview + core] -.packages.- WEB
```

- **Python core** (`micrograsp`): reads the raw files, builds a common grain model and writes a scene bundle. It runs as a CLI (`micrograsp convert sample.dream3d`) and inside the desktop build.
- **Web app**: one TypeScript codebase containing the viewer, gesture engine and HUD. Deployed as a static site, it opens prebuilt bundles and a curated gallery.
- **Desktop build**: a [pywebview](https://pywebview.flowz.dev/) window running the same web app, plus the local Python core. That lets users drag in raw .dream3d/.tess/.hdf5 files, which are converted on the spot. A later version adds offline high-quality renders, the way Atomic Hand uses OVITO's ray tracer.
- **Alternative considered**: a fully Python desktop app (PyVista + MediaPipe Python). It would render big volumes well, but the gesture and UI logic would exist twice. Rejected for v1.

## Data ingestion

Each reader turns one format into the same in-memory grain model. Everything downstream depends only on that model.

**Common grain model** (`GrainMap`):

- `ids`: int32 voxel array of grain IDs (0 = matrix/void), with `spacing` and `origin` in µm
- `orientations`: one unit quaternion per grain, stored in a single documented convention (DAMASK's P = −1 is the obvious choice), plus `phases` and per-phase crystal symmetry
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

## Preprocessing and the scene bundle

Grains are meshed once, offline, with label-aware surface nets. Every boundary triangle then knows the two grains it separates, which is the base for later grain-boundary views.

1. **Crop and downsample** to the target size (≤ about 200³ voxels) and drop grains below a minimum voxel count, which is configurable.
2. **Extract surfaces** with VTK's `vtkSurfaceNets3D`, which meshes all labels in one pass and outputs shared boundary patches tagged with the label pair. Fallback: per-grain marching cubes in scikit-image, which is slower but simple.
3. **Smooth and decimate**: windowed-sinc smoothing, then quadric decimation to an overall budget of about 1–2 million triangles so a laptop holds 60 fps.
4. **Colour**: IPF colour per grain (choosable reference direction), plus a phase colour and a random colour for contrast.
5. **Export the bundle**:
    - `scene.glb`: one mesh per grain with grain ID in `extras`, compressed with meshopt
    - `grains.json`: the per-grain table (ID, phase, quaternion, Euler angles, volume, diameter, centroid, neighbours, colours) plus source metadata such as file, voxel size and convention
    - `ids.bin`: the uint16 grain-ID volume, zstd-compressed (about 1–2 MB at 200³), used for solid cross-sections on the slice plane

A bundle is a plain folder or a .zip, so the web build can open it from a URL, a gallery or drag and drop.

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
| Two hands pull apart or push together | Pick | Explode all grains radially, or reassemble |
| Flat palm, raise or lower | Slice | Move the clipping plane along its normal |
| Flat palm, tilt | Slice | Rotate the plane normal; snaps to X, Y, Z |
| V-sign (any mode) | All | Next mode: Navigate → Pick → Slice |
| Fist (any mode) | All | Pause tracking or freeze the view |
| Thumbs up (any mode) | All | Save a transparent PNG at 2–4× resolution |

The engine has four layers:

1. **Tracking**: MediaPipe Hand Landmarker (Tasks Vision, same model in JS and Python), 2 hands, 21 landmarks each, run on the GPU.
2. **Pose classification**: static poses (fist, open palm, point, thumbs up, V) come from finger-extension angles and pinch distance normalised by palm size. MediaPipe's Gesture Recognizer is a cross-check.
3. **Dynamics**: One Euro filtering on landmarks, velocity thresholds for swipes, dwell times (about 150 ms) and hysteresis before a pose counts, and a short cooldown after mode switches.
4. **Action mapping**: a config table (JSON) from pose plus mode to viewer commands, so a teacher can remap gestures without touching code.

Mouse, keyboard and a presentation clicker map to the same commands, so a talk survives bad lighting.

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

One monorepo under `nhgowtham/micrograsp`, MIT licence, with CI on GitHub Actions (pytest, vitest, web build deployed to GitHub Pages).

```
micrograsp/
├── python/micrograsp/
│   ├── io/            dream3d.py, neper.py, damask.py, hdf5_generic.py
│   ├── model.py       GrainMap, per-grain table, neighbours
│   ├── orient.py      conventions, IPF colours (orix)
│   ├── mesh.py        surface nets, smoothing, decimation
│   ├── bundle.py      GLB + grains.json + ids.bin writer
│   ├── cli.py         micrograsp convert / info / gallery
│   └── server.py      local API used by the desktop build
├── web/               Vite + TypeScript
│   └── src/  gestures/  viewer/  ui/  loaders/  config/gestures.json
├── desktop/           pywebview launcher, installers (macOS first)
├── gallery/           curated demo bundles + generation scripts
├── examples/          small raw files for each format (tests)
├── docs/              user guide, gesture card, format notes
└── tests/
```

`python/micrograsp/io` and `model.py` are written so the microstructure-to-graph tool can import them, or so they can later move into a shared package.

## Roadmap

The build order goes data first, then gestures, then the new interactions, then breadth. The tool is demo-able after M1 and complete for v1 at M2. Durations are left open until your available time is known.

| Phase | Scope | Gate |
| --- | --- | --- |
| M0 Foundations | repo, CI, grain model; DREAM3D reader; surface nets; bundle export; mouse-only viewer | DREAM3D sample renders |
| M1 Gestures | MediaPipe tracking; navigate mode; HUD and hand overlay; swipe gallery; snapshot | Parity with Atomic Hand |
| **M2 Pick and slice** (first full v1 demo) | pick mode and grain card; explode and pull-out; slice mode with solid caps; mode switching; gesture config | Live demo to the group |
| M3 All formats | Neper reader; DAMASK reader; HEDM/DCT/EBSD config reader; desktop build; CLI batch convert | All four formats load and render |
| M4 Release | curated gallery; tutorial overlay; docs and gesture card; GitHub Pages deploy; Windows/Linux check | v0.1 tagged and announced |

M0 uses DREAM3D only, so the whole pipeline from file to bundle to viewer works end to end before more readers are added.

## Risks, open questions and test data

| Risk | Mitigation |
| --- | --- |
| False triggers on stage (lighting, people behind the speaker, nervous hands) | Modes, dwell times, fist-to-pause, always-on mode HUD, clicker fallback; rehearsal mode that logs misfires |
| Frame rate drops on big grain counts | Triangle budget at export, `BatchedMesh`, level of detail for interior grains, cap of about 5,000 grains in v1 |
| Wrong colours from orientation conventions | One internal convention, round-trip unit tests per reader, comparison with MTEX/orix IPF maps |
| Format drift (DREAM3D 6 vs NX, lab-specific HDF5) | Version-aware DREAM3D reader; config-driven generic HDF5 reader |
| Two builds drifting apart | Desktop embeds the identical web build; no desktop-only viewer code |

**Open questions**

- [x] Project name: **microGRASP** (repository, Python package and CLI: `micrograsp`), decided 2026-12-16
- [ ] Should the web build also convert raw files in the browser (h5wasm + a JS mesher, or Pyodide)? Or is bundle-only fine for v1, with raw files going through the desktop build or CLI?
- [ ] Which experimental datasets can go in the public gallery (licence and permission), for example your own nf-HEDM/DCT maps or AFRL challenge data?
- [ ] Do outreach events need a second UI language, for example Dutch?

**Test and gallery data**

- Synthetic, generated by scripts in `gallery/`: Neper equiaxed and elongated grains (`neper -T -n 500`), DREAM3D synthetic builder (single phase and dual phase), DAMASK Voronoi grid (`damask.GeomGrid.from_Voronoi_tessellation`) with random and rolling textures
- Experimental: one 3D EBSD and one nf-HEDM/DCT map that you share later
- Small cut-downs (≤ 64³) of each format go in `examples/` for CI