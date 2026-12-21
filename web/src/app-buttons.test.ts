/// <reference types="node" />
// App seam: the on-screen buttons of a phone or tablet. The device is faked at its matchMedia
// adapter; no WebGL (the renderer draws nothing) and no layout (the view is given its size).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { mountApp, type AppDependencies } from "./app";
import { TrackerError, type HandFrame } from "./hands";
import { parseRecording } from "./rehearsal";
import vSignCycle from "../../tests/fixtures/hands/mode-v-sign-cycle.json?raw";

// jsdom gives modules an http: import.meta.url, so the fixture is found from web/, where vitest runs.
const FIXTURE_DIR = resolve("../tests/fixtures/bundles/synthetic_cubic_24x20x16.bundle") + "/";

const silentRenderer: AppDependencies["createRenderer"] = () => ({
  setSize: () => undefined,
  render: () => undefined,
  getPixelRatio: () => 1,
  setPixelRatio: () => undefined,
  setClearAlpha: () => undefined,
  toPng: () => Promise.resolve(new Blob([], { type: "image/png" })),
  toPngNow: () => new Blob([], { type: "image/png" }),
});

/** Every file is the fixture Bundle's. */
const bundleFetch: typeof fetch = (input) => {
  const url = String(input);
  const name = url.slice(url.lastIndexOf("/") + 1);
  return Promise.resolve(new Response(new Uint8Array(readFileSync(FIXTURE_DIR + name))));
};

const phone: AppDependencies["matchMedia"] = (query) => ({ matches: query.includes("pointer: coarse") });
const pc: AppDependencies["matchMedia"] = () => ({ matches: false });

/** The fixture Microstructure open on the Visualize page of a device; pictures saved go to saved. */
async function openOn(
  matchMedia: AppDependencies["matchMedia"],
  more: Partial<AppDependencies> = {},
): Promise<{ root: HTMLElement; canvas: HTMLCanvasElement; saved: string[] }> {
  const root = document.createElement("div");
  document.body.append(root);
  const saved: string[] = [];
  mountApp(root, {
    createRenderer: silentRenderer,
    search: "?bundle=talk/cubic.bundle",
    fetchFile: bundleFetch,
    matchMedia,
    savePicture: (name) => saved.push(name),
    ...more,
  });
  await expect.poll(() => root.querySelector(".status")?.textContent).toMatch(/dream3d/);
  const canvas = root.querySelector("canvas");
  if (canvas === null) {
    throw new Error("no canvas");
  }
  // jsdom lays nothing out: give the canvas the size a page would, so the viewer can ray-cast.
  Object.defineProperties(canvas, { clientWidth: { value: 800 }, clientHeight: { value: 600 } });
  canvas.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 0, width: 800, height: 600 });
  return { root, canvas, saved };
}

const button = (root: HTMLElement, selector: string): HTMLButtonElement => {
  const found = root.querySelector<HTMLButtonElement>(selector);
  if (found === null) {
    throw new Error(`no ${selector}`);
  }
  return found;
};
const modeShown = (root: HTMLElement) => root.querySelector(".mode-badge .mode-name")?.textContent;
const pressedMode = (root: HTMLElement) =>
  root.querySelector<HTMLElement>(".mode-switch button[aria-pressed=true]")?.dataset.mode;
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
const finger = (type: string, xPx: number, yPx: number): PointerEvent =>
  new PointerEvent(type, { pointerType: "touch", pointerId: 1, clientX: xPx, clientY: yPx, bubbles: true });


/** Put the app's style sheet in the document: jsdom lays nothing out but does cascade display. */
function withStyleSheet(): HTMLStyleElement {
  const style = document.createElement("style");
  style.textContent = readFileSync(resolve("src/style.css"), "utf8");
  document.head.append(style);
  return style;
}

/** Whether element and every element around it are displayed, by the style sheet's display rules. */
function shown(element: Element | null): boolean {
  return element === null || (getComputedStyle(element).display !== "none" && shown(element.parentElement));
}

