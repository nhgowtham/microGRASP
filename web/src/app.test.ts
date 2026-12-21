/// <reference types="node" />
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { zipSync } from "fflate";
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
    toPngNow: () => new Blob([], { type: "image/png" }),
  }),
  search: "",
  ...overrides,
});

/**
 * A Gallery of two Microstructures, a and b, served from talk/, with the thumbnails given by name;
 * fetched lists what was asked for.
 */
function twoMicrostructureGallery(thumbnails: Record<string, unknown> = {}): {
  fetchFile: typeof fetch;
  fetched: string[];
} {
  const table = JSON.parse(readFileSync(FIXTURE_DIR + "grains.json", "utf8")) as {
    metadata: { source_file: string; meshes: { full: string; light: string } };
  };
  // As a Bundle whose full mesh is over the light budget: the light mesh is a file of its own.
  table.metadata.meshes = { full: "scene.glb", light: "scene_light.glb" };
  const files: Record<string, string | Uint8Array> = {
    "talk/gallery.json": JSON.stringify({
      gallery_format_version: 1,
      bundles: ["a", "b"].map((name) => ({
        path: `${name}.bundle`,
        source_file: `${name}.dream3d`,
        ...(name in thumbnails ? { thumbnail: thumbnails[name] } : {}),
      })),
    }),
  };
  for (const name of ["a", "b"]) {
    table.metadata.source_file = `${name}.dream3d`;
    files[`talk/${name}.bundle/grains.json`] = JSON.stringify(table);
    files[`talk/${name}.bundle/ids.bin`] = new Uint8Array(readFileSync(FIXTURE_DIR + "ids.bin"));
    files[`talk/${name}.bundle/scene.glb`] = new Uint8Array(readFileSync(FIXTURE_DIR + "scene.glb"));
    files[`talk/${name}.bundle/scene_light.glb`] = new Uint8Array(readFileSync(FIXTURE_DIR + "scene.glb"));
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

  it.each([
    { device: "a phone or tablet", touchFirstSmallScreen: true, mesh: "scene_light.glb", notMesh: "scene.glb" },
    { device: "a PC", touchFirstSmallScreen: false, mesh: "scene.glb", notMesh: "scene_light.glb" },
  ])("loads the mesh for $device from the Gallery and ?bundle=", async ({ touchFirstSmallScreen, mesh, notMesh }) => {
    const { fetchFile, fetched } = twoMicrostructureGallery();
    const queries: string[] = [];
    const matchMedia = (query: string) => {
      queries.push(query);
      return { matches: touchFirstSmallScreen };
    };
    const status = (root: HTMLElement) => root.querySelector("[role=status]")?.textContent;

    const galleryPage = document.createElement("div");
    mountApp(galleryPage, pageDependencies({ search: "?gallery=talk/gallery.json", fetchFile, matchMedia }));
    const bundlePage = document.createElement("div");
    mountApp(bundlePage, pageDependencies({ search: "?bundle=talk/b.bundle", fetchFile, matchMedia }));

    await expect.poll(() => centred(galleryPage)).toBe("a DREAM.3D");
    galleryPage.querySelector<HTMLElement>(".carousel-card[aria-current=true]")?.click();
    await expect.poll(() => status(galleryPage)).toBe("a.dream3d");
    await expect.poll(() => status(bundlePage)).toBe("b.dream3d");
    await expect.poll(() => fetched).toContain(`talk/b.bundle/${mesh}`); // preloaded by the Gallery
    expect(fetched).toContain(`talk/a.bundle/${mesh}`);
    expect(fetched.filter((url) => url.endsWith(notMesh))).toEqual([]);
    expect(queries.join(" ")).toMatch(/pointer: ?coarse/);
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

  it("adds a dropped raw file that the helper converted to the carousel, centred", async () => {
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

    await expect.poll(() => centred(root)).toBe("synthetic_cubic_24x20x16 DREAM.3D");
    expect(page(root)).toBe("import");
    expect(requested[0]).toBe(`${HELPER_URL}/convert?name=synthetic_cubic_24x20x16.dream3d`);
  });

  it("opens on the Import page, with the Gallery in ?gallery= as a carousel of names and source formats", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const { fetchFile } = twoMicrostructureGallery();

    mountApp(root, pageDependencies({ search: "?gallery=talk/gallery.json", fetchFile }));

    await expect.poll(() => cards(root)).toEqual(["a DREAM.3D", "b DREAM.3D"]);
    expect(page(root)).toBe("import");
    expect(centred(root)).toBe("a DREAM.3D");
    expect(root.querySelector("canvas")?.hidden).toBe(true);
    root.remove();
  });

  it("shows a Gallery entry's thumbnail on its card, named for the Microstructure, and only text without one", async () => {
    const root = document.createElement("div");
    // An older or hand-edited gallery.json may hold anything; a thumbnail that is not a path is ignored.
    const { fetchFile } = twoMicrostructureGallery({ a: "thumbs/a.webp", b: 7 });

    mountApp(root, pageDependencies({ search: "?gallery=talk/gallery.json", fetchFile }));

    await expect.poll(() => cards(root)).toEqual(["a DREAM.3D", "b DREAM.3D"]);
    const pictures = [...root.querySelectorAll(".carousel-card")].map((card) => {
      const picture = card.querySelector("img");
      return picture === null ? null : { src: picture.getAttribute("src"), alt: picture.alt };
    });
    expect(pictures).toEqual([{ src: "talk/thumbs/a.webp", alt: "a" }, null]);
  });

  it("moves the carousel with the arrow keys and opens the centred Microstructure in Navigate with Enter", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const { fetchFile } = twoMicrostructureGallery();
    mountApp(root, pageDependencies({ search: "?gallery=talk/gallery.json", fetchFile }));
    await expect.poll(() => centred(root)).toBe("a DREAM.3D");

    press("ArrowRight");
    expect(centred(root)).toBe("b DREAM.3D");
    press("ArrowLeft");
    press("ArrowLeft");
    expect(centred(root)).toBe("b DREAM.3D");
    press("Enter");

    expect(page(root)).toBe("visualize");
    expect(root.querySelector(".mode-name")?.textContent).toBe("Navigate");
    await expect.poll(() => status(root)).toBe("b.dream3d");
    expect(root.querySelector("canvas")?.hidden).toBe(false);
    root.remove();
  });

  it("moves the carousel to a clicked card, and opens the centred one when it is clicked", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const { fetchFile } = twoMicrostructureGallery();
    mountApp(root, pageDependencies({ search: "?gallery=talk/gallery.json", fetchFile }));
    await expect.poll(() => centred(root)).toBe("a DREAM.3D");
    const card = (text: string) =>
      [...root.querySelectorAll<HTMLElement>(".carousel-card")].find((element) => cardText(element) === text);

    card("b DREAM.3D")?.click();
    expect(centred(root)).toBe("b DREAM.3D");
    expect(page(root)).toBe("import");
    card("b DREAM.3D")?.click();

    expect(page(root)).toBe("visualize");
    await expect.poll(() => status(root)).toBe("b.dream3d");
    root.remove();
  });

  it("goes back to the Import page at the same position with the Back button and with Esc", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const { fetchFile } = twoMicrostructureGallery();
    mountApp(root, pageDependencies({ search: "?gallery=talk/gallery.json", fetchFile }));
    await expect.poll(() => centred(root)).toBe("a DREAM.3D");
    press("ArrowRight");
    press("Enter");
    await expect.poll(() => status(root)).toBe("b.dream3d");

    root.querySelector<HTMLButtonElement>(".page-back")?.click();
    expect(page(root)).toBe("import");
    expect(centred(root)).toBe("b DREAM.3D");
    press("Enter");
    expect(page(root)).toBe("visualize");
    press("Escape");

    expect(page(root)).toBe("import");
    expect(centred(root)).toBe("b DREAM.3D");
    root.remove();
  });

  it("opens the centred Microstructure with a palm push", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const { fetchFile } = twoMicrostructureGallery();
    const tracker = handTracker();
    mountApp(root, pageDependencies({ search: "?gallery=talk/gallery.json", fetchFile, startTracker: tracker.start }));
    await expect.poll(() => centred(root)).toBe("a DREAM.3D");
    press("ArrowRight");

    tracker.replay("import-palm-push.json");

    expect(page(root)).toBe("visualize");
    await expect.poll(() => status(root)).toBe("b.dream3d");
    root.remove();
  });

  it("moves the carousel with swipes of an open hand", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const { fetchFile } = twoMicrostructureGallery();
    let emit: (frame: HandFrame) => void = () => undefined;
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
    await expect.poll(() => centred(root)).toBe("a DREAM.3D");
    // navigate-swipes.json: a swipe to the presenter's right from 600 ms, one to their left from 2867 ms.
    const swipes = parseRecording(readFileSync(resolve("../tests/fixtures/hands/navigate-swipes.json"), "utf8"));
    const framesUpTo = (fromMs: number, toMs: number) =>
      swipes.frames.filter(({ timeMs }) => timeMs >= fromMs && timeMs < toMs).forEach((frame) => emit(frame));

    framesUpTo(0, 2000);
    expect(centred(root)).toBe("b DREAM.3D");
    framesUpTo(2000, Infinity);
    expect(centred(root)).toBe("a DREAM.3D");
    expect(page(root)).toBe("import");
    root.remove();
  });
});

