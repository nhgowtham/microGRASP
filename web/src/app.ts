import { BUNDLE_FILE_NAMES, BundleError, loadBundleFromFiles, loadBundleFromUrl, type Bundle } from "./bundle";
import { openGallery, type Gallery } from "./gallery";
import { TrackerError, type HandFrame } from "./hands";
import { loadBundleFromHelper } from "./helper";
import { createLegend } from "./legend";
import { createHud, type Hud } from "./hud";
import { createRecorder, type Recorder } from "./rehearsal";
import { createSession, type Command, type Session } from "./session";
import { strings } from "./strings";
import { createTutorial } from "./tutorial";
import { createViewer, type FrameRenderer } from "./viewer";

const REHEARSAL_KEY = "r";
const MISFIRE_KEY = "m";
/** The storage key that records that the tutorial has been finished or skipped. */
const TUTORIAL_SEEN_KEY = "micrograsp.tutorialSeen";
/** A snapshot is drawn at this many times the screen's resolution, sharp enough for a slide. */
const SNAPSHOT_SCALE = 3;

export interface AppDependencies {
  /** Make the WebGL renderer that draws into canvas (the GPU boundary). */
  createRenderer(canvas: HTMLCanvasElement): FrameRenderer;
  /**
   * The page's query string; `?bundle=<url>` opens that Bundle on start, `?gallery=<url>` the
   * Gallery whose gallery.json is at url.
   */
  search: string;
  /** The Gallery opened when the query string names no Bundle or Gallery, such as the site's own. */
  galleryUrl?: string;
  fetchFile?: typeof fetch;
  /**
   * Start the webcam hand tracker, which calls onFrame with each hand frame; rejects with a
   * TrackerError if it cannot start. Absent: no hand tracking.
   */
  startTracker?(onFrame: (frame: HandFrame) => void): Promise<void>;
  /** Save text as a file called name on the user's computer (a rehearsal recording). */
  saveFile?(name: string, text: string): void;
  /** Save a PNG snapshot called name on the user's computer. */
  savePicture?(name: string, png: Blob): void;
  /**
   * Where the page remembers that the tutorial has been seen, such as localStorage; the tutorial
   * starts by itself while it has not. Absent: it starts only when asked for.
   */
  storage?: Pick<Storage, "getItem" | "setItem">;
}

