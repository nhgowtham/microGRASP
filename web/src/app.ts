import {
  BUNDLE_FILE_NAMES,
  BundleError,
  loadBundleFromFiles,
  loadBundleFromUrl,
  type Bundle,
  type MeshChoice,
} from "./bundle";
import { createCarousel } from "./carousel";
import { openGallery, uploadsGallery, type Gallery, type PendingEntry } from "./gallery";
import { TrackerError, type HandFrame } from "./hands";
import {
  H5EBSD_SUFFIXES,
  loadBundleFromHelper,
  reconstructOnHelper,
  SLICE_STACK,
  SLICE_SUFFIXES,
  type SliceStack,
} from "./helper";
import { createLegend } from "./legend";
import { createHud, type Hud } from "./hud";
import { createReconstructionForm } from "./reconstruction-form";
import { createRecorder, type Recorder } from "./rehearsal";
import type { Command, Mode } from "./commands";
import { createSession, selectedGrainIds, type Session, type TouchInput, type ViewPoint } from "./session";
import { strings } from "./strings";
import { LONG_PRESS_MS } from "./touch";
import { createTutorial } from "./tutorial";
import { createViewer, type FrameRenderer } from "./viewer";

// Not R, which is the Full reset.
const REHEARSAL_KEY = "k";
const MISFIRE_KEY = "m";
/** A snapshot is drawn at this many times the screen's resolution, sharp enough for a slide. */
const SNAPSHOT_SCALE = 3;
/**
 * Phones and tablets: touch is the primary input and the screen is small. They get each Bundle's
 * light mesh; a touch-screen laptop (whose primary pointer is fine) keeps the full one.
 */
const PHONE_OR_TABLET_QUERY = "(pointer: coarse) and (max-width: 1400px)";

export interface AppDependencies {
  /** Make the WebGL renderer that draws into canvas (the GPU boundary). */
  createRenderer(canvas: HTMLCanvasElement): FrameRenderer;
  /**
   * The page's query string; `?bundle=<url>` opens that Bundle on the Visualize page on start,
   * `?gallery=<url>` the Import page with the Gallery whose gallery.json is at url.
   */
  search: string;
  /** The Gallery the Import page shows when the query string names none, such as the site's own. */
  galleryUrl?: string;
  fetchFile?: typeof fetch;
  /**
   * Start the webcam hand tracker, which calls onFrame with each hand frame; rejects with a
   * TrackerError if it cannot start. Aborting signal stops it and turns the camera off. A PC starts
   * it at load; a phone or tablet only when its Use hand tracking toggle is turned on. Absent: no
   * hand tracking.
   */
  startTracker?(onFrame: (frame: HandFrame) => void, signal?: AbortSignal): Promise<void>;
  /** Save text as a file called name on the user's computer (a rehearsal recording). */
  saveFile?(name: string, text: string): void;
  /** Save a PNG snapshot called name on the user's computer. */
  savePicture?(name: string, png: Blob): void;
  /**
   * Open the device's share sheet (navigator.share); a phone or tablet shares its snapshots this
   * way where canShare says it can share them, and saves them with savePicture otherwise.
   */
  share?(data: ShareData): Promise<void>;
  /** Whether share can share data (navigator.canShare). */
  canShare?(data: ShareData): boolean;
  /** Evaluate a CSS media query for this device (window.matchMedia). Absent: a PC. */
  matchMedia?(query: string): { matches: boolean };
}

/** Where event is on element, as fractions of its width and height. */
function viewPoint(element: HTMLElement, event: PointerEvent): ViewPoint {
  const box = element.getBoundingClientRect();
  return {
    xRel: (event.clientX - box.left) / Math.max(box.width, 1),
    yRel: (event.clientY - box.top) / Math.max(box.height, 1),
  };
}

/**
 * Send the fingers on element to handleTouch as touch input, timed by the page's clock, with a
 * wait just after LONG_PRESS_MS after each finger goes down so a finger held still becomes a long-press.
 */