describe("the buttons of a phone or tablet", () => {
  it("switch the Mode three ways, and show the Mode switched to however it was switched", async () => {
    const { root } = await openOn(phone);

    button(root, ".mode-switch button[data-mode=slice]").click();
    await expect.poll(() => modeShown(root)).toBe("Slice");
    expect(pressedMode(root)).toBe("slice");
    button(root, ".mode-switch button[data-mode=pick]").click();
    await expect.poll(() => modeShown(root)).toBe("Pick");
    // The V key steps on to Slice; the switch follows.
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "v" }));
    await expect.poll(() => pressedMode(root)).toBe("slice");
    button(root, ".mode-switch button[data-mode=navigate]").click();
    await expect.poll(() => modeShown(root)).toBe("Navigate");
    root.remove();
  });

  it("save a Snapshot", async () => {
    const { root, saved } = await openOn(phone);

    button(root, "button.snapshot-button").click();

    await expect.poll(() => saved.length).toBe(1);
    expect(saved[0]).toMatch(/^micrograsp-snapshot-.*\.png$/);
    root.remove();
  });

  it("share a Snapshot's PNG through the share sheet where the device can share files", async () => {
    const shared: File[] = [];
    const { root, saved } = await openOn(phone, {
      canShare: (data) => (data.files ?? []).every((file) => file.type === "image/png"),
      share: (data) => {
        shared.push(...(data.files ?? []));
        return Promise.resolve();
      },
    });

    button(root, "button.snapshot-button").click();

    await expect.poll(() => shared.length).toBe(1);
    expect(shared[0]?.name).toMatch(/^micrograsp-snapshot-.*\.png$/);
    expect(saved).toEqual([]);
    root.remove();
  });

  it("hides the Import page's file chooser on the Visualize page, over the buttons", async () => {
    const style = withStyleSheet();
    const { root } = await openOn(phone);

    expect(root.dataset.page).toBe("visualize");
    expect(shown(root.querySelector(".upload"))).toBe(false);
    root.remove();
    style.remove();
  });

  it("opens the share sheet within the tap, before anything is awaited, as Safari requires", async () => {
    const shared: File[] = [];
    const { root } = await openOn(phone, {
      canShare: () => true,
      share: (data) => {
        shared.push(...(data.files ?? []));
        return Promise.resolve();
      },
    });

    button(root, "button.snapshot-button").click();

    expect(shared).toHaveLength(1);
    root.remove();
  });

  it("download a Snapshot where the device cannot share files, or the share fails", async () => {
    const cannotShare = await openOn(phone, { canShare: () => false, share: () => Promise.resolve() });
    button(cannotShare.root, "button.snapshot-button").click();
    await expect.poll(() => cannotShare.saved.length).toBe(1);
    cannotShare.root.remove();

    const failing = await openOn(phone, {
      canShare: () => true,
      share: () => Promise.reject(new DOMException("no share target", "NotAllowedError")),
    });
    button(failing.root, "button.snapshot-button").click();
    await expect.poll(() => failing.saved.length).toBe(1);
    failing.root.remove();
  });

  it("save nothing when the share sheet is dismissed", async () => {
    let asked = 0;
    const { root, saved } = await openOn(phone, {
      canShare: () => true,
      share: () => {
        asked += 1;
        return Promise.reject(new DOMException("dismissed", "AbortError"));
      },
    });

    button(root, "button.snapshot-button").click();

    await expect.poll(() => asked).toBe(1);
    await nextFrame();
    expect(saved).toEqual([]);
    root.remove();
  });

  it("put back the Grain tapped, with a Put back button shown only in Pick Mode", async () => {
    const { root, canvas } = await openOn(phone);
    const putBack = button(root, "button.put-back-button");
    const title = (): string => root.querySelector(".grain-card h2")?.textContent ?? "";
    await nextFrame();
    expect(putBack.hidden).toBe(true);

    button(root, ".mode-switch button[data-mode=pick]").click();
    await expect.poll(() => putBack.hidden).toBe(false);
    canvas.dispatchEvent(finger("pointerdown", 400, 300));
    canvas.dispatchEvent(finger("pointerup", 400, 300));
    await expect.poll(title).toMatch(/^Grain \d+$/);
    putBack.click();

    await expect.poll(title).toBe("");
    root.remove();
  });

  it("go back to the Import page and do a Full reset", async () => {
    const { root } = await openOn(phone);
    button(root, ".mode-switch button[data-mode=pick]").click();

    button(root, "button.full-reset-button").click();
    await expect.poll(() => modeShown(root)).toBe("Navigate");
    button(root, "button.page-back").click();

    expect(root.dataset.page).toBe("import");
    root.remove();
  });
});

