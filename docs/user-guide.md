# microGRASP user guide

microGRASP shows 3D grain maps of metals and lets you turn, pick apart and slice them with your hands
in front of a webcam, for talks, outreach and teaching. This guide covers getting a Microstructure
on screen, converting raw files, building a Gallery for a talk, and what each supported format
needs. For the Gestures, print the [gesture card](../web/public/gesture-card.html) (the web app
serves it as `gesture-card.html`), or press **H** in the web app for the tutorial.

## The words used here

- A **Microstructure** is one 3D grain map, such as one DREAM.3D file or one Neper tessellation.
- A **Grain** is one connected region of one crystal orientation in it.
- A **Bundle** is the ready-to-view package that microGRASP converts a Microstructure into. The web
  app only ever opens Bundles; the conversion happens in Python, on your computer.
- A **Gallery** is an ordered set of Bundles you step through during a talk.
- A **Mode** (Navigate, Pick or Slice) decides what your hand Gestures do.

## Getting started

1. Open the web app: `pnpm dev` in `web/` from a checkout (see the README), or the desktop app.
   With no Bundle named, it opens the curated Gallery of example Microstructures.
2. Allow the camera when the browser asks. Without a camera the mouse and keys still work.
3. Go through the tutorial: press **H** or the **Tutorial (H)** button at top left, then Enter or →
   for the next step, ← to go back, Esc to skip. The hands and the other keys keep working while it
   is open, so you can try each Gesture as you read about it.
4. Stand within about 2 m of the camera. Only hands that look big enough count (at most two), so
   people further back do not take over; an ignored hand is marked with a grey dot and the reason.

## Loading a Microstructure

There are four ways to open one:

