// The page with hand tracking, faked at the tracker adapter (no webcam or MediaPipe in tests).
import type { Camera } from "three";
import { describe, expect, it } from "vitest";
import { mountApp, type AppDependencies } from "./app";
import { TrackerError, type HandFrame, type TrackedHand } from "./hands";
import { parseRecording } from "./rehearsal";
import vSignCycle from "../../tests/fixtures/hands/mode-v-sign-cycle.json?raw";
import carouselChoose from "../../tests/fixtures/hands/mode-carousel-choose.json?raw";
import thumbSwipeBack from "../../tests/fixtures/hands/thumb-swipe-back.json?raw";

/** An upright hand around (x, 0.5) whose palm is palmSize image heights long. */
function hand(x: number, palmSize: number): TrackedHand {
  const landmarks = Array.from({ length: 21 }, () => ({ x, y: 0.5, z: 0 }));
  landmarks[0] = { x, y: 0.5 + palmSize / 2, z: 0 };
  landmarks[9] = { x, y: 0.5 - palmSize / 2, z: 0 };
  return { landmarks };
}

/** No WebGL in tests: a renderer that draws nothing but remembers where the camera was. */
function recordingRenderer(cameraXs: number[]): AppDependencies["createRenderer"] {
  return () => ({
    setSize: () => undefined,
    render: (_scene, camera: Camera) => {
      cameraXs.push(camera.position.x);
    },
    getPixelRatio: () => 1,
    setPixelRatio: () => undefined,
    setClearAlpha: () => undefined,
    toPng: () => Promise.resolve(new Blob([], { type: "image/png" })),
    toPngNow: () => new Blob([], { type: "image/png" }),
  });
}

describe("hand overlay", () => {
  it("draws Presenter hands and marks a hand that is too far away", () => {
    const root = document.createElement("div");
    let emit: (frame: HandFrame) => void = () => undefined;
    const startTracker: AppDependencies["startTracker"] = (onFrame) => {
      emit = onFrame;
      return Promise.resolve();
    };
    mountApp(root, {
      createRenderer: recordingRenderer([]),
      search: "",
      startTracker,
    });

    emit({ timeMs: 0, imageAspect: 4 / 3, hands: [hand(0.3, 0.2), hand(0.7, 0.02)] });

    const overlay = root.querySelector(".hand-overlay");
    expect(overlay?.querySelectorAll(".presenter-hand")).toHaveLength(1);
    const ignored = overlay?.querySelectorAll(".ignored-hand");
    expect(ignored).toHaveLength(1);
    expect(ignored?.[0]?.getAttribute("data-reason")).toBe("tooSmall");
  });

  it("tags each ignored hand with a short reason beside its marker", () => {
    const root = document.createElement("div");
    let emit: (frame: HandFrame) => void = () => undefined;
    mountApp(root, {
      createRenderer: recordingRenderer([]),
      search: "",
      startTracker: (onFrame) => {
        emit = onFrame;
        return Promise.resolve();
      },
    });

    // The two biggest hands count; the third and the far-away one are ignored.
    emit({
      timeMs: 0,
      imageAspect: 4 / 3,
      hands: [hand(0.2, 0.3), hand(0.4, 0.25), hand(0.6, 0.2), hand(0.8, 0.02)],
    });

    const tags = [...root.querySelectorAll(".ignored-hand-tag")];
    expect(tags.map((tag) => tag.textContent).sort()).toEqual(["3rd hand", "too far"]);
    // Placed at the palm (middle-finger base), mirrored like the skeletons: x = 0.8 is drawn
    // 20 % from the left; that hand's palm is at y = 0.49.
    const farTag = tags.find((tag) => tag.textContent === "too far") as HTMLElement | undefined;
    expect(parseFloat(farTag?.style.left ?? "")).toBeCloseTo(20, 6);
    expect(parseFloat(farTag?.style.top ?? "")).toBeCloseTo(49, 6);
  });
});

describe("camera permission refused", () => {
  it("says so clearly and the mouse still orbits the view", async () => {
    const root = document.createElement("div");
    const cameraXs: number[] = [];
    mountApp(root, {
      createRenderer: recordingRenderer(cameraXs),
      search: "",
      startTracker: () => Promise.reject(new TrackerError("cameraRefused")),
    });
    // Enter opens the Visualize page, empty here, from the Import page the app opens on.
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));

    await expect
      .poll(() => root.querySelector(".camera-status")?.textContent)
      .toMatch(/Camera access was refused/);
    await expect.poll(() => cameraXs.length).toBeGreaterThan(0);
    const before = cameraXs.at(-1);
    const canvas = root.querySelector("canvas");
    // jsdom has no real pointers to capture; a browser captures the drag to the canvas.
    if (canvas !== null) {
      canvas.setPointerCapture = () => undefined;
    }
    canvas?.dispatchEvent(new PointerEvent("pointerdown", { clientX: 0, clientY: 0 }));
    canvas?.dispatchEvent(new PointerEvent("pointermove", { clientX: 200, clientY: 0 }));

    await expect.poll(() => cameraXs.at(-1)).not.toBeCloseTo(before ?? 0, 3);
  });
});

