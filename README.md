# microGRASP

> [!WARNING]
> **Early preview, under active development.** microGRASP is not released yet: features, file
> formats and gestures may change without notice, and you may run into bugs. Try it, and please
> tell us what works and what doesn't by opening an
> [issue](https://github.com/nhgowtham/microGRASP/issues).

Hand-gesture viewer for 3D grain microstructures of metals.

**Website:** <https://nhgowtham.github.io/microGRASP/>. **Try it in your browser:**
<https://nhgowtham.github.io/microGRASP/app/> (Chrome or Edge, with a
webcam for hand tracking; mouse and keyboard work too). Hand tracking runs entirely in your
browser: no video leaves your computer.

Print the [gesture card](web/public/gesture-card.html) for the Gestures of each Mode.

## Python core

The `micrograsp` package lives in `python/micrograsp` and is managed with [uv](https://docs.astral.sh/uv/).

```sh
uv sync
uv run micrograsp --version
uv run pytest
uv run ruff check . && uv run ruff format --check .
uv run pyright
```

Convert a raw file into a Bundle with `uv run micrograsp convert <file>`. Lab HDF5 voxel maps (nf-HEDM, DCT, ...) need a mapping file naming their datasets: `micrograsp convert scan.h5 --mapping lab.mapping.toml`; see the example in `examples/hdf5/`.
Serial-section 3D EBSD (a folder of Oxford `.ctf` or EDAX `.ang` slices, ordered by name, or a Bruker h5ebsd file holding one scan per slice) is reconstructed with DREAM.3D 6.5: `micrograsp convert slices/ --spacing 0.25` (the distance between slices in µm; `--threshold`, the misorientation separating Grains, defaults to 5°). It needs DREAM.3D 6.5's `PipelineRunner` on `PATH` or named by `PIPELINE_RUNNER` (DREAM.3D 6.5 is at https://dream3d.bluequartz.net/Download/). EMsoft h5ebsd files are refused: DREAM.3D 6.5 cannot read them.
`convert` takes many files at once (`micrograsp convert talk/*.dream3d`). `micrograsp info <file or Bundle>` prints the grain count, size, phases and any scaling down, and `micrograsp gallery <folder>` lists the folder's Bundles, in name order, in a `gallery.json`.

## Web app

The viewer lives in `web/` (pnpm, Vite, TypeScript strict, vitest).

```sh
cd web
pnpm install
pnpm dev
pnpm lint && pnpm test && pnpm build
```

The web app opens on the Import page, which shows a Gallery as a carousel: move it with the left
and right arrow keys, a swipe of an open hand or a click, and open the centred Microstructure on
the Visualize page with Enter, a click or an open palm pushed toward the camera. The Back
button, Esc or a thumb swipe left returns to the Import page. Without
`?gallery=<url of gallery.json>`, the carousel shows the curated Gallery in `web/public/gallery/`.
To view your own Microstructure, convert it and drop the Bundle folder (or a .zip of it) on the
page, or link to it with `?bundle=<url>`, which opens it on the Visualize page directly. Drag to
orbit, scroll to zoom.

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
app itself may use the helper: pages on http://localhost or
http://127.0.0.1 at any port (`pnpm dev`, `pnpm preview`). Requests from any other web page are
refused, so other sites you have open cannot send it files.

```sh
uv run micrograsp serve
```

The hand model (MediaPipe's `hand_landmarker.task`, Apache 2.0) ships with the web app, so hand
tracking needs no internet: `pnpm dev` and `pnpm build` fetch it once into `web/models/` and check
its hash (`pnpm fetch-model`).

## Desktop app (Linux and Windows)

Download the Windows installer or the Linux archive from the
[latest release](https://github.com/nhgowtham/microGRASP/releases/latest), or build it yourself as below.

The desktop app shows the same web app in a window (pywebview with Qt WebEngine on Linux and
WebView2 on Windows, so the webcam and WebGL2 work) and runs the local helper itself, so raw files
dragged into the window are converted and shown. It serves the page on `http://127.0.0.1` at a free port; the helper takes 127.0.0.1:8737,
so close any running `micrograsp serve` first. From a checkout:

```sh
(cd web && pnpm build)
uv sync --extra desktop
uv run micrograsp desktop --web-app web/dist
```

Build the Linux package (a folder with the app and Qt, about 1.2 GB unpacked) with:

```sh
desktop/build-linux.sh
```

It writes `build/desktop/microGRASP-<version>-linux-<arch>.tar.gz`. Unpack it anywhere and run
`microGRASP/microGRASP`, or `microGRASP/install.sh` to add it to the desktop menu. The same program
also runs the command line: `microGRASP/microGRASP convert scan.dream3d`. On X11, Qt needs the
system's xcb-cursor library (`sudo apt install libxcb-cursor0` on Debian and Ubuntu); Wayland
sessions need nothing extra.

On Windows, build the installer in PowerShell 7 with [Inno Setup 6](https://jrsoftware.org/isinfo.php)
installed:

```powershell
desktop\build-windows.ps1
```

It writes `build\desktop\microGRASP-<version>-windows-x64-setup.exe`, which installs for the
current user (no admin) with a Start menu entry; the `Windows` workflow builds the same installer
in CI. The window needs the Microsoft Edge WebView2 Runtime, which comes with Windows 10 and 11
(the app says where to get it if it is missing). WebView2 asks before giving the page the webcam. The
installed app has no console, so for the command line use `uv run micrograsp` from a checkout.

## License

microGRASP is released under the [MIT License](LICENSE). The web app ships Google's MediaPipe hand
landmark model and runtime (`@mediapipe/tasks-vision`), which are under the Apache License 2.0.