- **Drop a Bundle** folder, or a `.zip` of it, on the page.
- **Link to a Bundle**: `?bundle=<url of the Bundle folder>` opens it as the page loads.
- **Drop a raw file** (such as a `.dream3d` file) on the page while the local helper runs:

  ```sh
  uv run micrograsp serve
  ```

  The helper converts the file on your computer (on 127.0.0.1:8737) and caches the Bundle, so a
  file opened before appears at once. It only answers the microGRASP web app itself (pages on
  http://localhost or http://127.0.0.1); other web sites you
  have open cannot send it files. Without the helper, the page says how to convert the file.
- **The desktop app** (Linux and Windows) runs the helper itself, so raw files dragged into its
  window are converted and shown. See the README for installing it.

The line at the bottom left says what is open, or why something could not be opened.

## Converting raw files

Convert one or many raw files into Bundles; each Bundle is written beside its file as
`<name>.bundle`:

```sh
uv run micrograsp convert scan.dream3d
uv run micrograsp convert talk/*.dream3d
uv run micrograsp convert scan.h5 --mapping lab.mapping.toml
```

`micrograsp info <file or Bundle>` prints the grain count, size, phases and any scaling down,
without converting.

**Scaling down.** A Microstructure of more than about 200³ voxels is shrunk by a whole-number
factor to fit that size, so meshing, the Bundle and the viewer stay fast enough for a live demo.
Grains left with fewer than 8 voxels are dropped. `convert` and `info` say when this happens, and
the Bundle records it.

## The Gallery

A Gallery is a folder of Bundles stepped through in name order. To build one for a talk:

```sh
uv run micrograsp convert talk/*.dream3d
uv run micrograsp gallery talk
```

This writes `talk/gallery.json`. Serve the folder and open the web app with
`?gallery=<url of gallery.json>`. Step through the Gallery with the → and ← keys, or with a quick
sideways sweep of an open palm in Navigate Mode (to your right for the next Microstructure, to your
left for the previous one). The next Microstructure is loaded in the background, so it appears at
once. The camera angle, colouring and Mode carry over; the selection, Explode, Pull-out and Slice
plane start afresh.

Name the Bundles so they sort in the order you want to show them (`01-rolled`, `02-annealed`, ...).

## Using the viewer

The viewer fills the screen and the rest floats over it: the Mode badge at top centre (with any
camera message under it), the tutorial at top left, the legend and IPF key at top right, the
Selected Grain's info card at bottom right, and what is open at bottom left. Your hands are drawn
over the whole view.

The Mode badge at the top shows the Mode in its colour: Navigate (blue), Pick (amber) or Slice
(magenta). Make a V-sign, or press **V**, for the next Mode; switching puts the Microstructure back
together (Explode and Pull-out go back to zero) but keeps the Selected Grain, the Slice plane, the
camera and the colour mode. The [gesture card](../web/public/gesture-card.html)
lists every Gesture; in short:

- **Navigate**: move an open palm to orbit, turn it to spin, spread or close two open palms to zoom,
  sweep an open palm sideways to step through the Gallery.
- **Pick**: point at a Grain to highlight it, pinch to select it and show its info card (phase,
  Euler angles, volume, equivalent diameter, neighbours, and where its orientation falls on the IPF
  key), pinch and drag to pull it out, spread two open palms to Explode the Grains. A pinch over the
  background leaves the Selected Grain selected; hold up the little finger alone (thumb and the
  other fingers curled) to deselect it, which also puts it back in its place.
- **Slice**: raise or lower an open palm to move the Slice plane, tilt it to turn the plane to the
  next sample axis. The Cap shows the Grains where the plane passes, like an EBSD map.
- **In every Mode**: hold a fist to freeze the view, make a fist twice quickly (within 0.7 s) to reset
  the camera, and give a thumbs up for a snapshot.

With the mouse: drag to orbit, scroll to zoom, and in Pick Mode click a Grain to select it
(a click over the background keeps the selection).

Keys:

| Key | Does |
|---|---|
| C | Change the colouring: IPF X, IPF Y, IPF Z, Phase, Random. The legend at top right explains the colours. |
| S | Snapshot: a PNG at three times the screen's resolution with a transparent background, for slides. |
| V | Next Mode. |
| ← → | Previous or next Microstructure in the Gallery. |
| F | Freeze the view, as a held fist; F again lets it go. |
| I | Reset the camera to isometric, as a double fist. |
| E | Explode the Grains; E again puts them back. |
| P | Pull the Selected Grain out (up, by the Microstructure's radius); P again puts it back. |
| ↑ ↓ | Move the Slice plane along its normal (a horizontal one through the centre to start with). |
| T | Turn the Slice plane to the next sample axis: Z, X, Y, then Z again. |
| H | Tutorial. |
| R | Rehearsal: record your hands; R again saves the recording as a file. |
| M | While rehearsing, mark a misfire (a Gesture that did the wrong thing). |

A rehearsal recording lets a developer replay your hands and see why a Gesture misfired; attach it
to an issue.

## Supported formats

| Format | Files | Read by |
|---|---|---|
| DREAM.3D 6.x | `.dream3d` | its suffix |
| Neper raster | `.tesr` | its suffix |
| Neper tessellation | `.tess` | its suffix |
| DAMASK grid geometry | `.vti` with `material.yaml` beside it | its suffix |
| DAMASK result (DADF5) | `.hdf5` | its suffix |
| Lab HDF5 voxel maps (nf-HEDM, DCT, ...) | any HDF5 file | `--mapping <file>` |

All orientations are converted to one convention (ADR 0002), so IPF colours agree across formats.

### DREAM.3D (`.dream3d`)

DREAM.3D 6.x files (SIMPL, file version 7.0) with an image geometry. microGRASP reads the cell
array `FeatureIds`, the feature arrays `EulerAngles` and `Phases`, and the ensemble array
`CrystalStructures`; a file missing one of them is refused with its name. A phase whose crystal
structure is Unknown is refused, as its IPF colours would be undefined.

### Neper (`.tesr`, `.tess`)

Files written by Neper 4.x, 3D only.

- Neper has no units: its lengths are read as µm.
- Orientations are read in the descriptor and convention named in the file's `*ori` section, which
  must say `:active` or `:passive`. A file without orientations is refused.
- All Grains are put in phase 1, with the symmetry named by `*crysym` (a crystal system such as
  `cubic`, or a Laue group symbol); a file without one is refused.
- A `.tess` tessellation is turned into voxels first, about 16³ voxels per Grain, never more than the
  size limit above.

### DAMASK (`.vti`, `.hdf5`)

- **Grid geometry (`.vti`)**: needs the `material.yaml` beside it, which holds the orientations.
- **Result file (`.hdf5`, DADF5)**: a file written by `DAMASK_grid`. Only the geometry and
  `material.yaml` stored in its `/setup` group are read, so it shows the starting Microstructure,
  not a deformed state. Any other `.hdf5` file is refused; a lab HDF5 file needs a mapping file.

DAMASK lengths are in metres and are shown in µm. A Grain is a face-connected region of one
material entry, as several Grains may share an entry; a Grain that wraps around the periodic box
becomes two.

### Lab HDF5 voxel maps

nf-HEDM, DCT and other lab voxel maps differ from lab to lab, so they are read through a small
mapping file that names the datasets, the orientation convention, the voxel spacing and the Laue
groups. One mapping file serves every scan with the same layout. See
[hdf5-mapping.md](hdf5-mapping.md) for the keys and an example.

## When something goes wrong

- **"Hand tracking could not start"** or **"Camera access was refused"**: allow the camera for the
  page and reload; the mouse works meanwhile.
- **A hand is ignored**: the grey dot's tag says why; step closer ("too far"), or keep to two hands
  ("3rd hand").
- **A Gesture fires by mistake**: hold a fist to freeze the view while you move your hands away.
  Record a rehearsal (R, M at each misfire, R to save) and attach it to an issue.
- **A raw file will not open**: run `micrograsp serve`, or convert the file and drop the Bundle.
  `micrograsp info <file>` shows what microGRASP reads from it, or why it cannot.
- **"This Bundle has format version ..."**: the Bundle is newer than the viewer; update microGRASP,
  or convert the file again with this version.
