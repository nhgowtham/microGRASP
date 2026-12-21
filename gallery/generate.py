"""Regenerate the curated Gallery that the web app is published with, in one command.

From the repository root:

    uv run python gallery/generate.py

Each recipe below generates one synthetic Microstructure in a temporary folder, converts it to a
Bundle in web/public/gallery/ (recording the recipe in the Bundle's metadata.generated_by), and
the folder's gallery.json is rewritten. Then redraw the carousel's thumbnails, as the DREAM.3D
ones change: from web/, `node scripts/make-gallery-thumbnails.mjs` (its header says what it
needs). The generators are external tools, found on PATH or through these environment variables:

    NEPER            neper (tested with Neper 4.10.1, conda-forge `neper=4.10.1`)
    PIPELINE_RUNNER  DREAM.3D 6.5's PipelineRunner (SIMPL 1.2.828)
    DAMASK_PYTHON    a Python with the damask package (tested with DAMASK 3.0.1)

Neper and DAMASK runs are seeded, so they repeat exactly with the same tool versions.
DREAM.3D's synthetic builder takes no seed: each run gives a new Microstructure with the same
statistics, so its two Bundles change on every regeneration.

The DREAM.3D pipelines in gallery/dream3d/ are copies of DREAM.3D 6.5's prebuilt
"(01) Single Cubic Phase Equiaxed" and "(04) Two Phase Cubic Hexagonal Particles Equiaxed"
pipelines (DREAM.3D, BSD-style licence, https://github.com/BlueQuartzSoftware/DREAM3D),
cut down to 40x40x40 voxels of 1 µm and writing to a relative output file.
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path

from micrograsp.convert import convert
from micrograsp.gallery import write_gallery

HERE = Path(__file__).parent
OUTPUT = HERE.parent / "web" / "public" / "gallery"


@dataclass(frozen=True)
class Recipe:
    """How to generate one Gallery entry: run commands in an empty folder, convert raw_file."""

    bundle_name: str
    tool: str  # key into TOOLS
    # The first word of each command is a TOOLS key; later words naming a file in gallery/ are
    # copied into the work folder and passed as that copy.
    commands: list[list[str]]
    raw_file: str
    seed: int | None


# Voxel grids of 40³ and 100–150 Grains keep each Bundle near 1 MB, so the Gallery stays small;
# their meshes are within the light budget, so each Bundle's one scene.glb is its light mesh too.
NEPER_RASTER = ["-format", "tesr", "-tesrsize", "40:40:40", "-oridescriptor", "euler-bunge:active"]
RECIPES = [
    Recipe(
        "01_neper_equiaxed",
        "neper",
        [
            ["neper", "-T", "-n", "120", "-id", "1", "-crysym", "cubic",
             "-domain", "cube(40,40,40)", "-o", "neper_equiaxed_n120"],
            ["neper", "-T", "-loadtess", "neper_equiaxed_n120.tess", *NEPER_RASTER,
             "-o", "neper_equiaxed_n120"],
        ],
        "neper_equiaxed_n120.tesr",
        seed=1,
    ),
    Recipe(
        "02_neper_elongated",
        "neper",
        # Voronoi cells in a domain 3x wider in y and z, squeezed back to a cube: Grains 3x
        # longer along x than across.
        [
            ["neper", "-T", "-n", "120", "-id", "1", "-crysym", "cubic",
             "-domain", "cube(40,120,120)", "-transform", "scale(1,0.333333333,0.333333333)",
             "-o", "neper_elongated_n120"],
            ["neper", "-T", "-loadtess", "neper_elongated_n120.tess", *NEPER_RASTER,
             "-o", "neper_elongated_n120"],
        ],
        "neper_elongated_n120.tesr",
        seed=1,
    ),
    Recipe(
        "03_dream3d_single_phase",
        "PipelineRunner",
        [["PipelineRunner", "-p", "dream3d/single_phase.pipeline.json"]],
        "dream3d_single_phase.dream3d",
        seed=None,
    ),
    Recipe(
        "04_dream3d_dual_phase",
        "PipelineRunner",
        [["PipelineRunner", "-p", "dream3d/dual_phase.pipeline.json"]],
        "dream3d_dual_phase.dream3d",
        seed=None,
    ),
    Recipe(
        "05_damask_voronoi_random",
        "python",
        [["python", "damask_voronoi.py", "random", "40", "120", "7",
          "damask_voronoi_random.vti"]],
        "damask_voronoi_random.vti",
        seed=7,
    ),
    Recipe(
        "06_damask_voronoi_rolling",
        "python",
        [["python", "damask_voronoi.py", "rolling", "40", "120", "7",
          "damask_voronoi_rolling.vti"]],
        "damask_voronoi_rolling.vti",
        seed=7,
    ),
]  # fmt: skip

# Command word -> (environment variable naming the executable, its default).
TOOLS = {
    "neper": ("NEPER", "neper"),
    "PipelineRunner": ("PIPELINE_RUNNER", "PipelineRunner"),
    "python": ("DAMASK_PYTHON", "python3"),
}


def main() -> None:
    """Generate every recipe's Microstructure, convert it into OUTPUT and write gallery.json."""
    executables = {word: find_tool(word) for word in TOOLS}
    tool_names = {
        "neper": f"Neper {tool_version(executables['neper'], '--version')}",
        "PipelineRunner": "DREAM.3D PipelineRunner "
        + tool_version(executables["PipelineRunner"], "--version"),
        "python": "DAMASK "
        + tool_version(executables["python"], "-c", "import damask; print(damask.__version__)"),
    }
    for old in OUTPUT.glob("*.bundle"):
        shutil.rmtree(old)
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for recipe in RECIPES:
        with tempfile.TemporaryDirectory() as work_name:
            work = Path(work_name)
            for command in recipe.commands:
                print("$", " ".join(command), flush=True)
                result = subprocess.run(
                    [executables[command[0]], *(stage(word, work) for word in command[1:])],
                    cwd=work,
                    capture_output=True,
                    text=True,
                )
                if result.returncode != 0:
                    sys.exit(
                        f"gallery/generate.py: {command[0]} failed:\n{result.stdout}{result.stderr}"
                    )
            convert(
                work / recipe.raw_file,
                OUTPUT / f"{recipe.bundle_name}.bundle",
                generated_by={
                    "tool": tool_names[recipe.tool],
                    "commands": [" ".join(command) for command in recipe.commands],
                    "seed": recipe.seed,
                    "recipe": "gallery/generate.py",
                },
            )
        print(f"Wrote {recipe.bundle_name}.bundle", flush=True)
    write_gallery(OUTPUT)
    print(f"Wrote {OUTPUT / 'gallery.json'} with {len(RECIPES)} Bundles")