/**
 * Render the microGRASP page into `root`: a canvas that shows a dropped or linked Bundle, or the
 * Microstructures of a linked Gallery, stepped through with the arrow keys or swipes.
 */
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
  const viewer = createViewer(renderer);
  const session = createSession({
    grainAt: (point) => viewer.grainAt(point),
    radiusUm: () => viewer.radiusUm(),
  });
  const legend = createLegend();
  const hud = createHud(legend.element);
  hud.showMode(session.view.mode);
  const { storage } = dependencies;
  const tutorial = createTutorial(() => storage?.setItem(TUTORIAL_SEEN_KEY, "yes"));
  hud.element.append(tutorial.element);
  if (storage !== undefined && storage.getItem(TUTORIAL_SEEN_KEY) === null) {
    tutorial.start();
  }
  root.append(hud.element);
  let shown: Bundle | null = null;
  const rehearsal = createRehearsalMode(root, dependencies.saveFile);
  const takeSnapshot = (command: Command): void => {
    if (command.type !== "snapshot") {
      return;
    }
    const png = viewer.snapshot(session.view, canvas.clientWidth, canvas.clientHeight, SNAPSHOT_SCALE);
    // A name that sorts by time and is safe on every file system.
    const name = `micrograsp-snapshot-${new Date().toISOString().replace(/[:.]/g, "-")}.png`;
    png.then(
      (picture) => dependencies.savePicture?.(name, picture),
      (error: unknown) => {
        status.textContent = strings.snapshotFailed(String(error));
      },
    );
  };
  let gallery: Gallery | null = null;
  // Counts opens, so a slow load finishing after a newer one has started is not shown.
  let latestOpen = 0;

  async function open(name: string, load: () => Promise<Bundle>): Promise<void> {
    const thisOpen = (latestOpen += 1);
    status.textContent = strings.loading(name);
    try {
      const bundle = await load();
      if (thisOpen !== latestOpen) {
        return;
      }
      viewer.show(bundle);
      legend.show(bundle, session.view.colourMode);
      shown = bundle;
      status.textContent =
        gallery === null
          ? bundle.sourceFile
          : strings.galleryPosition(bundle.sourceFile, gallery.index + 1, gallery.size);
    } catch (error) {
      if (thisOpen === latestOpen) {
        status.textContent =
          error instanceof BundleError ? error.message : strings.bundleUnreadable(String(error));
      }
    }
  }

  const query = new URLSearchParams(dependencies.search);
  const bundleUrl = query.get("bundle");
  const galleryUrl =
    query.get("gallery") ?? (bundleUrl === null ? (dependencies.galleryUrl ?? null) : null);
  if (galleryUrl !== null) {
    void open(galleryUrl, async () => {
      gallery = await openGallery(galleryUrl, dependencies.fetchFile);
      return gallery.current();
    });
  } else if (bundleUrl !== null) {
    void open(bundleUrl, () => loadBundleFromUrl(bundleUrl, dependencies.fetchFile));
  }

  root.addEventListener("dragover", (event) => event.preventDefault());
  root.addEventListener("drop", (event) => {
    event.preventDefault();
    const items = event.dataTransfer?.items;
    if (items !== undefined) {
      // Entries must be taken while the drop event runs; the browser empties the list after.
      const entries = [...items].flatMap((item) => item.webkitGetAsEntry() ?? []);
      gallery = null;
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
    const box = canvas.getBoundingClientRect();
    const at = {
      xRel: (event.clientX - box.left) / Math.max(box.width, 1),
      yRel: (event.clientY - box.top) / Math.max(box.height, 1),
    };
    session.handleMouse({ kind: "pointerMove", xPx: event.clientX, yPx: event.clientY, at });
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

  /**
   * Do what a Command from a key or a hand needs beyond the view state: save a snapshot, update
   * the legend, step through the Gallery. Returns whether it stepped through the Gallery.
   */
  function followCommand(command: Command): boolean {
    takeSnapshot(command);
    const current = gallery;
    if (command.type === "nextColourMode" && shown !== null) {
      legend.show(shown, session.view.colourMode);
    } else if (command.type === "nextMicrostructure" && current !== null) {
      void open(strings.nextMicrostructure, () => current.step(1));
      return true;
    } else if (command.type === "previousMicrostructure" && current !== null) {
      void open(strings.previousMicrostructure, () => current.step(-1));
      return true;
    }
    return false;
  }
  startHandTracking(root, session, hud, dependencies.startTracker, rehearsal.record, followCommand);

  document.addEventListener("keydown", (event) => {
    // Leave shortcuts such as Ctrl+C to the browser.
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    // Letter keys work with Caps Lock or Shift; named keys such as ArrowRight stay as they are.
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    // The tutorial takes its keys first, so the arrow keys step it rather than the Gallery.
    if (tutorial.handleKey(key)) {
      event.preventDefault();
      return;
    }
    if (rehearsal.handleKey(key)) {
      return;
    }
    for (const command of session.handleKey({ key })) {
      if (followCommand(command)) {
        event.preventDefault();
      }
    }
  });

  let lastFrameMs: number | null = null;
  const frame = (nowMs: number): void => {
    session.tick(lastFrameMs === null ? 0 : (nowMs - lastFrameMs) / 1000);
    lastFrameMs = nowMs;
    viewer.render(session.view, canvas.clientWidth, canvas.clientHeight);
    hud.showMode(session.view.mode);
    hud.showGrain(shown, session.view.selectedGrainId, session.view.colourMode);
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

/**
 * Feed hand frames to the Session and show its Mode and hands; say so if tracking cannot start.
 */
function startHandTracking(
  root: HTMLElement,
  session: Session,
  hud: Hud,
  startTracker: AppDependencies["startTracker"],
  onFrame: (frame: HandFrame) => void,
  onCommand: (command: Command) => void,
): void {
  if (startTracker === undefined) {
    return;
  }
  const cameraStatus = document.createElement("p");
  cameraStatus.className = "camera-status";
  cameraStatus.setAttribute("role", "alert");
  root.append(cameraStatus);
  startTracker((frame) => {
    onFrame(frame);
    session.handleHands(frame).forEach(onCommand);
    hud.showMode(session.view.mode);
    hud.drawHands(session.view.hands);
  }).catch((error: unknown) => {
    cameraStatus.textContent = trackerMessage(error);
  });
}

/**
 * Rehearsal mode: R starts recording hand frames and R again saves them to a file; M marks a
 * misfire while recording. A status line says what is happening.
 */
function createRehearsalMode(
  root: HTMLElement,
  saveFile: AppDependencies["saveFile"],
): { record(frame: HandFrame): void; handleKey(key: string): boolean } {
  const status = document.createElement("p");
  status.className = "rehearsal-status";
  status.setAttribute("role", "status");
  root.append(status);
  let recorder: Recorder | null = null;
  const showRecording = (active: Recorder): void => {
    status.textContent = strings.rehearsalRecording(active.misfireCount);
  };

  return {
    record(frame) {
      recorder?.record(frame);
    },
    handleKey(key) {
      if (key === REHEARSAL_KEY) {
        if (recorder === null) {
          recorder = createRecorder();
          showRecording(recorder);
        } else {
          // A name that sorts by time and is safe on every file system.
          const name = `micrograsp-rehearsal-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
          saveFile?.(name, recorder.toFile());
          recorder = null;
          status.textContent = strings.rehearsalSaved(name);
        }
        return true;
      }
      if (key === MISFIRE_KEY && recorder !== null) {
        recorder.markMisfire();
        showRecording(recorder);
        return true;
      }
      return false;
    },
  };
}

function trackerMessage(error: unknown): string {
  if (!(error instanceof TrackerError)) {
    return strings.trackerFailed(String(error));
  }
  switch (error.failure) {
    case "cameraRefused":
      return strings.cameraRefused;
    case "noCamera":
      return strings.noCamera;
    case "trackerFailed":
      return strings.trackerFailed(error.detail);
  }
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
