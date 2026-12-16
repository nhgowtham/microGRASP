# Raw files become Bundles in the Python core; the browser never reads raw formats

Hand-gesture control only feels right with low input-to-render lag, so all heavy work (parsing, meshing, colouring) happens once in the Python core, and the viewer only ever loads Bundles. Raw files still open from the UI: the desktop app converts a dropped file with its built-in core, and the web app does the same through a local `micrograsp serve` helper. Converted Bundles are cached by the source file's hash, so reopening a file is instant.

## Considered Options

- **Pyodide (the Python core inside the browser)**: rejected. Tens of seconds per Microstructure, a large download, and VTK's surface nets is not available.
- **h5wasm plus a mesher written in JavaScript**: rejected. It duplicates every reader and the mesher in a second language.
