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

  it("walks through Navigate, Pick and Slice Mode, with each Mode's Gestures, and closes when done", () => {
    const root = document.createElement("div");
    mountApp(root, pageDependencies());
    const button = (label: string): HTMLButtonElement | undefined =>
      [...root.querySelectorAll<HTMLButtonElement>(".tutorial button")].find(
        (candidate) => candidate.textContent === label,
      );
    const gestures = (): string[] =>
      [...root.querySelectorAll(".tutorial dt")].map((term) => term.textContent ?? "");

    root.querySelector<HTMLButtonElement>(".tutorial-open")?.click();
    expect(gestures()).toContain("V-sign");
    expect(root.querySelector(".tutorial")?.textContent).toContain("1 of 4");

    press("ArrowRight");
    expect(tutorialTitle(root)).toBe("Navigate Mode");
    expect(gestures()).toContain("Quick sweep of an open palm");
    button("Next")?.click();
    expect(tutorialTitle(root)).toBe("Pick Mode");
    expect(gestures()).toContain("Pinch and drag");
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

  it("starts by itself on a first visit, and not again once skipped", () => {
    const saved = new Map<string, string>();
    const storage = {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => void saved.set(key, value),
    };
    const firstVisit = document.createElement("div");
    mountApp(firstVisit, pageDependencies({ storage }));
    expect(tutorialTitle(firstVisit)).toBe("Welcome to microGRASP");

    press("Escape");
    const nextVisit = document.createElement("div");
    mountApp(nextVisit, pageDependencies({ storage }));

    expect(tutorialTitle(nextVisit)).toBeNull();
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

  it("takes the arrow keys while open, so they step the tutorial and not the Gallery", async () => {
    const root = document.createElement("div");
    const gallery = JSON.stringify({
      gallery_format_version: 1,
      bundles: ["a", "b"].map((name) => ({ path: `${name}.bundle`, source_file: `${name}.dream3d` })),
    });
    const fetched: string[] = [];
    const fetchFile: typeof fetch = (input) => {
      const url = String(input);
      fetched.push(url);
      const name = url.slice(url.lastIndexOf("/") + 1);
      const body = name === "gallery.json" ? gallery : new Uint8Array(readFileSync(FIXTURE_DIR + name));
      return Promise.resolve(new Response(body));
    };
    const status = () => root.querySelector(".status")?.textContent;
    mountApp(root, pageDependencies({ search: "?gallery=talk/gallery.json", fetchFile }));
    await expect.poll(status).toMatch(/\(1 of 2/);
    await expect.poll(() => fetched).toContain("talk/b.bundle/scene.glb"); // preloaded

    press("h");
    press("ArrowRight");
    expect(tutorialTitle(root)).toBe("Navigate Mode");
    await new Promise((settle) => setTimeout(settle, 20));
    expect(status()).toMatch(/\(1 of 2/);

    press("Escape");
    press("ArrowRight");
    await expect.poll(status).toMatch(/\(2 of 2/);
  });
});