function touchInputFrom(element: HTMLElement, handleTouch: (input: TouchInput) => void): void {
  const at = (event: PointerEvent) => ({
    id: event.pointerId,
    timeMs: performance.now(),
    xPx: event.clientX,
    yPx: event.clientY,
    at: viewPoint(element, event),
  });
  const on = (type: string, send: (event: PointerEvent) => void): void =>
    element.addEventListener(type, (event) => {
      if (event instanceof PointerEvent && event.pointerType === "touch") {
        send(event);
      }
    });
  on("pointerdown", (event) => {
    handleTouch({ kind: "down", ...at(event) });
    // A little late, as a timer can fire a millisecond early by the page's clock.
    window.setTimeout(() => handleTouch({ kind: "wait", timeMs: performance.now() }), LONG_PRESS_MS + 20);
  });
  on("pointermove", (event) => handleTouch({ kind: "move", ...at(event) }));
  on("pointerup", (event) => handleTouch({ kind: "up", id: event.pointerId, timeMs: performance.now() }));
  on("pointercancel", (event) => handleTouch({ kind: "cancel", id: event.pointerId, timeMs: performance.now() }));
}

/**
 * Render microGRASP into `root`: the Import page, whose carousel shows the Gallery and the Bundles
 * dropped or picked this session, and the Visualize page, a canvas that shows the Microstructure
 * opened from it or linked.
 * `root.dataset.page` says which page is shown.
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
  const carousel = createCarousel((offset) => {
    if (offset === 0) {
      act({ type: "openMicrostructure" });
    } else {
      gallery?.step(offset).catch(() => undefined);
      showPage();
    }
  });
  const back = document.createElement("button");
  back.type = "button";
  back.className = "page-back";
  back.textContent = strings.pageBack;
  back.title = strings.pageBackTitle;
  back.addEventListener("click", () => act({ type: "pageBack" }));
  // A file input inside its label: a click on the label opens the browser's file chooser.
  const picker = document.createElement("input");
  picker.type = "file";
  picker.hidden = true;
  const upload = document.createElement("label");
  upload.className = "upload";
  upload.append(strings.uploadButton, picker);
  const reconstructionForm = createReconstructionForm((stack) => void reconstructUpload(stack));
  root.replaceChildren(heading, status, carousel.element, upload, reconstructionForm.element, canvas, back);

  let renderer: FrameRenderer;
  try {
    renderer = dependencies.createRenderer(canvas);
  } catch (error) {
    status.textContent = strings.webglUnavailable(String(error));
    return;
  }
  const query = new URLSearchParams(dependencies.search);
  const bundleUrl = query.get("bundle");
  const galleryUrl = query.get("gallery") ?? dependencies.galleryUrl ?? null;
  const viewer = createViewer(renderer);
  const session = createSession({
    grainAt: (point) => viewer.grainAt(point),
    radiusUm: () => viewer.radiusUm(),
    // A link to a Bundle opens it straight away; otherwise the app opens on the Import page.
    page: bundleUrl === null ? "import" : "visualize",
    canOpen: () => gallery?.entries[gallery.index]?.progress === undefined,
  });
  const legend = createLegend();
  const hud = createHud(legend.element);
  hud.showMode(session.view.mode);
  const tutorial = createTutorial();
  hud.place("top-left", tutorial.element);
  const resetButton = document.createElement("button");
  resetButton.type = "button";
  resetButton.className = "full-reset-button";
  resetButton.textContent = strings.fullResetButton;
  resetButton.addEventListener("click", () => session.run({ type: "fullReset" }));
  hud.place("top-left", resetButton);
  root.append(hud.element);
  let shown: Bundle | null = null;
  const rehearsal = createRehearsalMode(hud, dependencies.saveFile);
  const takeSnapshot = (command: Command): void => {
    if (command.type !== "snapshot") {
      return;
    }
    // A name that sorts by time and is safe on every file system.
    const name = `micrograsp-snapshot-${new Date().toISOString().replace(/[:.]/g, "-")}.png`;
    const size = [session.view, canvas.clientWidth, canvas.clientHeight, SNAPSHOT_SCALE] as const;
    const failed = (error: unknown): void => {
      status.textContent = strings.snapshotFailed(String(error));
    };
    const { share, canShare } = dependencies;
    const sharing = (picture: Blob): ShareData => ({ files: [new File([picture], name, { type: "image/png" })] });
    if (!phoneOrTablet || share === undefined || canShare?.(sharing(new Blob())) !== true) {
      // Encoded in the background, so a PC presenting with its hands never stalls for it.
      viewer.snapshot(...size).then((picture) => dependencies.savePicture?.(name, picture), failed);
      return;
    }
    // A phone or tablet that can share files: Safari opens the share sheet only within the tap that
    // asked for it, so the PNG is encoded now rather than awaited.
    let picture: Blob;
    try {
      picture = viewer.snapshotNow(...size);
    } catch (error) {
      failed(error);
      return;
    }
    share(sharing(picture)).catch((error: unknown) => {
      // Dismissing the share sheet is the user's choice, not a failure to save. Any other refusal
      // (a Shutter snapshot has no tap to share within) saves it instead.
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        dependencies.savePicture?.(name, picture);
      }
    });
  };
  let gallery: Gallery | null = null;
  // Decided once per device, so a rotated tablet keeps the mesh and buttons it started with.
  const phoneOrTablet = dependencies.matchMedia?.(PHONE_OR_TABLET_QUERY).matches === true;
  const meshChoice: MeshChoice = phoneOrTablet ? "light" : "full";
  const handTracking = createHandTracking(session, hud, dependencies.startTracker, rehearsal.record, followCommand);
  const touchButtons = phoneOrTablet ? createTouchButtons(act, handTracking) : null;
  if (touchButtons !== null) {
    // The page's layout for a touch screen keys off this, so a PC's layout stays as it is.
    root.dataset.touch = "";
    root.append(touchButtons.element);
    touchButtons.showMode(session.view.mode);
  }
  /** The Import page's status line while the Gallery loads, or why it could not. */
  let galleryStatus = galleryUrl === null ? strings.dropHint : strings.loading(galleryUrl);
  let galleryRequested = false;
  /**
   * The uploads of this session, in order, each as a way to add it to a Gallery (so they can join
   * one that opens later); a reload forgets them.
   */
  const uploads: ((target: Gallery) => void)[] = [];
  // Counts opens, so a slow load finishing after a newer one has started, or after going back to
  // the Import page, is not shown.
  let latestOpen = 0;

  /** Show the page the Session is on, with the Gallery in the carousel; open the Gallery once it is needed. */
  function showPage(): void {
    const page = session.view.page;
    root.dataset.page = page;
    carousel.element.hidden = page !== "import";
    upload.hidden = page !== "import";
    if (page !== "import") {
      reconstructionForm.element.hidden = true;
    }
    canvas.hidden = page !== "visualize";
    back.hidden = page !== "visualize";
    if (page !== "import") {
      return;
    }
    if (!galleryRequested && galleryUrl !== null) {
      galleryRequested = true;
      openGallery(galleryUrl, dependencies.fetchFile, meshChoice).then(
        (opened) => {
          // Uploads made while the Gallery loaded join it, the last one centred.
          uploads.forEach((join) => join(opened));
          gallery = opened;
          galleryStatus = strings.importHint;
          showPage();
        },
        (error: unknown) => {
          galleryStatus = error instanceof BundleError ? error.message : strings.bundleUnreadable(String(error));
          showPage();
        },
      );
    }
    status.textContent = galleryStatus;
    if (gallery !== null) {
      carousel.show(gallery.entries, gallery.index);
    }
  }

  /** Apply a Command from a click, as a key or a hand would. */
  function act(command: Command): void {
    session.run(command);
    followCommand(command);
  }

  async function open(name: string, load: () => Promise<Bundle>): Promise<void> {
    const thisOpen = (latestOpen += 1);
    status.textContent = strings.loading(name);
    try {
      const bundle = await load();
      if (thisOpen !== latestOpen) {
        return;
      }
      // A dropped, linked or converted Bundle starts clean, as a Gallery step does.
      session.showNewMicrostructure();
      viewer.show(bundle);
      legend.show(bundle, session.view.colourMode);
      shown = bundle;
      status.textContent = bundle.sourceFile;
    } catch (error) {
      if (thisOpen === latestOpen) {
        status.textContent =
          error instanceof BundleError ? error.message : strings.bundleUnreadable(String(error));
      }
    }
  }

  showPage();
  if (bundleUrl !== null) {
    void open(bundleUrl, () => loadBundleFromUrl(bundleUrl, dependencies.fetchFile, meshChoice));
  }

  /**
   * Add the Bundle in the dropped or picked files (a Bundle folder's files, a .zip, or a raw file
   * for the local helper to convert) to the carousel, centred on the Import page, to be opened like
   * the examples. EBSD slices instead get the form for their Reconstruction.
   */
  async function addUpload(dropped: Promise<DroppedFiles>): Promise<void> {
    status.textContent = strings.loading(strings.droppedBundle);
    try {
      const { folderName, files: uploaded } = await dropped;
      const slices = uploaded.filter(({ name }) => hasSuffix(name, SLICE_SUFFIXES));
      const [firstSlice] = slices;
      if (firstSlice !== undefined) {
        reconstructionForm.ask(folderName ?? stem(firstSlice.name), slices);
        showImportPage();
        return;
      }
      const [only] = uploaded;
      if (only === undefined || !isRawFile(uploaded)) {
        const bundle = await loadBundleFromFiles(uploaded, meshChoice);
        addToCarousel((target) => target.add(bundle));
        return;
      }
      // An h5ebsd file holds a whole slice stack; a .hdf5 one only the helper can recognise.
      const bundle = hasSuffix(only.name, H5EBSD_SUFFIXES)
        ? SLICE_STACK
        : await loadBundleFromHelper(only, dependencies.fetchFile);
      if (bundle === SLICE_STACK) {
        reconstructionForm.ask(stem(only.name), [only]);
        showImportPage();
        return;
      }
      addToCarousel((target) => target.add(bundle));
    } catch (error) {
      status.textContent =
        error instanceof BundleError ? error.message : strings.bundleUnreadable(String(error));
    }
  }

  /** Have the helper reconstruct a slice stack, its card in the carousel showing each step. */
  async function reconstructUpload(stack: SliceStack): Promise<void> {
    const card = addPendingUpload(stack.name, strings.reconstructionSending);
    try {
      const bundle = await reconstructOnHelper(
        stack,
        (step) => card.update(strings.reconstructionSteps[step]),
        dependencies.fetchFile,
      );
      card.done(bundle);
    } catch (error) {
      card.fail(error instanceof BundleError ? error.message : strings.bundleUnreadable(String(error)));
    }
  }

  /** Add an upload to the carousel (and any Gallery that opens later) and show it centred. */
  function addToCarousel(join: (target: Gallery) => void): void {
    uploads.push(join);
    gallery ??= uploadsGallery();
    join(gallery);
    galleryStatus = strings.importHint;
    showImportPage();
  }

  /**
   * Add an upload still being converted to the carousel; what it says follows whichever Gallery
   * it is in now, also after a Gallery that opens later takes it in.
   */
  function addPendingUpload(sourceFile: string, progress: string): PendingEntry {
    let entry: PendingEntry | null = null;
    let latest: (pending: PendingEntry) => void = () => undefined;
    addToCarousel((target) => {
      entry = target.addPending(sourceFile, progress);
      latest(entry);
    });
    const follow = (change: (pending: PendingEntry) => void): void => {
      latest = change;
      if (entry !== null) {
        change(entry);
      }
      showPage();
    };
    return {
      update: (now) => follow((pending) => pending.update(now)),
      fail: (reason) => follow((pending) => pending.fail(reason)),
      done: (bundle) => follow((pending) => pending.done(bundle)),
    };
  }

  function showImportPage(): void {
    if (session.view.page === "import") {
      showPage();
    } else {
      act({ type: "pageBack" });
    }
  }

  root.addEventListener("dragover", (event) => event.preventDefault());
  root.addEventListener("drop", (event) => {
    event.preventDefault();
    const items = event.dataTransfer?.items;
    if (items !== undefined) {
      // Entries must be taken while the drop event runs; the browser empties the list after.
      const entries = [...items].flatMap((item) => item.webkitGetAsEntry() ?? []);
      void addUpload(droppedFiles(entries));
    }
  });
  picker.addEventListener("change", () => {
    const picked = [...(picker.files ?? [])];
    // Cleared, so picking the same file again is a change too.
    picker.value = "";
    if (picked.length > 0) {
      void addUpload(Promise.resolve({ folderName: null, files: picked }));
    }
  });

  // Fingers are touch input, handled apart from the mouse (see touchInputFrom).
  canvas.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "touch") {
      return;
    }
    canvas.setPointerCapture(event.pointerId);
    session.handleMouse({ kind: "pointerDown", xPx: event.clientX, yPx: event.clientY, shift: event.shiftKey });
  });
  canvas.addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch") {
      return;
    }
    session.handleMouse({ kind: "pointerMove", xPx: event.clientX, yPx: event.clientY, at: viewPoint(canvas, event) });
  });
  canvas.addEventListener("pointerup", (event) => {
    if (event.pointerType !== "touch") {
      session.handleMouse({ kind: "pointerUp" });
    }
  });
  canvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      session.handleMouse({ kind: "wheel", deltaYPx: event.deltaY });
    },
    { passive: false },
  );

  /**
   * Do what a Command from a key, a click or a hand needs beyond the view state: save a snapshot,
   * update the legend, move the carousel, open its centred Microstructure or go back to the Import
   * page.
   * Returns whether it moved between or within the pages, so the key should do nothing else.
   */
  function followCommand(command: Command): boolean {
    takeSnapshot(command);
    const current = gallery;
    switch (command.type) {
      case "nextColourMode":
        if (shown !== null) {
          legend.show(shown, session.view.colourMode);
        }
        return false;
      case "nextMicrostructure":
      case "previousMicrostructure":
        // Moving loads the centred Bundle, so opening it shows it without a visible wait.
        current?.step(command.type === "nextMicrostructure" ? 1 : -1).catch(() => undefined);
        showPage();
        return true;
      case "openMicrostructure":
        // An upload still being converted, or that failed, is not opened (canOpen); its card says why.
        if (session.view.page !== "visualize") {
          return true;
        }
        showPage();
        if (current !== null) {
          // Asked for now, so the load is of the card centred now.
          const loading = current.current();
          void open(current.entries[current.index]?.sourceFile ?? "", () => loading);
        }
        return true;
      case "pageBack":
        latestOpen += 1;
        showPage();
        return true;
      default:
        return false;
    }
  }
  if (!phoneOrTablet) {
    handTracking?.start();
  }
  const handleTouch = (input: TouchInput): void => {
    session.handleTouch(input).forEach(followCommand);
  };
  // The view takes every touch; the carousel leaves vertical pans to the browser and takes the sideways swipes.
  canvas.style.touchAction = "none";
  carousel.element.style.touchAction = "pan-y";
  touchInputFrom(canvas, handleTouch);
  touchInputFrom(carousel.element, handleTouch);

  document.addEventListener("keydown", (event) => {
    // Leave shortcuts such as Ctrl+C to the browser, and keys in the form to its fields and buttons.
    const inForm = event.target instanceof Node && reconstructionForm.element.contains(event.target);
    if (event.ctrlKey || event.metaKey || event.altKey || inForm) {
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
    if (session.view.page === "visualize") {
      viewer.render(session.view, canvas.clientWidth, canvas.clientHeight);
    }
    hud.showMode(session.view.mode);
    touchButtons?.showMode(session.view.mode);
    hud.showGrain(shown, session.view.selectedGrainId, session.view.colourMode);
    hud.showGrainLabels(
      shown,
      selectedGrainIds(session.view).map((grainId) => ({ grainId, at: viewer.grainScreenPoint(grainId) })),
      session.view.colourMode,
    );
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

/**
 * The buttons a phone or tablet shows on the Visualize page in place of the Gestures and keys: a
 * three-way Mode switch, Snapshot, and Put back in Pick Mode. Each click is a Command for act.
 * (Back and Reset are on every device.)
 */
function createTouchButtons(
  act: (command: Command) => void,
  handTracking: HandTracking | null,
): {
  element: HTMLElement;
  showMode(mode: Mode): void;
} {
  const makeButton = (className: string, text: string, command: Command): HTMLButtonElement => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.textContent = text;
    button.addEventListener("click", () => act(command));
    return button;
  };
  const modes: readonly Mode[] = ["navigate", "pick", "slice"];
  const modeButtons = modes.map((mode) => {
    const button = makeButton("mode-switch-option", strings.modeNames[mode], { type: "setMode", mode });
    button.dataset.mode = mode;
    return button;
  });
  const modeSwitch = document.createElement("div");
  modeSwitch.className = "mode-switch";
  modeSwitch.setAttribute("role", "group");
  modeSwitch.setAttribute("aria-label", strings.modeSwitchLabel);
  modeSwitch.append(...modeButtons);
  const putBack = makeButton("put-back-button", strings.putBackButton, { type: "putBack" });
  const element = document.createElement("div");
  element.className = "touch-buttons";
  element.append(
    modeSwitch,
    makeButton("snapshot-button", strings.snapshotButton, { type: "snapshot" }),
    putBack,
  );
  if (handTracking !== null) {
    element.append(createHandTrackingToggle(handTracking));
  }
  return {
    element,
    showMode(mode) {
      modeButtons.forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.mode === mode)));
      putBack.hidden = mode !== "pick";
    },
  };
}

