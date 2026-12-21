/// <reference types="node" />
// HUD seam: the page as mountApp draws it, and the HUD module given a Mode, hands or a Grain.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { mountApp, type AppDependencies } from "./app";
import { loadBundleFromFiles, type Bundle } from "./bundle";
import { createHud } from "./hud";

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

describe("the Mode badge", () => {
  it("shows the Mode as soon as the page opens, with no Bundle and no camera", () => {
    const root = document.createElement("div");
    mountApp(root, { createRenderer: silentRenderer, search: "" });

    const badge = root.querySelector(".mode-badge");
    expect(badge?.querySelector(".mode-name")?.textContent).toBe("Navigate");
    expect(badge?.getAttribute("data-mode")).toBe("navigate");
  });

  it("shows whichever Mode it is given", () => {
    const hud = createHud(document.createElement("aside"));

    hud.showMode("slice");

    const badge = hud.element.querySelector(".mode-badge");
    expect(badge?.querySelector(".mode-name")?.textContent).toBe("Slice");
    expect(badge?.getAttribute("data-mode")).toBe("slice");
  });
});

/** The HUD corner piece sits in, or "none" when it is not in a corner. */
function cornerOf(root: HTMLElement, selector: string): string {
  return root.querySelector(selector)?.closest<HTMLElement>("[data-corner]")?.dataset.corner ?? "none";
}

describe("the HUD layout (floating corners, prototype #19 variant A)", () => {
  it("puts each piece in its corner of the full-screen viewer, and the hands over all of it", () => {
    const root = document.createElement("div");
    mountApp(root, {
      createRenderer: silentRenderer,
      search: "",
      startTracker: () => new Promise(() => undefined),
    });

    expect(cornerOf(root, ".mode-badge")).toBe("top-centre");
    expect(cornerOf(root, ".camera-status")).toBe("top-centre");
    expect(cornerOf(root, ".legend")).toBe("top-right");
    expect(cornerOf(root, ".grain-card")).toBe("bottom-right");
    expect(cornerOf(root, ".rehearsal-status")).toBe("bottom-right");
    expect(cornerOf(root, ".tutorial-open")).toBe("top-left");
    expect(cornerOf(root, ".tutorial")).toBe("top-left");
    // The hand overlay is in no corner: it covers the whole viewer.
    expect(cornerOf(root, ".hand-overlay")).toBe("none");
    expect(root.querySelector(".hand-overlay")?.parentElement?.className).toBe("hud");
  });

  it("stacks the camera message under the Mode badge and the rehearsal line under the card", () => {
    const root = document.createElement("div");
    mountApp(root, {
      createRenderer: silentRenderer,
      search: "",
      startTracker: () => new Promise(() => undefined),
    });

    const order = (corner: string): string[] =>
      [...(root.querySelector(`[data-corner="${corner}"]`)?.children ?? [])].map(
        (piece) => piece.className,
      );
    expect(order("top-centre")).toEqual(["mode-badge", "camera-status"]);
    expect(order("bottom-right")).toEqual(["grain-card", "rehearsal-status"]);
  });
});

/** The fixture Bundle (one cubic phase), as the loader opens it. */
async function fixtureBundle(): Promise<Bundle> {
  const files = ["grains.json", "ids.bin", "scene.glb"].map(
    (name) => new File([new Uint8Array(readFileSync(FIXTURE_DIR + name))], name),
  );
  return loadBundleFromFiles(files);
}

/** The card's rows as label → value. */
function cardRows(element: HTMLElement): Record<string, string> {
  const labels = [...element.querySelectorAll(".grain-card dt")];
  return Object.fromEntries(
    labels.map((label) => [label.textContent, label.nextElementSibling?.textContent ?? ""]),
  );
}

/** Where the IPF marker sits on the key image, in percent from its left and top. */
function marker(element: HTMLElement): { leftPct: number; topPct: number } {
  const style = element.querySelector<HTMLElement>(".grain-card .ipf-marker")?.style;
  return { leftPct: parseFloat(style?.left ?? "NaN"), topPct: parseFloat(style?.top ?? "NaN") };
}

describe("the Grain info card", () => {
  it("shows the Selected Grain's values from the Bundle's grain table", async () => {
    const hud = createHud(document.createElement("aside"));
    const bundle = await fixtureBundle();

    hud.showGrain(bundle, 1, "ipfZ");

    // Grain 1 of the fixture's grains.json, rounded for the screen.
    const card = hud.element.querySelector(".grain-card");
    expect(card?.querySelector("h2")?.textContent).toBe("Grain 1");
    expect(cardRows(hud.element)).toEqual({
      Phase: "1 (m-3m)",
      "Euler angles": "0.3°, 130.9°, 83.6°",
      Volume: "440.6 µm³",
      "Equivalent diameter": "9.4 µm",
      Neighbours: "6",
    });
  });

  it("marks the Grain on the IPF key of its phase, for the sample axis the colours use", async () => {
    const hud = createHud(document.createElement("aside"));
    const bundle = await fixtureBundle();
    const keyImage = (): string =>
      hud.element.querySelector(".grain-card .ipf-triangle img")?.getAttribute("src") ?? "";
    const caption = (): string =>
      hud.element.querySelector(".grain-card .ipf-triangle figcaption")?.textContent ?? "";

    hud.showGrain(bundle, 1, "ipfZ");
    // orix puts Grain 1's sample Z at (0.9032, 0.8669) of the m-3m key, its sample X at
    // (0.1393, 0.9934).
    expect(keyImage()).toMatch(/m-3m/);
    expect(caption()).toBe("IPF Z");
    expect(marker(hud.element).leftPct).toBeCloseTo(90.32, 1);
    expect(marker(hud.element).topPct).toBeCloseTo(86.69, 1);

    hud.showGrain(bundle, 1, "ipfX");
    expect(caption()).toBe("IPF X");
    expect(marker(hud.element).leftPct).toBeCloseTo(13.93, 1);
    expect(marker(hud.element).topPct).toBeCloseTo(99.34, 1);

    // Colours that are not IPF colours say nothing about an axis: the card shows sample Z.
    hud.showGrain(bundle, 1, "phase");
    expect(caption()).toBe("IPF Z");
    expect(marker(hud.element).leftPct).toBeCloseTo(90.32, 1);
  });

  it("is empty with no Selected Grain, or one the Bundle does not have", async () => {
    const hud = createHud(document.createElement("aside"));
    const bundle = await fixtureBundle();
    const card = (): string => hud.element.querySelector(".grain-card")?.innerHTML ?? "missing";

    hud.showGrain(bundle, 1, "ipfZ");
    hud.showGrain(bundle, null, "ipfZ");
    expect(card()).toBe("");

    hud.showGrain(bundle, 9999, "ipfZ");
    expect(card()).toBe("");

    hud.showGrain(null, 1, "ipfZ");
    expect(card()).toBe("");
  });
});
