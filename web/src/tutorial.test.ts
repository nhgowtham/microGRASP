/// <reference types="node" />
// Tutorial seam: the page as mountApp draws it, driven by keys and clicks as a user would.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { mountApp, type AppDependencies } from "./app";

// jsdom gives modules an http: import.meta.url, so the fixture is found from web/, where vitest runs.
const FIXTURE_DIR = resolve("../tests/fixtures/bundles/synthetic_cubic_24x20x16.bundle") + "/";

/** No WebGL in tests: a renderer that draws nothing. */
const pageDependencies = (overrides: Partial<AppDependencies> = {}): AppDependencies => ({
  createRenderer: () => ({
    setSize: () => undefined,
    render: () => undefined,
    getPixelRatio: () => 1,
    setPixelRatio: () => undefined,
    setClearAlpha: () => undefined,
    toPng: () => Promise.resolve(new Blob([], { type: "image/png" })),
    toPngNow: () => new Blob([], { type: "image/png" }),
  }),
  search: "",
  ...overrides,
});

const press = (key: string): void => {
  document.dispatchEvent(new KeyboardEvent("keydown", { key }));
};

/** The tutorial panel's title, or null while the tutorial is closed. */
function tutorialTitle(root: HTMLElement): string | null {
  const panel = root.querySelector<HTMLElement>(".tutorial");
  return panel === null || panel.hidden ? null : (panel.querySelector("h2")?.textContent ?? "");
}

describe("the tutorial", () => {
  it("starts on the H key and is skipped with Escape", () => {
    const root = document.createElement("div");
    mountApp(root, pageDependencies());
    expect(tutorialTitle(root)).toBeNull();

    press("h");
    expect(tutorialTitle(root)).toBe("Welcome to microGRASP");

    press("Escape");
    expect(tutorialTitle(root)).toBeNull();
  });

  it("walks through the pages, the Gestures of every Mode, then Navigate, Pick and Slice Mode, with each Mode's Gestures, and closes when done", () => {
    const root = document.createElement("div");
    mountApp(root, pageDependencies());
    const button = (label: string): HTMLButtonElement | undefined =>
      [...root.querySelectorAll<HTMLButtonElement>(".tutorial button")].find(
        (candidate) => candidate.textContent === label,
      );
    const gestures = (): string[] =>
      [...root.querySelectorAll(".tutorial dt")].map((term) => term.textContent ?? "");

    root.querySelector<HTMLButtonElement>(".tutorial-open")?.click();
    expect(tutorialTitle(root)).toBe("Welcome to microGRASP");
    expect(gestures()).toEqual(["Swipe left or right", "Palm push toward the camera"]);
    expect(root.querySelector(".tutorial")?.textContent).toContain("1 of 5");

    press("ArrowRight");
    expect(tutorialTitle(root)).toBe("In every Mode");
    expect(gestures()).toEqual(
      expect.arrayContaining([
        "V-sign, held",
        "Both fists, held",
        "Shutter: beside a still open palm, a C or L of thumb and index, the index snapped down onto the thumb",
        "Thumbs left, moved slowly to your left",
      ]),
    );

    press("ArrowRight");
    expect(tutorialTitle(root)).toBe("Navigate Mode");
    expect(gestures()).toContain("One open palm, moved");
    button("Next")?.click();
    expect(tutorialTitle(root)).toBe("Pick Mode");
    expect(gestures()).toContain("Pinch and drag");
    expect(gestures()).toContain("One open palm held still, pinch and drag with the other hand");
    press("ArrowLeft");
    expect(tutorialTitle(root)).toBe("Navigate Mode");
    press("Enter");
    press("Enter");
    expect(tutorialTitle(root)).toBe("Slice Mode");
    expect(gestures()).toContain("One open palm, tilted");
    expect(button("Next")).toBeUndefined();

    button("Done")?.click();
    expect(tutorialTitle(root)).toBeNull();
  });

  it("is skipped with its Skip button", () => {
    const root = document.createElement("div");
    mountApp(root, pageDependencies());

    root.querySelector<HTMLButtonElement>(".tutorial-open")?.click();
    [...root.querySelectorAll<HTMLButtonElement>(".tutorial button")]
      .find((candidate) => candidate.textContent === "Skip")
      ?.click();

    expect(tutorialTitle(root)).toBeNull();
  });

  it("is skipped with Esc on the Visualize page without going back to the Import page", () => {
    const root = document.createElement("div");
    mountApp(root, pageDependencies());
    press("Enter");
    expect(root.dataset.page).toBe("visualize");

    press("h");
    press("Escape");
    expect(tutorialTitle(root)).toBeNull();
    expect(root.dataset.page).toBe("visualize");
    press("Escape");

    expect(root.dataset.page).toBe("import");
  });

  it("takes the arrow keys while open, so they step the tutorial and not the carousel", async () => {
    const root = document.createElement("div");
    const gallery = JSON.stringify({
      gallery_format_version: 1,
      bundles: ["a", "b"].map((name) => ({ path: `${name}.bundle`, source_file: `${name}.dream3d` })),
    });
    const fetchFile: typeof fetch = (input) => {
      const url = String(input);
      const name = url.slice(url.lastIndexOf("/") + 1);
      const body = name === "gallery.json" ? gallery : new Uint8Array(readFileSync(FIXTURE_DIR + name));
      return Promise.resolve(new Response(body));
    };
    const centred = () => root.querySelector(".carousel-card[aria-current=true] .carousel-name")?.textContent;
    mountApp(root, pageDependencies({ search: "?gallery=talk/gallery.json", fetchFile }));
    await expect.poll(centred).toBe("a");

    press("h");
    press("ArrowRight");
    expect(tutorialTitle(root)).toBe("In every Mode");
    expect(centred()).toBe("a");

    press("Escape");
    press("ArrowRight");
    expect(centred()).toBe("b");
  });
});
