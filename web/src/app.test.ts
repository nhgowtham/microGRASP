/// <reference types="node" />
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { mountApp, type AppDependencies } from "./app";
import type { HandFrame } from "./hands";
import { HELPER_URL } from "./helper";
import { parseRecording } from "./rehearsal";

// jsdom gives modules an http: import.meta.url, so the fixture is found from web/, where vitest runs.
const FIXTURE_DIR = resolve("../tests/fixtures/bundles/synthetic_cubic_24x20x16.bundle") + "/";

/** A fetch that serves the fixture Bundle (one cubic phase) for any URL. */
const fixtureFetch: typeof fetch = (input) => {
  const name = String(input).slice(String(input).lastIndexOf("/") + 1);
  return Promise.resolve(new Response(new Uint8Array(readFileSync(FIXTURE_DIR + name))));
};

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

/** A Gallery of two Microstructures, a and b, served from talk/; fetched lists what was asked for. */
function twoMicrostructureGallery(): { fetchFile: typeof fetch; fetched: string[] } {
  const table = JSON.parse(readFileSync(FIXTURE_DIR + "grains.json", "utf8")) as {
    metadata: { source_file: string };
  };
  const files: Record<string, string | Uint8Array> = {
    "talk/gallery.json": JSON.stringify({
      gallery_format_version: 1,
      bundles: ["a", "b"].map((name) => ({ path: `${name}.bundle`, source_file: name })),
    }),
  };
  for (const name of ["a", "b"]) {
    table.metadata.source_file = `${name}.dream3d`;
    files[`talk/${name}.bundle/grains.json`] = JSON.stringify(table);
    files[`talk/${name}.bundle/ids.bin`] = new Uint8Array(readFileSync(FIXTURE_DIR + "ids.bin"));
    files[`talk/${name}.bundle/scene.glb`] = new Uint8Array(readFileSync(FIXTURE_DIR + "scene.glb"));
  }
  const fetched: string[] = [];
  const fetchFile: typeof fetch = (input) => {
    fetched.push(String(input));
    const body = files[String(input)];
    return Promise.resolve(
      body === undefined ? new Response(null, { status: 404 }) : new Response(body.slice()),
    );
  };
  return { fetchFile, fetched };
}

