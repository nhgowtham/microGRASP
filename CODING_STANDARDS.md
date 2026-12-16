# Coding standards: microGRASP

Read during code review. Applies to the Python core (`python/micrograsp`) and the web app (`web/`).
Adapted from `~/graph_esa/CODING_STANDARDS.md` and mattpocock/skills (codebase-design, tdd, code-review, prototype). This file stands alone: it does not inherit from the graph_esa copy.

Use the terms in `GLOSSARY.md` in code, docs and tickets.

## Scope and design

- **No speculative generality.** No option, flag, argument, base class or plugin hook for a need the current task doesn't have. Add it when the second use arrives.
- **One adapter is not a seam.** Don't add an abstract interface or registry until two real implementations exist. (The readers are the exception the plan already justifies: four formats, one GrainMap.)
- **Deep modules.** Prefer a small interface hiding a lot of behaviour. Deletion test: if deleting a function or class just moves its one line into the caller, it shouldn't exist.
- **Fix the root cause** where the invariant belongs, not with a guard at the call site. Don't duplicate a check that the owning module already enforces.
- **Accept dependencies, don't create them.** Pass data, file handles, clocks and RNGs in; return results rather than mutating global state.
- **Heavy work stays in Python.** The browser only loads Bundles (ADR 0001). No raw-format parsing or meshing in `web/`.
- A design choice that is hard to reverse, surprising, and the result of a real trade-off gets an ADR in `docs/adr/`.
- Code copied from another repo keeps its licence header and source link. Methods taken from a paper name it (author, year, DOI) in the module docstring.

## Testing

- Test behaviour through the public interface (the function or module a caller uses), not private helpers or internal call order.
- Mock only at system boundaries: filesystem, network, time, randomness, GPU, webcam and MediaPipe. Don't mock your own modules.
- The gesture engine is tested by replaying recorded hand data through it and checking which Commands come out. Recordings live in `tests/fixtures/hands/`.
- Every bug fix comes with a test that failed before the fix.
- Prefer small, fast tests: Microstructures of 64³ voxels or less from `examples/`, short hand recordings, CPU only.
- Orientation conventions are pinned by tests: each reader round-trips a known orientation, and IPF colours match MTEX/orix reference values.

## Prototypes

A prototype is **throwaway code that answers one design question**. Use one before building when the answer is unclear on paper, for example "does the Mode and Pose state machine feel right?" or "which HUD layout reads best on a projector?".

- **State the question first**, at the top of the prototype, in plain words.
- **Pick the shape from the question.**
  - *Logic or state* ("does this feel right?"): one self-contained HTML file, double-click to open, with free-play buttons, the full state shown after every click, and tabs of guided scenarios that cover the happy path, an awkward edge case and something that should be impossible. The logic sits in one pure module (a reducer, state machine or plain functions) with no DOM access, so it can be lifted into the real code.
  - *UI* ("what should this look like?"): about 3 (at most 5) structurally different variants on the real page, switched with `?variant=` and a floating switcher bar that is hidden in production builds.
- **Throwaway from day one.** Name it so it is obviously a prototype (`prototype` in the path or filename), place it next to the code it is for, and make it start with one command.
- **No persistence, no tests, no polish, no abstractions.** State lives in memory. The point is to learn fast.
- **Capture it when done.** Fold the validated decision into the real code, written properly with tests. Commit the prototype itself to a throwaway branch (`prototype/<name>`), not to `main`, and link that branch and the verdict from the ticket it informed.
- Never promote prototype code straight into `main`.

## Python style

- Public functions and methods have type hints. Array arguments and returns note their shape and dtype in the docstring, e.g. `ids: (Z, Y, X) int32`, `quats: (N, 4) float64`.
- Use `pathlib.Path`. Paths come from CLI arguments or the caller; no absolute paths (`/home/...`) in library code.
- Docstrings: one line saying what the function does. Comments only for a non-obvious *why*: an invariant, a paper equation, a workaround.
- Names say what a value holds, including units or frame where it matters (`spacing_um`, `angle_rad`, `quat_sample_to_crystal`).

## TypeScript style

- `strict` mode on; no `any` and no non-null assertions (`!`) without a comment saying why it is safe.
- Same naming rule as Python, in camelCase: `spacingUm`, `angleRad`, `pinchDistanceNorm`.
- Pure logic (gesture engine, Mode state machine, Command mapping) has no DOM or three.js imports, so it can be tested with recorded hand data alone.
- Units and coordinate frames are named at every boundary between MediaPipe (normalised image coordinates), the screen (pixels) and the scene (µm).
