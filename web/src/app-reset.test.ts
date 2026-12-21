// App seam: the Full reset on the page, from both fists (with its progress ring), the R key and
// the Reset button. The tracker is faked at its adapter; no webcam, MediaPipe or WebGL.
import { describe, expect, it } from "vitest";
import { mountApp, type AppDependencies } from "./app";
import type { HandFrame } from "./hands";
import { parseRecording } from "./rehearsal";
import bothFistsHold from "../../tests/fixtures/hands/full-reset-both-fists-hold.json?raw";

const silentRenderer: AppDependencies["createRenderer"] = () => ({
  setSize: () => undefined,
  render: () => undefined,
  getPixelRatio: () => 1,
  setPixelRatio: () => undefined,
  setClearAlpha: () => undefined,
  toPng: () => Promise.resolve(new Blob([], { type: "image/png" })),
  toPngNow: () => new Blob([], { type: "image/png" }),
});

/** The page with a fake tracker; emit feeds it a hand frame. */
function mountWithHands(): { root: HTMLElement; emit: (frame: HandFrame) => void } {
  const root = document.createElement("div");
  let emit: (frame: HandFrame) => void = () => undefined;
  mountApp(root, {
    createRenderer: silentRenderer,
    search: "",
    startTracker: (onFrame) => {
      emit = onFrame;
      return Promise.resolve();
    },
  });
  // Enter opens the Visualize page, empty here, from the Import page the app opens on.
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
  return { root, emit: (frame) => emit(frame) };
}

const press = (key: string) => document.dispatchEvent(new KeyboardEvent("keydown", { key }));
const modeShown = (root: HTMLElement) => root.querySelector(".mode-badge .mode-name")?.textContent;

describe("the Full reset progress ring", () => {
  it("fills while both fists are held, and goes once they open", () => {
    const { root, emit } = mountWithHands();
    const ring = () => root.querySelector<HTMLElement>(".full-reset-ring");
    const filled = () => Number(ring()?.getAttribute("aria-valuenow"));
    const { frames } = parseRecording(bothFistsHold);

    expect(ring()?.hidden).toBe(true);
    // full-reset-both-fists-hold.json: both fists from 500 ms, held to 2000 ms.
    frames.filter(({ timeMs }) => timeMs < 1100).forEach(emit);
    expect(ring()?.hidden).toBe(false);
    expect(ring()?.getAttribute("role")).toBe("progressbar");
    const partly = filled();
    expect(partly).toBeGreaterThan(0);
    expect(partly).toBeLessThan(100);
    frames.filter(({ timeMs }) => timeMs >= 1100 && timeMs < 1900).forEach(emit);
    expect(filled()).toBe(100);
    frames.filter(({ timeMs }) => timeMs >= 1900).forEach(emit);
    expect(ring()?.hidden).toBe(true);
  });

  it("does a Full reset when full: back to Navigate", () => {
    const { root, emit } = mountWithHands();
    press("v");
    const { frames } = parseRecording(bothFistsHold);

    frames.forEach(emit);

    expect(modeShown(root)).toBe("Navigate");
  });
});

describe("a Full reset without hands", () => {
  it("is done by the R key", async () => {
    const { root } = mountWithHands();
    press("v");
    await expect.poll(() => modeShown(root)).toBe("Pick");

    press("R");

    await expect.poll(() => modeShown(root)).toBe("Navigate");
  });

  it("is done by the Reset button", async () => {
    const { root } = mountWithHands();
    press("v");
    await expect.poll(() => modeShown(root)).toBe("Pick");

    root.querySelector<HTMLButtonElement>("button.full-reset-button")?.click();

    await expect.poll(() => modeShown(root)).toBe("Navigate");
  });
});