/** Whether dropped files are one raw Microstructure file, not a Bundle (a .zip or its files). */
/** Whether a file name ends with one of these (lower-case) suffixes, in any case. */
function hasSuffix(name: string, suffixes: readonly string[]): boolean {
  return suffixes.some((suffix) => name.toLowerCase().endsWith(suffix));
}

function isRawFile(files: readonly File[]): boolean {
  const [only] = files;
  const name = only?.name.toLowerCase() ?? "";
  return files.length === 1 && !name.endsWith(".zip") && !BUNDLE_FILE_NAMES.includes(name);
}

/** Hand tracking that can be started and stopped; the onFailure listener is told when it cannot start. */
interface HandTracking {
  start(): void;
  stop(): void;
  readonly running: boolean;
  onFailure(listener: () => void): void;
}

/**
 * Hand tracking that feeds hand frames to the Session and shows its Mode and hands, and says so if
 * it cannot start. Null when the device has no tracker.
 */
function createHandTracking(
  session: Session,
  hud: Hud,
  startTracker: AppDependencies["startTracker"],
  onFrame: (frame: HandFrame) => void,
  onCommand: (command: Command) => void,
): HandTracking | null {
  if (startTracker === undefined) {
    return null;
  }
  const cameraStatus = document.createElement("p");
  cameraStatus.className = "camera-status";
  cameraStatus.setAttribute("role", "alert");
  hud.place("top-centre", cameraStatus);
  let running: AbortController | null = null;
  let failureListener: () => void = () => undefined;
  const handle = (frame: HandFrame): void => {
    onFrame(frame);
    session.handleHands(frame).forEach(onCommand);
    hud.showMode(session.view.mode);
    hud.showModeCarousel(session.view.modeCarousel);
    hud.drawHands(session.view.hands);
    hud.showFullResetProgress(session.view.fullResetProgress);
  };
  return {
    get running() {
      return running !== null;
    },
    start() {
      if (running !== null) {
        return;
      }
      const controller = new AbortController();
      running = controller;
      cameraStatus.textContent = "";
      startTracker((frame) => {
        if (!controller.signal.aborted) {
          handle(frame);
        }
      }, controller.signal).catch((error: unknown) => {
        if (running === controller) {
          running = null;
          cameraStatus.textContent = trackerMessage(error);
          failureListener();
        }
      });
    },
    stop() {
      if (running === null) {
        return;
      }
      running.abort();
      running = null;
      // No hands from now on: a Gesture held when tracking stopped ends, and the overlay clears.
      handle({ timeMs: performance.now(), imageAspect: 1, hands: [] });
    },
    onFailure(listener) {
      failureListener = listener;
    },
  };
}