def stage(word: str, work: Path) -> str:
    """A command word as passed to the tool: files from gallery/ are copied into work first.

    PipelineRunner reads its output file name relative to DREAM.3D's install folder, so a
    staged pipeline gets an absolute OutputFile inside work.
    """
    if not (HERE / word).is_file():
        return word
    staged = work / Path(word).name
    shutil.copy(HERE / word, staged)
    if word.endswith(".pipeline.json"):
        pipeline = json.loads(staged.read_text())
        writer = pipeline[str(pipeline["PipelineBuilder"]["Number_Filters"] - 1)]
        writer["OutputFile"] = str(work / writer["OutputFile"])
        staged.write_text(json.dumps(pipeline, indent=1))
    return str(staged)


def find_tool(word: str) -> str:
    """The executable for a command word, from its environment variable or PATH."""
    variable, default = TOOLS[word]
    executable = shutil.which(os.environ.get(variable, default))
    if executable is None:
        sys.exit(f"gallery/generate.py: {default} not found; put it on PATH or set {variable}")
    return executable


def tool_version(executable: str, *arguments: str) -> str:
    """The last word a tool prints when asked for its version."""
    result = subprocess.run([executable, *arguments], capture_output=True, text=True, check=True)
    return (result.stdout + result.stderr).split()[-1]


if __name__ == "__main__":
    main()