describe("rehearsal mode", () => {
  it("records the hand frames between two presses of K to a file, with misfires marked by M", () => {
    const root = document.createElement("div");
    let emit: (frame: HandFrame) => void = () => undefined;
    const saved: { name: string; text: string }[] = [];
    mountApp(root, {
      createRenderer: recordingRenderer([]),
      search: "",
      startTracker: (onFrame) => {
        emit = onFrame;
        return Promise.resolve();
      },
      saveFile: (name, text) => saved.push({ name, text }),
    });
    const press = (key: string) => document.dispatchEvent(new KeyboardEvent("keydown", { key }));

    emit({ timeMs: 900, imageAspect: 4 / 3, hands: [hand(0.3, 0.2)] }); // before rehearsal: not recorded
    press("k");
    expect(root.querySelector(".rehearsal-status")?.textContent).toMatch(/Rehearsal: recording/);
    emit({ timeMs: 1000, imageAspect: 4 / 3, hands: [hand(0.3, 0.2), hand(0.7, 0.02)] });
    emit({ timeMs: 1020, imageAspect: 4 / 3, hands: [hand(0.32, 0.2)] });
    press("m");
    expect(root.querySelector(".rehearsal-status")?.textContent).toMatch(/1 misfire/);
    emit({ timeMs: 1040, imageAspect: 4 / 3, hands: [] });
    press("K");

    expect(saved).toHaveLength(1);
    expect(saved[0]?.name).toMatch(/^micrograsp-rehearsal-.*\.json$/);
    const recording = parseRecording(saved[0]?.text ?? "");
    expect(recording.frames.map(({ timeMs }) => timeMs)).toEqual([0, 20, 40]);
    expect(recording.frames.map(({ hands }) => hands.length)).toEqual([2, 1, 0]);
    expect(recording.misfires).toEqual([{ timeMs: 20 }]);
    expect(root.querySelector(".rehearsal-status")?.textContent).toMatch(/Rehearsal saved as micrograsp-rehearsal-/);
  });
});

describe("the Mode badge", () => {
  it("shows the new Mode when the Mode carousel switches it", () => {
    const root = document.createElement("div");
    let emit: (frame: HandFrame) => void = () => undefined;
    mountApp(root, {
      createRenderer: recordingRenderer([]),
      search: "",
      startTracker: (onFrame) => {
        emit = onFrame;
        return Promise.resolve();
      },
    });
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" })); // to the Visualize page
    const { frames } = parseRecording(vSignCycle);
    const badge = () => root.querySelector(".mode-badge .mode-name")?.textContent;

    // mode-v-sign-cycle.json: V-signs sliding to Pick, Slice and Navigate, dropped at 1300, 2700
    // and 4100 ms.
    expect(badge()).toBe("Navigate");
    frames.filter(({ timeMs }) => timeMs < 2000).forEach(emit);
    expect(badge()).toBe("Pick");
    frames.filter(({ timeMs }) => timeMs >= 2000).forEach(emit);
    expect(badge()).toBe("Navigate");
  });
});

describe("the Mode carousel", () => {
  it("shows the audience the carousel with the centred Mode sliding to the chosen one, then that Mode", () => {
    const root = document.createElement("div");
    let emit: (frame: HandFrame) => void = () => undefined;
    mountApp(root, {
      createRenderer: recordingRenderer([]),
      search: "",
      startTracker: (onFrame) => {
        emit = onFrame;
        return Promise.resolve();
      },
    });
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" })); // to the Visualize page
    const { frames } = parseRecording(carouselChoose);
    const carousel = () => root.querySelector<HTMLElement>(".mode-carousel");
    const cards = () => [...root.querySelectorAll(".mode-carousel-card")].map((card) => card.textContent);
    const centred = () => root.querySelector('.mode-carousel-card[aria-current="true"]')?.textContent;

    // mode-carousel-choose.json: a V-sign from 400 ms, held still, slid from Navigate to Slice from
    // 1000 to 1200 ms, and dropped at 1300 ms.
    frames.filter(({ timeMs }) => timeMs < 300).forEach(emit);
    expect(carousel()?.hidden ?? true).toBe(true);

    frames.filter(({ timeMs }) => timeMs >= 300 && timeMs < 950).forEach(emit);
    expect(carousel()?.hidden).toBe(false);
    expect(cards()).toEqual(["Navigate", "Pick", "Slice"]);
    expect(centred()).toBe("Navigate");

    frames.filter(({ timeMs }) => timeMs >= 950 && timeMs < 1280).forEach(emit);
    expect(centred()).toBe("Slice");

    frames.filter(({ timeMs }) => timeMs >= 1280).forEach(emit);
    expect(carousel()?.hidden).toBe(true);
    expect(root.querySelector(".mode-badge .mode-name")?.textContent).toBe("Slice");
  });
});

describe("the thumb swipe back", () => {
  it("shows the Import page again after a thumb swipe left on the Visualize page", () => {
    const root = document.createElement("div");
    let emit: (frame: HandFrame) => void = () => undefined;
    mountApp(root, {
      createRenderer: recordingRenderer([]),
      search: "",
      startTracker: (onFrame) => {
        emit = onFrame;
        return Promise.resolve();
      },
    });
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" })); // to the Visualize page
    expect(root.dataset.page).toBe("visualize");

    parseRecording(thumbSwipeBack).frames.forEach(emit);

    expect(root.dataset.page).toBe("import");
  });
});
