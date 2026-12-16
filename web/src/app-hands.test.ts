// The page with hand tracking, faked at the tracker adapter (no webcam or MediaPipe in tests).
import type { Camera } from "three";
import { describe, expect, it } from "vitest";
import { mountApp, type AppDependencies } from "./app";
import { TrackerError, type HandFrame, type TrackedHand } from "./hands";
import { parseRecording } from "./rehearsal";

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
  it("records the hand frames between two presses of R to a file, with misfires marked by M", () => {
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
    press("r");
    expect(root.querySelector(".rehearsal-status")?.textContent).toMatch(/Rehearsal: recording/);
    emit({ timeMs: 1000, imageAspect: 4 / 3, hands: [hand(0.3, 0.2), hand(0.7, 0.02)] });
    emit({ timeMs: 1020, imageAspect: 4 / 3, hands: [hand(0.32, 0.2)] });
    press("m");
    expect(root.querySelector(".rehearsal-status")?.textContent).toMatch(/1 misfire/);
    emit({ timeMs: 1040, imageAspect: 4 / 3, hands: [] });
    press("R");

    expect(saved).toHaveLength(1);
    expect(saved[0]?.name).toMatch(/^micrograsp-rehearsal-.*\.json$/);
    const recording = parseRecording(saved[0]?.text ?? "");
    expect(recording.frames.map(({ timeMs }) => timeMs)).toEqual([0, 20, 40]);
    expect(recording.frames.map(({ hands }) => hands.length)).toEqual([2, 1, 0]);
    expect(recording.misfires).toEqual([{ timeMs: 20 }]);
    expect(root.querySelector(".rehearsal-status")?.textContent).toMatch(/Rehearsal saved as micrograsp-rehearsal-/);
  });
});