describe("the published site", () => {
  it("opens on the Import page with the curated Gallery's six examples", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    // The site serves web/public/ at its root, so gallery/gallery.json is web/public/gallery/.
    const fetchFile: typeof fetch = (input) =>
      Promise.resolve(new Response(new Uint8Array(readFileSync(resolve("public", String(input))))));

    mountApp(root, pageDependencies({ galleryUrl: "gallery/gallery.json", fetchFile }));

    await expect.poll(() => cards(root)).toEqual([
      "neper_equiaxed_n120 Neper",
      "neper_elongated_n120 Neper",
      "dream3d_single_phase DREAM.3D",
      "dream3d_dual_phase DREAM.3D",
      "damask_voronoi_random DAMASK",
      "damask_voronoi_rolling DAMASK",
    ]);
    expect(page(root)).toBe("import");
    expect(centred(root)).toBe("neper_equiaxed_n120 Neper");
    root.remove();
  });

  it("opens every example on the Visualize page, and comes back round to the first", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const fetchFile: typeof fetch = (input) =>
      Promise.resolve(new Response(new Uint8Array(readFileSync(resolve("public", String(input))))));
    mountApp(root, pageDependencies({ galleryUrl: "gallery/gallery.json", fetchFile }));
    await expect.poll(() => cards(root)).toHaveLength(6);

    const opened: string[] = [];
    for (let position = 0; position < 6; position += 1) {
      press("Enter");
      await expect.poll(() => status(root), { timeout: 5000 }).toMatch(/^[\w.]+\.\w+$/);
      opened.push(status(root) ?? "");
      press("Escape");
      press("ArrowRight");
    }

    expect(opened).toEqual([
      "neper_equiaxed_n120.tesr",
      "neper_elongated_n120.tesr",
      "dream3d_single_phase.dream3d",
      "dream3d_dual_phase.dream3d",
      "damask_voronoi_random.vti",
      "damask_voronoi_rolling.vti",
    ]);
    expect(centred(root)).toBe("neper_equiaxed_n120 Neper");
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
    expect(page(root)).toBe("visualize");
    expect(fetched).not.toContain("gallery/gallery.json");
  });

  it("shows the curated Gallery on going back from a ?bundle= link", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const fetchFile: typeof fetch = (input) =>
      String(input).startsWith("gallery/")
        ? Promise.resolve(new Response(new Uint8Array(readFileSync(resolve("public", String(input))))))
        : fixtureFetch(input);
    mountApp(
      root,
      pageDependencies({ galleryUrl: "gallery/gallery.json", search: "?bundle=talk/cubic.bundle", fetchFile }),
    );
    await expect.poll(() => status(root)).toMatch(/dream3d$/);

    press("Escape");

    expect(page(root)).toBe("import");
    await expect.poll(() => centred(root)).toBe("neper_equiaxed_n120 Neper");
    root.remove();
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

  it("shows a small card beside each Grain added with Shift, dragged or not, following the camera", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    mountApp(root, pageDependencies({ search: "?bundle=talk/cubic.bundle", fetchFile: fixtureFetch }));
    await expect.poll(() => root.querySelector("[role=status]")?.textContent).toMatch(/dream3d/);
    const canvas = root.querySelector("canvas");
    if (canvas === null) {
      throw new Error("no canvas");
    }
    Object.defineProperties(canvas, { clientWidth: { value: 800 }, clientHeight: { value: 600 } });
    canvas.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 0, width: 800, height: 600 });
    canvas.setPointerCapture = () => undefined;
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const shiftDragFrom = async (xPx: number, yPx: number): Promise<void> => {
      canvas.dispatchEvent(new MouseEvent("pointermove", { clientX: xPx, clientY: yPx }));
      canvas.dispatchEvent(new MouseEvent("pointerdown", { clientX: xPx, clientY: yPx, shiftKey: true }));
      canvas.dispatchEvent(new MouseEvent("pointermove", { clientX: xPx, clientY: yPx - 150, shiftKey: true }));
      canvas.dispatchEvent(new MouseEvent("pointerup", { clientX: xPx, clientY: yPx - 150 }));
      // Let the Grain ease out of the way, so the next press finds another one.
      for (let frame = 0; frame < 30; frame += 1) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
    };
    const frames = async (count: number): Promise<void> => {
      for (let frame = 0; frame < count; frame += 1) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
    };
    const title = (): string => root.querySelector(".grain-card h2")?.textContent ?? "";
    const smallCards = (): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(".grain-label")];

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "v" }));
    await shiftDragFrom(400, 300);
    await expect.poll(title).toMatch(/^Grain \d+$/);
    const dragged = title();
    // A Shift-click with no drag adds the Grain now under the pointer, which stays in place.
    canvas.dispatchEvent(new MouseEvent("pointermove", { clientX: 400, clientY: 300 }));
    canvas.dispatchEvent(new MouseEvent("pointerdown", { clientX: 400, clientY: 300, shiftKey: true }));
    canvas.dispatchEvent(new MouseEvent("pointerup", { clientX: 400, clientY: 300 }));
    await expect.poll(title).not.toBe(dragged);

    expect(smallCards().map((card) => card.textContent)).toEqual([dragged, title()]);
    const [draggedCard, clickedCard] = smallCards();
    // Each card sits where its Grain is drawn: the dragged one higher up the view.
    const topOf = (card: HTMLElement | undefined): number => parseFloat(card?.style.top ?? "NaN");
    const leftOf = (card: HTMLElement | undefined): number => parseFloat(card?.style.left ?? "NaN");
    expect(topOf(draggedCard)).toBeLessThan(topOf(clickedCard));
    expect(draggedCard?.querySelector<HTMLElement>(".grain-swatch")?.style.backgroundColor).toMatch(/^rgb\(/);

    // Orbiting moves the cards with their Grains.
    const before = leftOf(draggedCard);
    canvas.dispatchEvent(new MouseEvent("pointerdown", { clientX: 100, clientY: 100 }));
    canvas.dispatchEvent(new MouseEvent("pointermove", { clientX: 300, clientY: 100 }));
    canvas.dispatchEvent(new MouseEvent("pointerup", { clientX: 300, clientY: 100 }));
    await frames(30);
    expect(leftOf(smallCards()[0])).not.toBeCloseTo(before, 1);
    root.remove();
  });
});