describe("mountApp", () => {
  it("shows the microGRASP page, asking for a Bundle", () => {
    const root = document.createElement("div");

    mountApp(root, pageDependencies());

    expect(root.querySelector("h1")?.textContent).toBe("microGRASP");
    expect(root.querySelector("[role=status]")?.textContent).toMatch(/Drop a Bundle/);
    expect(root.querySelector("canvas")).not.toBeNull();
  });

  it("tells the user when the browser cannot draw 3D", () => {
    const root = document.createElement("div");
    const createRenderer = () => {
      throw new Error("Error creating WebGL context.");
    };

    mountApp(root, pageDependencies({ createRenderer, search: "?bundle=talk/cubic.bundle" }));

    expect(root.querySelector("[role=status]")?.textContent).toMatch(/WebGL/);
  });

  it("tells the user when the Bundle in ?bundle= is newer than it understands", async () => {
    const root = document.createElement("div");
    const newerTable = JSON.stringify({ metadata: { bundle_format_version: 99 }, grains: [] });
    const fetchFile: typeof fetch = (input) =>
      Promise.resolve(
        String(input).endsWith("grains.json")
          ? new Response(newerTable)
          : new Response(new Uint8Array(4)),
      );

    mountApp(root, pageDependencies({ search: "?bundle=talk/new.bundle", fetchFile }));

    await expect
      .poll(() => root.querySelector("[role=status]")?.textContent)
      .toMatch(/format version 99, which is newer/);
  });

  it("tells the user how to convert a dropped raw file when the helper is not running", async () => {
    const root = document.createElement("div");
    const noHelper: typeof fetch = () => Promise.reject(new TypeError("Failed to fetch"));
    mountApp(root, pageDependencies({ fetchFile: noHelper }));

    dropFiles(root, [new File([new Uint8Array(16)], "cubic.dream3d")]);

    await expect
      .poll(() => root.querySelector("[role=status]")?.textContent)
      .toMatch(/Run `micrograsp serve`.*`micrograsp convert cubic\.dream3d`/);
  });

  it("shows the Microstructure of a dropped raw file that the helper converted", async () => {
    const root = document.createElement("div");
    const requested: string[] = [];
    const helper: typeof fetch = (input) => {
      const url = String(input);
      requested.push(url);
      if (url.startsWith(`${HELPER_URL}/convert`)) {
        return Promise.resolve(Response.json({ bundle: "/bundles/abc/", cached: false }));
      }
      const name = url.replace(`${HELPER_URL}/bundles/abc/`, "");
      return Promise.resolve(new Response(new Uint8Array(readFileSync(FIXTURE_DIR + name))));
    };
    mountApp(root, pageDependencies({ fetchFile: helper }));

    dropFiles(root, [new File([new Uint8Array(16)], "synthetic_cubic_24x20x16.dream3d")]);

    await expect
      .poll(() => root.querySelector("[role=status]")?.textContent)
      .toBe("synthetic_cubic_24x20x16.dream3d");
    expect(requested[0]).toBe(`${HELPER_URL}/convert?name=synthetic_cubic_24x20x16.dream3d`);
  });

  it("opens the Gallery in ?gallery= and steps through it with the arrow keys", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const { fetchFile, fetched } = twoMicrostructureGallery();
    const status = () => root.querySelector("[role=status]")?.textContent;
    const press = (key: string) => document.dispatchEvent(new KeyboardEvent("keydown", { key }));

    mountApp(root, pageDependencies({ search: "?gallery=talk/gallery.json", fetchFile }));

    await expect.poll(status).toMatch(/^a\.dream3d \(1 of 2/);
    await expect.poll(() => fetched).toContain("talk/b.bundle/scene.glb"); // preloaded
    press("ArrowRight");
    await expect.poll(status).toMatch(/^b\.dream3d \(2 of 2/);
    press("ArrowLeft");
    await expect.poll(status).toMatch(/^a\.dream3d \(1 of 2/);
    root.remove();
  });

  it("steps through the Gallery with swipes of an open hand", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const { fetchFile } = twoMicrostructureGallery();
    let emit: (frame: HandFrame) => void = () => undefined;
    const status = () => root.querySelector("[role=status]")?.textContent;
    mountApp(
      root,
      pageDependencies({
        search: "?gallery=talk/gallery.json",
        fetchFile,
        startTracker: (onFrame) => {
          emit = onFrame;
          return Promise.resolve();
        },
      }),
    );
    await expect.poll(status).toMatch(/^a\.dream3d \(1 of 2/);
    // navigate-swipes.json: a swipe to the presenter's right from 600 ms, one to their left from 2867 ms.
    const swipes = parseRecording(readFileSync(resolve("../tests/fixtures/hands/navigate-swipes.json"), "utf8"));
    const framesUpTo = (fromMs: number, toMs: number) =>
      swipes.frames.filter(({ timeMs }) => timeMs >= fromMs && timeMs < toMs).forEach((frame) => emit(frame));

    framesUpTo(0, 2000);
    await expect.poll(status).toMatch(/^b\.dream3d \(2 of 2/);
    framesUpTo(2000, Infinity);
    await expect.poll(status).toMatch(/^a\.dream3d \(1 of 2/);
    root.remove();
  });
});

describe("the published site", () => {
  it("opens the curated Gallery and steps through every entry, back round to the first", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    // The site serves web/public/ at its root, so gallery/gallery.json is web/public/gallery/.
    const fetchFile: typeof fetch = (input) =>
      Promise.resolve(new Response(new Uint8Array(readFileSync(resolve("public", String(input))))));
    const status = () => root.querySelector("[role=status]")?.textContent;

    mountApp(root, pageDependencies({ galleryUrl: "gallery/gallery.json", fetchFile }));

    const seen: string[] = [];
    for (let position = 1; position <= 6; position += 1) {
      await expect.poll(status, { timeout: 5000 }).toMatch(new RegExp(`\\(${position} of 6;`));
      seen.push(status()?.split(" (")[0] ?? "");
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    }
    await expect.poll(status, { timeout: 5000 }).toMatch(/\(1 of 6;/);
    expect(seen).toEqual([
      "neper_equiaxed_n120.tesr",
      "neper_elongated_n120.tesr",
      "dream3d_single_phase.dream3d",
      "dream3d_dual_phase.dream3d",
      "damask_voronoi_random.vti",
      "damask_voronoi_rolling.vti",
    ]);
    root.remove();
  }, 30_000);

  it("opens ?bundle= instead of the curated Gallery when the link names one", async () => {
    const root = document.createElement("div");
    const fetched: string[] = [];
    const fetchFile: typeof fetch = (input) => {
      fetched.push(String(input));
      return fixtureFetch(input);
    };

    mountApp(
      root,
      pageDependencies({ galleryUrl: "gallery/gallery.json", search: "?bundle=talk/cubic.bundle", fetchFile }),
    );

    await expect.poll(() => root.querySelector("[role=status]")?.textContent).toMatch(/dream3d$/);
    expect(fetched).not.toContain("gallery/gallery.json");
  });
});

describe("the legend", () => {
  it("follows the colour-mode key through all five modes, with the IPF key always shown", async () => {
    const root = document.createElement("div");
    mountApp(root, pageDependencies({ search: "?bundle=talk/cubic.bundle", fetchFile: fixtureFetch }));
    await expect.poll(() => root.querySelector("[role=status]")?.textContent).toMatch(/dream3d/);
    const legend = (): string => root.querySelector(".legend")?.textContent ?? "";
    const ipfKeyCaption = (): string =>
      [...root.querySelectorAll(".legend figure")]
        .filter((figure) => figure.querySelector("img")?.getAttribute("src")?.includes("m-3m"))
        .map((figure) => figure.textContent)
        .join();

    const seen: { legend: string; key: string }[] = [];
    for (let press = 0; press < 5; press += 1) {
      seen.push({ legend: legend(), key: ipfKeyCaption() });
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "c" }));
    }

    expect(seen.map(({ legend }) => legend)).toEqual([
      expect.stringMatching(/IPF Z.*sample Z/),
      expect.stringMatching(/Phase.*Phase 1/),
      expect.stringMatching(/Random/),
      expect.stringMatching(/IPF X.*sample X/),
      expect.stringMatching(/IPF Y.*sample Y/),
    ]);
    for (const { key } of seen) {
      expect(key).toMatch(/IPF key.*m-3m/);
    }
  });
});

describe("the Grain info card", () => {
  it("shows the Grain clicked in Pick Mode, from the Bundle's grain table, and keeps it on a background click", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    mountApp(root, pageDependencies({ search: "?bundle=talk/cubic.bundle", fetchFile: fixtureFetch }));
    await expect.poll(() => root.querySelector("[role=status]")?.textContent).toMatch(/dream3d/);
    // jsdom lays nothing out: give the canvas the size a page would, so the viewer can ray-cast.
    const canvas = root.querySelector("canvas");
    if (canvas === null) {
      throw new Error("no canvas");
    }
    Object.defineProperties(canvas, { clientWidth: { value: 800 }, clientHeight: { value: 600 } });
    canvas.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 0, width: 800, height: 600 });
    canvas.setPointerCapture = () => undefined;
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const clickAt = (xPx: number, yPx: number): void => {
      canvas.dispatchEvent(new MouseEvent("pointermove", { clientX: xPx, clientY: yPx }));
      canvas.dispatchEvent(new MouseEvent("pointerdown", { clientX: xPx, clientY: yPx }));
      canvas.dispatchEvent(new MouseEvent("pointerup", { clientX: xPx, clientY: yPx }));
    };
    const title = (): string => root.querySelector(".grain-card h2")?.textContent ?? "";
    const table = JSON.parse(readFileSync(FIXTURE_DIR + "grains.json", "utf8")) as {
      grains: { id: number; neighbours: number[] }[];
    };

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "v" }));
    clickAt(400, 300);

    await expect.poll(title).toMatch(/^Grain \d+$/);
    const grain = table.grains.find(({ id }) => `Grain ${id}` === title());
    const neighbourCount = [...root.querySelectorAll(".grain-card dt")].find(
      (label) => label.textContent === "Neighbours",
    )?.nextElementSibling?.textContent;
    expect(neighbourCount).toBe(String(grain?.neighbours.length));

    const shown = title();
    clickAt(10, 10);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(title()).toBe(shown);
    root.remove();
  });
});

