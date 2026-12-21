/// <reference types="node" />
// App seam: touch on the page. Fingers are touch pointer events on the carousel and the view;
// no WebGL (the renderer draws nothing) and no layout (the view is given its size).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { mountApp, type AppDependencies } from "./app";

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

/** A Gallery of the fixture Bundle twice, as a and b, in talk/gallery.json; any other file is the fixture's. */
const galleryFetch: typeof fetch = (input) => {
  const url = String(input);
  if (url === "talk/gallery.json") {
    return Promise.resolve(
      new Response(
        JSON.stringify({
          gallery_format_version: 1,
          bundles: ["a", "b"].map((name) => ({ path: `${name}.bundle`, source_file: `${name}.dream3d` })),
        }),
      ),
    );
  }
  const name = url.slice(url.lastIndexOf("/") + 1);
  return Promise.resolve(new Response(new Uint8Array(readFileSync(FIXTURE_DIR + name))));
};

/** A touch pointer event of finger id at (xPx, yPx) on the screen. */
const finger = (type: string, id: number, xPx: number, yPx: number): PointerEvent =>
  new PointerEvent(type, { pointerType: "touch", pointerId: id, clientX: xPx, clientY: yPx, bubbles: true });

/** Finger 1 swept from (xPx, yPx) by dxPx on target, in ten moves. */
function swipe(target: Element, xPx: number, yPx: number, dxPx: number): void {
  target.dispatchEvent(finger("pointerdown", 1, xPx, yPx));
  for (let i = 1; i <= 10; i += 1) {
    target.dispatchEvent(finger("pointermove", 1, xPx + (dxPx * i) / 10, yPx));
  }
  target.dispatchEvent(finger("pointerup", 1, xPx + dxPx, yPx));
}

const page = (root: HTMLElement): string | undefined => root.dataset.page;
const centred = (root: HTMLElement): string | undefined =>
  root.querySelector(".carousel-card[aria-current=true] .carousel-name")?.textContent ?? undefined;

describe("touch on the Import page", () => {
  it("moves the carousel with swipes and opens the centred card with a tap", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    mountApp(root, { createRenderer: silentRenderer, search: "?gallery=talk/gallery.json", fetchFile: galleryFetch });
    await expect.poll(() => centred(root)).toBe("a");
    const carousel = root.querySelector(".carousel");
    if (carousel === null) {
      throw new Error("no carousel");
    }

    swipe(carousel, 600, 300, -200);
    expect(centred(root)).toBe("b");
    swipe(carousel, 200, 300, 200);
    expect(centred(root)).toBe("a");
    expect(page(root)).toBe("import");

    // A tap on a card is a click to the browser: the card opens once.
    const card = root.querySelector<HTMLElement>(".carousel-card[aria-current=true]");
    card?.dispatchEvent(finger("pointerdown", 1, 400, 300));
    card?.dispatchEvent(finger("pointerup", 1, 400, 300));
    card?.click();
    expect(page(root)).toBe("visualize");
    await expect.poll(() => root.querySelector(".status")?.textContent).toMatch(/dream3d/);
    root.remove();
  });

  it("leaves vertical pans of the carousel to the browser, but takes sideways ones", () => {
    const root = document.createElement("div");
    mountApp(root, { createRenderer: silentRenderer, search: "" });

    expect(root.querySelector<HTMLElement>(".carousel")?.style.touchAction).toBe("pan-y");
  });
});

describe("touch on the view", () => {
  it("blocks the browser's own panning and zooming", () => {
    const root = document.createElement("div");
    mountApp(root, { createRenderer: silentRenderer, search: "" });

    expect(root.querySelector<HTMLElement>("canvas")?.style.touchAction).toBe("none");
  });

  it("selects the Grain tapped in Pick Mode and adds the Grain long-pressed", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    mountApp(root, { createRenderer: silentRenderer, search: "?bundle=talk/cubic.bundle", fetchFile: galleryFetch });
    await expect.poll(() => root.querySelector(".status")?.textContent).toMatch(/dream3d/);
    // jsdom lays nothing out: give the canvas the size a page would, so the viewer can ray-cast.
    const canvas = root.querySelector("canvas");
    if (canvas === null) {
      throw new Error("no canvas");
    }
    Object.defineProperties(canvas, { clientWidth: { value: 800 }, clientHeight: { value: 600 } });
    canvas.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 0, width: 800, height: 600 });
    canvas.setPointerCapture = () => undefined;
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const title = (): string => root.querySelector(".grain-card h2")?.textContent ?? "";
    const smallCards = (): number => root.querySelectorAll(".grain-label").length;
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "v" }));

    canvas.dispatchEvent(finger("pointerdown", 1, 400, 300));
    canvas.dispatchEvent(finger("pointerup", 1, 400, 300));
    await expect.poll(title).toMatch(/^Grain \d+$/);
    const tapped = title();
    expect(smallCards()).toBe(1);
    // Held still: the App's wait makes it a long-press while the finger is still down.
    canvas.dispatchEvent(finger("pointerdown", 2, 200, 150));
    await expect.poll(smallCards, { timeout: 2000 }).toBe(2);
    canvas.dispatchEvent(finger("pointerup", 2, 200, 150));
    expect(title()).not.toBe(tapped);
    root.remove();
  });
});