describe("opening another Bundle", () => {
  it("starts a dropped one with nothing selected once opened from the carousel, as a Gallery step does", async () => {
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

    await expect.poll(() => page(root)).toBe("import");
    press("Enter");
    await expect.poll(() => root.querySelector(".grain-card")?.innerHTML).toBe("");
    await expect.poll(status).toMatch(/dream3d$/);
    root.remove();
  });
});

/** A fake hand tracker: start goes in mountApp's dependencies; replay feeds it a hand recording. */
function handTracker(): { start: AppDependencies["startTracker"]; replay(name: string): void } {
  let emit: (frame: HandFrame) => void = () => undefined;
  return {
    start: (onFrame) => {
      emit = onFrame;
      return Promise.resolve();
    },
    replay: (name) =>
      parseRecording(readFileSync(resolve(`../tests/fixtures/hands/${name}`), "utf8")).frames.forEach((frame) =>
        emit(frame),
      ),
  };
}

describe("uploads", () => {
  /** The fixture Bundle zipped, as a user would drop or pick it. */
  const zippedBundle = (): File => {
    const files = Object.fromEntries(
      ["grains.json", "ids.bin", "scene.glb"].map((name) => [name, new Uint8Array(readFileSync(FIXTURE_DIR + name))]),
    );
    return new File([zipSync(files).slice()], "cubic.zip");
  };

  it("adds a dropped Bundle .zip to the carousel, centred, and opens it like the examples", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const { fetchFile } = twoMicrostructureGallery();
    mountApp(root, pageDependencies({ search: "?gallery=talk/gallery.json", fetchFile }));
    await expect.poll(() => centred(root)).toBe("a DREAM.3D");

    dropFiles(root, [zippedBundle()]);

    await expect.poll(() => centred(root)).toBe("synthetic_cubic_24x20x16 DREAM.3D");
    expect(cards(root)).toEqual(["a DREAM.3D", "b DREAM.3D", "synthetic_cubic_24x20x16 DREAM.3D"]);
    expect(page(root)).toBe("import");
    press("Enter");
    expect(page(root)).toBe("visualize");
    await expect.poll(() => status(root)).toBe("synthetic_cubic_24x20x16.dream3d");
    root.remove();
  });

  it("adds a picked Bundle .zip to the carousel, centred, with no Gallery to join", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    mountApp(root, pageDependencies());
    const picker = root.querySelector<HTMLInputElement>("input[type=file]");
    if (picker === null) {
      throw new Error("no file picker");
    }

    Object.defineProperty(picker, "files", { value: [zippedBundle()] });
    picker.dispatchEvent(new Event("change"));

    await expect.poll(() => centred(root)).toBe("synthetic_cubic_24x20x16 DREAM.3D");
    root.querySelector<HTMLElement>(".carousel-card[aria-current=true]")?.click();
    expect(page(root)).toBe("visualize");
    await expect.poll(() => status(root)).toBe("synthetic_cubic_24x20x16.dream3d");
    root.remove();
  });

  it("goes back to the Import page to show a Bundle dropped on the Visualize page", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const { fetchFile } = twoMicrostructureGallery();
    mountApp(root, pageDependencies({ search: "?gallery=talk/gallery.json", fetchFile }));
    await expect.poll(() => centred(root)).toBe("a DREAM.3D");
    press("Enter");
    await expect.poll(() => status(root)).toBe("a.dream3d");

    dropFiles(root, [zippedBundle()]);

    await expect.poll(() => centred(root)).toBe("synthetic_cubic_24x20x16 DREAM.3D");
    expect(page(root)).toBe("import");
    root.remove();
  });

  it("forgets uploads on a reload", async () => {
    const first = document.createElement("div");
    document.body.append(first);
    const { fetchFile } = twoMicrostructureGallery();
    mountApp(first, pageDependencies({ search: "?gallery=talk/gallery.json", fetchFile }));
    await expect.poll(() => centred(first)).toBe("a DREAM.3D");
    dropFiles(first, [zippedBundle()]);
    await expect.poll(() => cards(first)).toHaveLength(3);
    first.remove();

    const reloaded = document.createElement("div");
    document.body.append(reloaded);
    mountApp(reloaded, pageDependencies({ search: "?gallery=talk/gallery.json", fetchFile }));

    await expect.poll(() => cards(reloaded)).toEqual(["a DREAM.3D", "b DREAM.3D"]);
    reloaded.remove();
  });
});

