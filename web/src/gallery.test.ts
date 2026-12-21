// @vitest-environment node
/// <reference types="node" />
// Bundle-load seam: a Gallery (gallery.json, as `micrograsp gallery` writes it) of Bundles
// written by the Python Convert step, stepped through with its next Bundle preloaded.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { openGallery } from "./gallery";

const FIXTURE_DIR = fileURLToPath(
  new URL("../../tests/fixtures/bundles/synthetic_cubic_24x20x16.bundle/", import.meta.url),
);

/** The fixture Bundle's files under prefix, its grain table naming sourceFile as its source. */
function bundleFiles(prefix: string, sourceFile: string): Record<string, Uint8Array> {
  const table = JSON.parse(readFileSync(FIXTURE_DIR + "grains.json", "utf8")) as {
    metadata: { source_file: string };
  };
  table.metadata.source_file = sourceFile;
  return {
    [`${prefix}grains.json`]: new TextEncoder().encode(JSON.stringify(table)),
    [`${prefix}ids.bin`]: new Uint8Array(readFileSync(FIXTURE_DIR + "ids.bin")),
    [`${prefix}scene.glb`]: new Uint8Array(readFileSync(FIXTURE_DIR + "scene.glb")),
  };
}

function galleryJson(paths: string[], version = 1): Uint8Array {
  const bundles = paths.map((path) => ({ path, source_file: `${path}.dream3d` }));
  return new TextEncoder().encode(JSON.stringify({ gallery_format_version: version, bundles }));
}

/** A fetch serving files under https://example.org/ (404 otherwise) that logs what it served. */
function fakeFetch(files: Record<string, Uint8Array>): { fetchFile: typeof fetch; fetched: string[] } {
  const fetched: string[] = [];
  const fetchFile: typeof fetch = (input) => {
    const path = String(input).replace("https://example.org/", "");
    fetched.push(path);
    const body = files[path];
    return Promise.resolve(
      body === undefined ? new Response(null, { status: 404 }) : new Response(body.slice()),
    );
  };
  return { fetchFile, fetched };
}

function threeBundleTalk(): ReturnType<typeof fakeFetch> {
  return fakeFetch({
    "talk/gallery.json": galleryJson(["a.bundle", "b.bundle", "c.bundle"]),
    ...bundleFiles("talk/a.bundle/", "a.dream3d"),
    ...bundleFiles("talk/b.bundle/", "b.dream3d"),
    ...bundleFiles("talk/c.bundle/", "c.dream3d"),
  });
}

describe("a Gallery", () => {
  it("opens on its first Microstructure", async () => {
    const { fetchFile } = threeBundleTalk();

    const gallery = await openGallery("https://example.org/talk/gallery.json", fetchFile);

    expect(gallery.size).toBe(3);
    expect(gallery.index).toBe(0);
    expect((await gallery.current()).sourceFile).toBe("a.dream3d");
  });

  it("steps to the next and previous Microstructure, wrapping round at either end", async () => {
    const { fetchFile } = threeBundleTalk();
    const gallery = await openGallery("https://example.org/talk/gallery.json", fetchFile);

    expect((await gallery.step(1)).sourceFile).toBe("b.dream3d");
    expect((await gallery.step(1)).sourceFile).toBe("c.dream3d");
    expect((await gallery.step(1)).sourceFile).toBe("a.dream3d");
    expect((await gallery.step(-1)).sourceFile).toBe("c.dream3d");
    expect(gallery.index).toBe(2);
  });

  it("preloads the next Microstructure, so stepping to it downloads nothing", async () => {
    const { fetchFile, fetched } = threeBundleTalk();
    const gallery = await openGallery("https://example.org/talk/gallery.json", fetchFile);
    await gallery.current();
    await expect.poll(() => fetched).toContain("talk/b.bundle/scene.glb");
    const fetchedBeforeStep = fetched.length;

    await gallery.step(1);
    const fetchedByStep = fetched.slice(fetchedBeforeStep);

    expect(fetchedByStep.filter((path) => path.startsWith("talk/b.bundle/"))).toEqual([]);
    // Showing b preloads c in turn.
    await expect.poll(() => fetched).toContain("talk/c.bundle/scene.glb");
  });

  it("finds Bundles relative to gallery.json", async () => {
    const { fetchFile } = fakeFetch({
      "gallery.json": galleryJson(["talks/a.bundle"]),
      ...bundleFiles("talks/a.bundle/", "a.dream3d"),
    });

    const gallery = await openGallery("https://example.org/gallery.json", fetchFile);

    expect((await gallery.current()).sourceFile).toBe("a.dream3d");
  });

  it("tries a Microstructure that failed to load again when it is stepped to again", async () => {
    const files = {
      "talk/gallery.json": galleryJson(["a.bundle", "b.bundle"]),
      ...bundleFiles("talk/a.bundle/", "a.dream3d"),
    };
    const { fetchFile } = fakeFetch(files);
    const gallery = await openGallery("https://example.org/talk/gallery.json", fetchFile);

    await expect(gallery.step(1)).rejects.toThrow(/Could not download/);
    Object.assign(files, bundleFiles("talk/b.bundle/", "b.dream3d"));
    await gallery.step(1);

    expect((await gallery.step(1)).sourceFile).toBe("b.dream3d");
  });

  it("knows which Microstructures are Reconstructions from EBSD slices", async () => {
    const bundles = [
      { path: "a.bundle", source_file: "a.dream3d" },
      { path: "ni.bundle", source_file: "ni_0.5um", reconstructed: true },
    ];
    const { fetchFile } = fakeFetch({
      "gallery.json": new TextEncoder().encode(JSON.stringify({ gallery_format_version: 1, bundles })),
    });

    const gallery = await openGallery("https://example.org/gallery.json", fetchFile);

    expect(gallery.entries.map(({ reconstructed }) => reconstructed)).toEqual([false, true]);
  });

  it("refuses a Gallery with a newer format version, saying why", async () => {
    const { fetchFile } = fakeFetch({ "gallery.json": galleryJson(["a.bundle"], 2) });

    await expect(openGallery("https://example.org/gallery.json", fetchFile)).rejects.toThrow(
      /Gallery has format version 2, which is newer/,
    );
  });

  it("refuses a Gallery with no Bundles", async () => {
    const { fetchFile } = fakeFetch({ "gallery.json": galleryJson([]) });

    await expect(openGallery("https://example.org/gallery.json", fetchFile)).rejects.toThrow(
      /no Bundles/,
    );
  });
});
