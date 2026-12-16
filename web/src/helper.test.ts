// @vitest-environment node
/// <reference types="node" />
// Raw files go to the local helper (`micrograsp serve`), which converts them and serves the Bundle.
// The helper is faked at the network boundary; tests/test_serve.py checks the real one.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { HELPER_URL, loadBundleFromHelper } from "./helper";

const FIXTURE_DIR = fileURLToPath(
  new URL("../../tests/fixtures/bundles/synthetic_cubic_24x20x16.bundle/", import.meta.url),
);
const SOURCE_FILE = "synthetic_cubic_24x20x16.dream3d";
const rawFile = new File([new Uint8Array(16)], SOURCE_FILE);

/** A helper that answers like `micrograsp serve`, serving the fixture Bundle as its conversion. */
function fakeHelper(sent: { url: string; body: unknown }[] = []): typeof fetch {
  return (input, init) => {
    const url = String(input);
    sent.push({ url, body: init?.body });
    if (url.startsWith(`${HELPER_URL}/convert`)) {
      return Promise.resolve(Response.json({ bundle: "/bundles/abc/", cached: false }));
    }
    const name = url.replace(`${HELPER_URL}/bundles/abc/`, "");
    return Promise.resolve(new Response(new Uint8Array(readFileSync(FIXTURE_DIR + name))));
  };
}

describe("loadBundleFromHelper", () => {
  it("has the helper convert a raw file and opens the Bundle it serves", async () => {
    const sent: { url: string; body: unknown }[] = [];

    const bundle = await loadBundleFromHelper(rawFile, fakeHelper(sent));

    expect(bundle.sourceFile).toBe(SOURCE_FILE);
    expect(bundle.meshes.size).toBe(bundle.grains.length);
    expect(sent[0]).toEqual({ url: `${HELPER_URL}/convert?name=${SOURCE_FILE}`, body: rawFile });
  });

  it("explains how to convert the file when the helper is not running", async () => {
    const noHelper: typeof fetch = () => Promise.reject(new TypeError("Failed to fetch"));

    await expect(loadBundleFromHelper(rawFile, noHelper)).rejects.toThrow(
      /micrograsp serve.*micrograsp convert synthetic_cubic_24x20x16\.dream3d/s,
    );
  });

  it("passes on the helper's reason when it cannot convert the file", async () => {
    const refusing: typeof fetch = () =>
      Promise.resolve(new Response("notes.txt: unsupported file type '.txt'", { status: 422 }));

    await expect(loadBundleFromHelper(new File(["x"], "notes.txt"), refusing)).rejects.toThrow(
      /Could not convert notes\.txt: notes\.txt: unsupported file type '\.txt'/,
    );
  });
});