describe("EBSD slice-stack upload", () => {
  const slices = (): File[] => [new File(["slice one"], "scan_1.ctf"), new File(["slice two"], "scan_2.ctf")];

  /**
   * A helper whose /reconstruct answer the test sends line by line, serving the fixture Bundle
   * (as a Reconstruction of sourceFile) for the result; sent holds the bodies posted to it.
   */
  function reconstructingHelper(sourceFile = "nickel_stack"): {
    fetchFile: typeof fetch;
    sent: Blob[];
    send(line: object): void;
    end(): void;
  } {
    let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
    const answer = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c) });
    const sent: Blob[] = [];
    const fetchFile: typeof fetch = (input, init) => {
      const url = String(input);
      if (url === `${HELPER_URL}/reconstruct`) {
        sent.push(init?.body as Blob);
        return Promise.resolve(new Response(answer));
      }
      const name = url.replace(`${HELPER_URL}/bundles/abc/`, "");
      if (name === "grains.json") {
        const table = JSON.parse(readFileSync(FIXTURE_DIR + name, "utf8")) as {
          metadata: { source_file: string; reconstruction: object | null };
        };
        table.metadata.source_file = sourceFile;
        table.metadata.reconstruction = { slice_spacing_um: 1.5, threshold_deg: 5 };
        return Promise.resolve(Response.json(table));
      }
      return Promise.resolve(new Response(new Uint8Array(readFileSync(FIXTURE_DIR + name))));
    };
    return {
      fetchFile,
      sent,
      send: (line) => controller?.enqueue(new TextEncoder().encode(JSON.stringify(line) + "\n")),
      end: () => controller?.close(),
    };
  }

  /** The form asking for the Reconstruction settings, or null when it is not shown. */
  const form = (root: HTMLElement): HTMLFormElement | null =>
    root.querySelector<HTMLFormElement>(".reconstruction-form:not([hidden])");

  const field = (root: HTMLElement, name: string): HTMLInputElement => {
    const input = root.querySelector<HTMLInputElement>(`.reconstruction-form input[name=${name}]`);
    if (input === null) {
      throw new Error(`no ${name} field`);
    }
    return input;
  };

  /** Fill in the slice spacing and press Reconstruct. */
  const reconstruct = (root: HTMLElement, spacingUm: string): void => {
    field(root, "spacing").value = spacingUm;
    form(root)?.requestSubmit();
  };

  /** What the centred card says about its Reconstruction. */
  const progress = (root: HTMLElement): string | null | undefined =>
    root.querySelector(".carousel-card[aria-current=true] .carousel-progress")?.textContent;

  it("asks for the slice spacing and threshold (5°) for a dropped folder of slices", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    mountApp(root, pageDependencies({ fetchFile: reconstructingHelper().fetchFile }));

    dropFolder(root, "nickel_stack", slices());

    await expect.poll(() => form(root)).not.toBeNull();
    expect(form(root)?.textContent).toMatch(/nickel_stack/);
    expect(field(root, "spacing").value).toBe("");
    expect(field(root, "spacing").required).toBe(true);
    expect(field(root, "threshold").value).toBe("5");
    expect(cards(root)).toEqual([]);
    root.remove();
  });

  it("asks the same for a dropped folder of EDAX .ang slices", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    mountApp(root, pageDependencies({ fetchFile: reconstructingHelper().fetchFile }));

    dropFolder(root, "edax_stack", [new File(["one"], "scan_1.ang"), new File(["two"], "scan_2.ANG")]);

    await expect.poll(() => form(root)).not.toBeNull();
    expect(form(root)?.textContent).toMatch(/edax_stack \(2 slices\)/);
    root.remove();
  });

  it("asks for the settings for a dropped h5ebsd file, then sends that file alone to be reconstructed", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const helper = reconstructingHelper();
    mountApp(root, pageDependencies({ fetchFile: helper.fetchFile }));

    dropFiles(root, [new File(["bruker scans"], "nickel.h5")]);

    await expect.poll(() => form(root)).not.toBeNull();
    expect(form(root)?.textContent).toMatch(/nickel \(h5ebsd, one scan per slice\)/);
    expect(field(root, "spacing").value).toBe("");
    reconstruct(root, "1.5");
    await expect.poll(() => helper.sent).toHaveLength(1);
    const [manifest] = (await helper.sent[0]?.text())?.split("\n") ?? [];
    expect(JSON.parse(manifest ?? "")).toMatchObject({
      name: "nickel",
      files: [{ name: "nickel.h5", size: 12 }],
      slice_spacing_um: 1.5,
    });
    root.remove();
  });

  it("asks for the settings for a dropped .hdf5 file the helper finds to be an h5ebsd slice stack", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const helper = reconstructingHelper();
    const converting: typeof fetch = (input, init) =>
      String(input).startsWith(`${HELPER_URL}/convert`)
        ? Promise.resolve(Response.json({ slice_stack: true }))
        : helper.fetchFile(input, init);
    mountApp(root, pageDependencies({ fetchFile: converting }));

    dropFiles(root, [new File(["bruker scans"], "nickel.hdf5")]);

    await expect.poll(() => form(root)).not.toBeNull();
    expect(form(root)?.textContent).toMatch(/nickel \(h5ebsd, one scan per slice\)/);
    reconstruct(root, "2");
    await expect.poll(() => helper.sent).toHaveLength(1);
    const [manifest] = (await helper.sent[0]?.text())?.split("\n") ?? [];
    expect(JSON.parse(manifest ?? "")).toMatchObject({ files: [{ name: "nickel.hdf5" }], slice_spacing_um: 2 });
    root.remove();
  });

  it("does not reconstruct with a slice spacing of 0", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const helper = reconstructingHelper();
    mountApp(root, pageDependencies({ fetchFile: helper.fetchFile }));
    dropFolder(root, "nickel_stack", slices());
    await expect.poll(() => form(root)).not.toBeNull();

    reconstruct(root, "0");

    expect(form(root)).not.toBeNull();
    expect(cards(root)).toEqual([]);
    expect(helper.sent).toEqual([]);
    root.remove();
  });

  it("leaves Enter on the form's buttons to the form, opening nothing behind it", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const helper = reconstructingHelper();
    mountApp(root, pageDependencies({ search: "?gallery=talk/gallery.json", fetchFile: routeTo(helper.fetchFile) }));
    await expect.poll(() => centred(root)).toBe("a DREAM.3D");
    dropFolder(root, "nickel_stack", slices());
    await expect.poll(() => form(root)).not.toBeNull();

    const button = root.querySelector(".reconstruction-form button[type=submit]");
    button?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));

    expect(page(root)).toBe("import");
    root.remove();
  });

  it("shows a progress card naming each step as the helper reports it, then the new Microstructure", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const helper = reconstructingHelper();
    mountApp(root, pageDependencies({ search: "?gallery=talk/gallery.json", fetchFile: routeTo(helper.fetchFile) }));
    await expect.poll(() => centred(root)).toBe("a DREAM.3D");
    dropFolder(root, "nickel_stack", slices());
    await expect.poll(() => form(root)).not.toBeNull();

    reconstruct(root, "1.5");

    expect(form(root)).toBeNull();
    await expect.poll(() => progress(root)).toMatch(/sending/i);
    helper.send({ step: "reconstructing" });
    await expect.poll(() => progress(root)).toMatch(/Reconstructing/);
    helper.send({ step: "meshing" });
    await expect.poll(() => progress(root)).toMatch(/Meshing/);
    helper.send({ step: "bundle" });
    await expect.poll(() => progress(root)).toMatch(/Bundle/);
    helper.send({ bundle: "/bundles/abc/", cached: false });
    helper.end();
    await expect.poll(() => centred(root)).toBe("nickel_stack EBSD slices");
    expect(cards(root)).toEqual(["a DREAM.3D", "b DREAM.3D", "nickel_stack EBSD slices"]);
    const [manifest] = (await helper.sent[0]?.text())?.split("\n") ?? [];
    expect(JSON.parse(manifest ?? "")).toMatchObject({
      name: "nickel_stack",
      slice_spacing_um: 1.5,
      threshold_deg: 5,
    });
    press("Enter");
    expect(page(root)).toBe("visualize");
    await expect.poll(() => status(root)).toBe("nickel_stack");
    root.remove();
  });

  it("names a Reconstructed folder whole, dots and all, with EBSD slices as its format", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const helper = reconstructingHelper("ni_0.5um");
    mountApp(root, pageDependencies({ fetchFile: helper.fetchFile }));
    dropFolder(root, "ni_0.5um", slices());
    await expect.poll(() => form(root)).not.toBeNull();
    reconstruct(root, "1.5");
    await expect.poll(() => root.querySelector(".carousel-name")?.textContent).toBe("ni_0.5um");

    helper.send({ bundle: "/bundles/abc/", cached: false });
    helper.end();

    await expect.poll(() => centred(root)).toBe("ni_0.5um EBSD slices");
    root.remove();
  });

  it("shows why the Reconstruction failed on the card, and stays on the Import page on Enter", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const helper = reconstructingHelper();
    mountApp(root, pageDependencies({ fetchFile: helper.fetchFile }));
    dropFolder(root, "one_map", [new File(["map"], "scan_1.ctf")]);
    await expect.poll(() => form(root)).not.toBeNull();
    reconstruct(root, "1.5");

    helper.send({ error: "one_map/scan_1.ctf: a single 2D EBSD map, not a 3D Microstructure" });
    helper.end();

    await expect.poll(() => progress(root)).toMatch(/one_map\/scan_1\.ctf: a single 2D EBSD map/);
    expect(root.querySelector(".carousel-card[aria-current=true]")?.hasAttribute("data-failed")).toBe(true);
    press("Enter");
    expect(page(root)).toBe("import");
    root.remove();
  });

  it("shows on the card that DREAM.3D is needed", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const helper = reconstructingHelper();
    mountApp(root, pageDependencies({ fetchFile: helper.fetchFile }));
    dropFolder(root, "nickel_stack", slices());
    await expect.poll(() => form(root)).not.toBeNull();
    reconstruct(root, "1.5");

    helper.send({ step: "reconstructing" });
    helper.send({ error: "DREAM.3D 6.5's PipelineRunner was not found; get it from https://dream3d.bluequartz.net/Download/" });
    helper.end();

    await expect.poll(() => progress(root)).toMatch(/DREAM\.3D 6\.5.*https:\/\/dream3d\.bluequartz\.net\/Download\//);
    root.remove();
  });

  it("shows on the card how to reconstruct the stack when the helper is not running", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    mountApp(root, pageDependencies({ fetchFile: () => Promise.reject(new TypeError("Failed to fetch")) }));
    dropFolder(root, "nickel_stack", slices());
    await expect.poll(() => form(root)).not.toBeNull();

    reconstruct(root, "1.5");

    await expect.poll(() => progress(root)).toMatch(/micrograsp serve.*micrograsp convert nickel_stack --spacing/);
    root.remove();
  });

  it("keeps the progress card when the Gallery finishes loading after the drop", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const helper = reconstructingHelper();
    let galleryLoaded: () => void = () => undefined;
    const gallery = twoMicrostructureGallery();
    const slowGallery: typeof fetch = (input, init) =>
      String(input).startsWith("talk/gallery.json")
        ? new Promise((resolve) => (galleryLoaded = () => resolve(gallery.fetchFile(input, init))))
        : routeTo(helper.fetchFile, gallery.fetchFile)(input, init);
    mountApp(root, pageDependencies({ search: "?gallery=talk/gallery.json", fetchFile: slowGallery }));
    dropFolder(root, "nickel_stack", slices());
    await expect.poll(() => form(root)).not.toBeNull();
    reconstruct(root, "1.5");
    helper.send({ step: "meshing" });
    await expect.poll(() => progress(root)).toMatch(/Meshing/);

    galleryLoaded();

    await expect.poll(() => cards(root)).toHaveLength(3);
    expect(progress(root)).toMatch(/Meshing/);
    helper.send({ step: "bundle" });
    await expect.poll(() => progress(root)).toMatch(/Bundle/);
    helper.send({ bundle: "/bundles/abc/", cached: false });
    helper.end();
    await expect.poll(() => centred(root)).toBe("nickel_stack EBSD slices");
    root.remove();
  });
});

