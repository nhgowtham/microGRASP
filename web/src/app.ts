import { BUNDLE_FILE_NAMES, BundleError, loadBundleFromFiles, loadBundleFromUrl, type Bundle } from "./bundle";
import { loadBundleFromHelper } from "./helper";
import { createLegend } from "./legend";
import { createSession } from "./session";
import { strings } from "./strings";
import { createViewer, type FrameRenderer } from "./viewer";

export interface AppDependencies {
  /** Make the WebGL renderer that draws into canvas (the GPU boundary). */
  createRenderer(canvas: HTMLCanvasElement): FrameRenderer;
  /** The page's query string; `?bundle=<url>` opens that Bundle on start. */
  search: string;
  fetchFile?: typeof fetch;
}

/** Render the microGRASP page into `root`: a canvas that shows a dropped or linked Bundle. */
export function mountApp(root: HTMLElement, dependencies: AppDependencies): void {
  const heading = document.createElement("h1");
  heading.textContent = strings.appName;
  const status = document.createElement("p");
  status.className = "status";
  status.setAttribute("role", "status");
  status.textContent = strings.dropHint;
  const canvas = document.createElement("canvas");
  canvas.className = "viewer";
  root.replaceChildren(heading, status, canvas);

  let renderer: FrameRenderer;
  try {
    renderer = dependencies.createRenderer(canvas);
  } catch (error) {
    status.textContent = strings.webglUnavailable(String(error));
    return;
  }
  const session = createSession();
  const viewer = createViewer(renderer);
  const legend = createLegend();
  root.append(legend.element);
  let shown: Bundle | null = null;

  async function open(name: string, load: () => Promise<Bundle>): Promise<void> {
    status.textContent = strings.loading(name);
    try {
      const bundle = await load();
      viewer.show(bundle);
      legend.show(bundle, session.view.colourMode);
      shown = bundle;
      status.textContent = bundle.sourceFile;
    } catch (error) {
      status.textContent =
        error instanceof BundleError ? error.message : strings.bundleUnreadable(String(error));
    }
  }

  const bundleUrl = new URLSearchParams(dependencies.search).get("bundle");
  if (bundleUrl !== null) {
    void open(bundleUrl, () => loadBundleFromUrl(bundleUrl, dependencies.fetchFile));
  }

  root.addEventListener("dragover", (event) => event.preventDefault());
  root.addEventListener("drop", (event) => {
    event.preventDefault();
    const items = event.dataTransfer?.items;
    if (items !== undefined) {
      // Entries must be taken while the drop event runs; the browser empties the list after.
      const entries = [...items].flatMap((item) => item.webkitGetAsEntry() ?? []);
      void open(strings.droppedBundle, async () => {
        const files = await filesIn(entries);
        const [only] = files;
        return only !== undefined && isRawFile(files)
          ? loadBundleFromHelper(only, dependencies.fetchFile)
          : loadBundleFromFiles(files);
      });
    }
  });

  canvas.addEventListener("pointerdown", (event) => {
    canvas.setPointerCapture(event.pointerId);
    session.handleMouse({ kind: "pointerDown", xPx: event.clientX, yPx: event.clientY });
  });
  canvas.addEventListener("pointermove", (event) => {
    session.handleMouse({ kind: "pointerMove", xPx: event.clientX, yPx: event.clientY });
  });
  canvas.addEventListener("pointerup", () => session.handleMouse({ kind: "pointerUp" }));
  canvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      session.handleMouse({ kind: "wheel", deltaYPx: event.deltaY });
    },
    { passive: false },
  );

  document.addEventListener("keydown", (event) => {
    // Leave shortcuts such as Ctrl+C to the browser.
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    if (session.handleKey({ key: event.key.toLowerCase() }).length > 0 && shown !== null) {
      legend.show(shown, session.view.colourMode);
    }
  });

  let lastFrameMs: number | null = null;
  const frame = (nowMs: number): void => {
    session.tick(lastFrameMs === null ? 0 : (nowMs - lastFrameMs) / 1000);
    lastFrameMs = nowMs;
    viewer.render(session.view, canvas.clientWidth, canvas.clientHeight);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

/** Whether dropped files are one raw Microstructure file, not a Bundle (a .zip or its files). */
function isRawFile(files: readonly File[]): boolean {
  const [only] = files;
  const name = only?.name.toLowerCase() ?? "";
  return files.length === 1 && !name.endsWith(".zip") && !BUNDLE_FILE_NAMES.includes(name);
}

/** The files among dropped entries, looking one level into dropped folders (a Bundle folder). */
async function filesIn(entries: FileSystemEntry[]): Promise<File[]> {
  const files = await Promise.all(
    entries.map(async (entry) => {
      if (entry.isFile) {
        return [await fileOf(entry as FileSystemFileEntry)];
      }
      const children = await childrenOf(entry as FileSystemDirectoryEntry);
      return Promise.all(
        children.filter((child) => child.isFile).map((child) => fileOf(child as FileSystemFileEntry)),
      );
    }),
  );
  return files.flat();
}

function fileOf(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => entry.file(resolve, reject));
}

async function childrenOf(folder: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = folder.createReader();
  const children: FileSystemEntry[] = [];
  // readEntries returns a folder in batches; an empty batch means the end.
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
      reader.readEntries(resolve, reject),
    );
    if (batch.length === 0) {
      return children;
    }
    children.push(...batch);
  }
}
