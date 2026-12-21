/// <reference types="node" />
// The page saving snapshots: the renderer and the file download are faked at their adapters.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { mountApp, type AppDependencies } from "./app";
import type { HandFrame } from "./hands";
import { parseRecording } from "./rehearsal";

// jsdom gives modules an http: import.meta.url, so the fixture is found from web/, where vitest runs.
const THUMBS_UP = resolve("../tests/fixtures/hands/pose-thumbs-up.json");
const SHUTTER = resolve("../tests/fixtures/hands/shutter-beside-palm.json");

/** No WebGL in tests: a renderer whose PNG says at what pixel ratio it was drawn. */
const pngRenderer: AppDependencies["createRenderer"] = () => {
  let ratio = 2;
  let drawnAtRatio = ratio;
  return {
    setSize: () => undefined,
    getPixelRatio: () => ratio,
    setPixelRatio: (value) => {
      ratio = value;
    },
    setClearAlpha: () => undefined,
    render: () => {
      drawnAtRatio = ratio;
    },
    toPng: () => Promise.resolve(new Blob([String(drawnAtRatio)], { type: "image/png" })),
    toPngNow: () => new Blob([String(drawnAtRatio)], { type: "image/png" }),
  };
};

function mountWithSaves(): { saved: { name: string; png: Blob }[]; emit: (frame: HandFrame) => void } {
  const root = document.createElement("div");
  const saved: { name: string; png: Blob }[] = [];
  let emit: (frame: HandFrame) => void = () => undefined;
  mountApp(root, {
    createRenderer: pngRenderer,
    search: "",
    startTracker: (onFrame) => {
      emit = onFrame;
      return Promise.resolve();
    },
    savePicture: (name, png) => saved.push({ name, png }),
  });
  // Enter opens the Visualize page, empty here, from the Import page the app opens on.
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
  return { saved, emit: (frame) => emit(frame) };
}

describe("snapshots", () => {
  it("the S key saves the view as a PNG at a multiple of the screen's resolution", async () => {
    const { saved } = mountWithSaves();

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "S" }));

    await expect.poll(() => saved.length).toBe(1);
    expect(saved[0]?.name).toMatch(/^micrograsp-snapshot-.*\.png$/);
    expect(saved[0]?.png.type).toBe("image/png");
    // The screen is drawn at 2 device pixels per CSS pixel; the snapshot at 2 to 4 times that.
    const ratio = Number(await saved[0]?.png.text());
    expect(ratio).toBeGreaterThanOrEqual(4);
    expect(ratio).toBeLessThanOrEqual(8);
  });

  it("the Shutter saves one PNG per click", async () => {
    const { saved, emit } = mountWithSaves();
    // shutter-beside-palm.json: a C beside a still open palm snaps shut twice.
    parseRecording(readFileSync(SHUTTER, "utf8")).frames.forEach(emit);

    await expect.poll(() => saved.length).toBe(2);
  });

  it("a held thumbs-up saves nothing: the Shutter is the snapshot's Gesture", async () => {
    const { saved, emit } = mountWithSaves();
    const recording = parseRecording(readFileSync(THUMBS_UP, "utf8"));

    recording.frames.forEach(emit);

    // Give any snapshot time to arrive.
    await new Promise((resolveWait) => setTimeout(resolveWait, 20));
    expect(saved).toHaveLength(0);
  });
});