/** Send helper URLs to helper and everything else to the two-Microstructure Gallery (or other). */
function routeTo(helper: typeof fetch, other: typeof fetch = twoMicrostructureGallery().fetchFile): typeof fetch {
  return (input, init) => (String(input).startsWith(HELPER_URL) ? helper(input, init) : other(input, init));
}

const press = (key: string): void => {
  document.dispatchEvent(new KeyboardEvent("keydown", { key }));
};

const status = (root: HTMLElement): string | undefined => root.querySelector(".status")?.textContent;

/** The page shown: "import" or "visualize". */
const page = (root: HTMLElement): string | undefined => root.dataset.page;

/** What a carousel card shows: its name and source format. */
const cardText = (card: Element): string =>
  `${card.querySelector(".carousel-name")?.textContent} ${card.querySelector(".carousel-format")?.textContent}`;

/** The carousel's cards, in Gallery order. */
const cards = (root: HTMLElement): string[] => [...root.querySelectorAll(".carousel-card")].map(cardText);

/** The centred carousel card. */
const centred = (root: HTMLElement): string | undefined => {
  const card = root.querySelector(".carousel-card[aria-current=true]");
  return card === null ? undefined : cardText(card);
};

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

/** Drop a folder of files onto element the way a browser does, as a directory entry. */
function dropFolder(element: HTMLElement, name: string, files: File[]): void {
  const drop = new Event("drop", { bubbles: true, cancelable: true });
  const children = files.map((file) => ({
    isFile: true,
    isDirectory: false,
    name: file.name,
    file: (deliver: (file: File) => void) => deliver(file),
  }));
  const folder = {
    isFile: false,
    isDirectory: true,
    name,
    createReader: () => {
      let batches = [children, []];
      return {
        readEntries: (deliver: (entries: unknown[]) => void) => {
          const [batch = [], ...rest] = batches;
          batches = rest;
          deliver(batch);
        },
      };
    },
  };
  Object.defineProperty(drop, "dataTransfer", { value: { items: [{ webkitGetAsEntry: () => folder }] } });
  element.dispatchEvent(drop);
}