describe("opening another Bundle", () => {
  it("starts it with nothing selected, as a Gallery step does", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    mountApp(root, pageDependencies({ search: "?bundle=talk/cubic.bundle", fetchFile: fixtureFetch }));
    const status = () => root.querySelector("[role=status]")?.textContent;
    await expect.poll(status).toMatch(/dream3d/);
    const canvas = root.querySelector("canvas");
    if (canvas === null) {
      throw new Error("no canvas");
    }
    Object.defineProperties(canvas, { clientWidth: { value: 800 }, clientHeight: { value: 600 } });
    canvas.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 0, width: 800, height: 600 });
    canvas.setPointerCapture = () => undefined;
    await new Promise((resolve) => requestAnimationFrame(resolve));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "v" }));
    canvas.dispatchEvent(new MouseEvent("pointermove", { clientX: 400, clientY: 300 }));
    canvas.dispatchEvent(new MouseEvent("pointerdown", { clientX: 400, clientY: 300 }));
    canvas.dispatchEvent(new MouseEvent("pointerup", { clientX: 400, clientY: 300 }));
    const title = (): string => root.querySelector(".grain-card h2")?.textContent ?? "";
    await expect.poll(title).toMatch(/^Grain \d+$/);

    dropFiles(
      root,
      ["grains.json", "ids.bin", "scene.glb"].map((name) => new File([readFileSync(FIXTURE_DIR + name)], name)),
    );

    await expect.poll(() => root.querySelector(".grain-card")?.innerHTML).toBe("");
    expect(status()).toMatch(/dream3d$/);
    root.remove();
  });
});

/** Drop files onto element the way a browser does, as file entries of the drop's items. */
function dropFiles(element: HTMLElement, files: File[]): void {
  const drop = new Event("drop", { bubbles: true, cancelable: true });
  const items = files.map((file) => ({
    webkitGetAsEntry: () => ({
      isFile: true,
      file: (deliver: (file: File) => void) => deliver(file),
    }),
  }));
  Object.defineProperty(drop, "dataTransfer", { value: { items } });
  element.dispatchEvent(drop);
}
