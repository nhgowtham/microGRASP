// @vitest-environment node
/// <reference types="node" />
// Raw files go to the local helper (`micrograsp serve`), which converts them and serves the Bundle.
// The helper is faked at the network boundary; tests/test_serve.py checks the real one.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { HELPER_URL, loadBundleFromHelper, reconstructOnHelper, SLICE_STACK } from "./helper";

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

    if (bundle === SLICE_STACK) {
      throw new Error("a Bundle was expected");
    }
    expect(bundle.sourceFile).toBe(SOURCE_FILE);
    expect(bundle.meshes.size).toBe(bundle.grains.length);
    expect(sent[0]).toEqual({ url: `${HELPER_URL}/convert?name=${SOURCE_FILE}`, body: rawFile });
  });

  it("says when the helper finds the file to be an h5ebsd slice stack, to reconstruct instead", async () => {
    const answering: typeof fetch = () => Promise.resolve(Response.json({ slice_stack: true }));

    await expect(loadBundleFromHelper(new File(["x"], "nickel.hdf5"), answering)).resolves.toBe(SLICE_STACK);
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

/** An answer of JSON lines that the test sends one at a time, as the helper does while it works. */
function lineStream(): { body: ReadableStream<Uint8Array>; send(line: object): void; end(): void } {
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  const body = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c) });
  return {
    body,
    send: (line) => controller?.enqueue(new TextEncoder().encode(JSON.stringify(line) + "\n")),
    end: () => controller?.close(),
  };
}

describe("reconstructOnHelper", () => {
  const slices = [new File(["first slice"], "scan_1.ctf"), new File(["second"], "scan_2.ctf")];
  const stack = { name: "nickel_stack", files: slices, sliceSpacingUm: 1.5, thresholdDeg: 5 };

  it("sends the slices with a manifest, reports each step as it comes and opens the Bundle", async () => {
    const answer = lineStream();
    const sent: { url: string; body: unknown }[] = [];
    const bundleServer = fakeHelper();
    const helper: typeof fetch = (input, init) => {
      const url = String(input);
      sent.push({ url, body: init?.body });
      return url === `${HELPER_URL}/reconstruct`
        ? Promise.resolve(new Response(answer.body))
        : bundleServer(input, init);
    };
    const steps: string[] = [];

    const reconstructed = reconstructOnHelper(stack, (step) => steps.push(step), helper);
    answer.send({ step: "reconstructing" });
    await expect.poll(() => steps).toEqual(["reconstructing"]);
    answer.send({ step: "meshing" });
    answer.send({ step: "bundle" });
    answer.send({ bundle: "/bundles/abc/", cached: false });
    answer.end();
    const bundle = await reconstructed;

    expect(steps).toEqual(["reconstructing", "meshing", "bundle"]);
    expect(bundle.sourceFile).toBe(SOURCE_FILE);
    const body = sent[0]?.body;
    if (!(body instanceof Blob)) {
      throw new Error("the slices were not sent as one body");
    }
    const [manifest, ...rest] = (await body.text()).split("\n");
    expect(JSON.parse(manifest ?? "")).toEqual({
      name: "nickel_stack",
      files: [
        { name: "scan_1.ctf", size: 11 },
        { name: "scan_2.ctf", size: 6 },
      ],
      slice_spacing_um: 1.5,
      threshold_deg: 5,
    });
    expect(rest.join("\n")).toBe("first slicesecond");
  });

  it("passes on the helper's reason when the Reconstruction fails", async () => {
    const answer = lineStream();
    answer.send({ step: "reconstructing" });
    answer.send({ error: "DREAM.3D 6.5's PipelineRunner was not found" });
    answer.end();

    await expect(
      reconstructOnHelper(stack, () => undefined, () => Promise.resolve(new Response(answer.body))),
    ).rejects.toThrow(/Could not convert nickel_stack: DREAM\.3D 6\.5's PipelineRunner was not found/);
  });

  it("says the Reconstruction stopped when the helper's answer ends without a Bundle", async () => {
    const answer = lineStream();
    answer.send({ step: "reconstructing" });
    answer.end();

    await expect(
      reconstructOnHelper(stack, () => undefined, () => Promise.resolve(new Response(answer.body))),
    ).rejects.toThrow(/nickel_stack.*stopped/);
  });

  it("explains how to reconstruct the stack when the helper is not running", async () => {
    const noHelper: typeof fetch = () => Promise.reject(new TypeError("Failed to fetch"));

    await expect(reconstructOnHelper(stack, () => undefined, noHelper)).rejects.toThrow(
      /micrograsp serve.*micrograsp convert nickel_stack --spacing/s,
    );
  });
});