/** A fake tracker adapter: whether it was started, and a way to send it hand frames. */
function fakeTracker(): { startTracker: AppDependencies["startTracker"]; started: () => number; emit(frame: HandFrame): void } {
  let starts = 0;
  let onFrame: (frame: HandFrame) => void = () => undefined;
  return {
    startTracker: (emit) => {
      starts += 1;
      onFrame = emit;
      return Promise.resolve();
    },
    started: () => starts,
    emit: (frame) => onFrame(frame),
  };
}

describe("hand tracking on a phone or tablet", () => {
  it("can be turned on from the Import page, where the Visualize page's buttons are hidden", () => {
    const style = withStyleSheet();
    const tracker = fakeTracker();
    const root = document.createElement("div");
    document.body.append(root);
    mountApp(root, { createRenderer: silentRenderer, search: "", matchMedia: phone, startTracker: tracker.startTracker });

    expect(root.dataset.page).toBe("import");
    expect(shown(root.querySelector(".snapshot-button"))).toBe(false);
    expect(shown(root.querySelector(".mode-switch"))).toBe(false);
    const toggle = button(root, "button.hand-tracking-toggle");
    expect(shown(toggle)).toBe(true);
    toggle.click();
    expect(tracker.started()).toBe(1);
    root.remove();
    style.remove();
  });

  it("is off until the Use hand tracking toggle turns it on, then the Gestures work", async () => {
    const tracker = fakeTracker();
    const { root } = await openOn(phone, { startTracker: tracker.startTracker });
    const toggle = button(root, "button.hand-tracking-toggle");
    expect(tracker.started()).toBe(0);
    expect(toggle.getAttribute("aria-pressed")).toBe("false");

    toggle.click();

    expect(tracker.started()).toBe(1);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    // mode-v-sign-cycle.json: a V-sign sliding to Pick, dropped at 1300 ms.
    parseRecording(vSignCycle)
      .frames.filter(({ timeMs }) => timeMs < 2000)
      .forEach(tracker.emit);
    await expect.poll(() => pressedMode(root)).toBe("pick");
    root.remove();
  });

  it("stops the tracker when the toggle is turned off again", async () => {
    let signal: AbortSignal | undefined;
    const { root } = await openOn(phone, {
      startTracker: (_onFrame, given) => {
        signal = given;
        return Promise.resolve();
      },
    });
    const toggle = button(root, "button.hand-tracking-toggle");

    toggle.click();
    expect(signal?.aborted).toBe(false);
    toggle.click();

    expect(signal?.aborted).toBe(true);
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    root.remove();
  });

  it("turns the toggle off again and says why when the camera is refused", async () => {
    const { root } = await openOn(phone, {
      startTracker: () => Promise.reject(new TrackerError("cameraRefused")),
    });
    const toggle = button(root, "button.hand-tracking-toggle");

    toggle.click();

    await expect.poll(() => toggle.getAttribute("aria-pressed")).toBe("false");
    expect(root.querySelector(".camera-status")?.textContent).not.toBe("");
    root.remove();
  });
});

describe("a PC", () => {
  it("downloads a Snapshot even where it could share it", async () => {
    let asked = 0;
    const { root, saved } = await openOn(pc, {
      canShare: () => true,
      share: () => {
        asked += 1;
        return Promise.resolve();
      },
    });

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "s" }));

    await expect.poll(() => saved.length).toBe(1);
    expect(asked).toBe(0);
    root.remove();
  });

  it("starts hand tracking at load, with no toggle", async () => {
    const tracker = fakeTracker();
    const { root } = await openOn(pc, { startTracker: tracker.startTracker });

    expect(tracker.started()).toBe(1);
    expect(root.querySelector(".hand-tracking-toggle")).toBeNull();
    root.remove();
  });

  it("has no Mode switch, Snapshot or Put back buttons", async () => {
    for (const matchMedia of [pc, undefined]) {
      const { root } = await openOn(matchMedia);

      expect(root.querySelector(".mode-switch, .snapshot-button, .put-back-button")).toBeNull();
      root.remove();
    }
  });
});