/** The Use hand tracking toggle of a phone or tablet: a pressed button while tracking runs. */
function createHandTrackingToggle(handTracking: HandTracking): HTMLButtonElement {
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "hand-tracking-toggle";
  toggle.textContent = strings.handTrackingToggle;
  const show = (): void => toggle.setAttribute("aria-pressed", String(handTracking.running));
  toggle.addEventListener("click", () => {
    if (handTracking.running) {
      handTracking.stop();
    } else {
      handTracking.start();
    }
    show();
  });
  handTracking.onFailure(show);
  show();
  return toggle;
}

/**
 * Rehearsal mode: K starts recording hand frames and K again saves them to a file; M marks a
 * misfire while recording. A status line says what is happening.
 */
function createRehearsalMode(
  hud: Hud,
  saveFile: AppDependencies["saveFile"],
): { record(frame: HandFrame): void; handleKey(key: string): boolean } {
  const status = document.createElement("p");
  status.className = "rehearsal-status";
  status.setAttribute("role", "status");
  hud.place("bottom-right", status);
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

/** Dropped or picked files, and the name of the folder they were dropped in, if one was. */
interface DroppedFiles {
  readonly folderName: string | null;
  readonly files: File[];
}

/** The files among dropped entries, and the folder's name when a single folder was dropped. */
async function droppedFiles(entries: FileSystemEntry[]): Promise<DroppedFiles> {
  const [only] = entries;
  const folderName = entries.length === 1 && only?.isDirectory === true ? only.name : null;
  return { folderName, files: await filesIn(entries) };
}

/** The file name without its extension. */
function stem(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return dot > 0 ? fileName.slice(0, dot) : fileName;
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
