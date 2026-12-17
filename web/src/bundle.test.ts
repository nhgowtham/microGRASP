// @vitest-environment node
/// <reference types="node" />
// Bundle-load seam: Bundles written by the Python Convert step open in the web loader.
// The fixture is the Bundle of examples/dream3d/synthetic_cubic_24x20x16.dream3d;
// tests/test_bundle_fixture.py keeps it in step with what `micrograsp convert` writes.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { loadBundleFromFiles, loadBundleFromUrl, type Bundle } from "./bundle";

const FIXTURE_DIR = fileURLToPath(
  new URL("../../tests/fixtures/bundles/synthetic_cubic_24x20x16.bundle/", import.meta.url),
);
const FILE_NAMES = ["grains.json", "ids.bin", "scene.glb"] as const;

function fixtureBytes(name: string): Uint8Array {
  return new Uint8Array(readFileSync(FIXTURE_DIR + name));
}

/** The grain table as Python wrote it: the independent truth the loaded Bundle is checked against. */
const table = JSON.parse(new TextDecoder().decode(fixtureBytes("grains.json"))) as {
  metadata: { source_file: string; spacing_um: number[]; origin_um: number[]; id_volume: { shape_zyx: number[] } };
  grains: { id: number; colours: { ipf_z: number[] } }[];
};

/** A fetch that serves the given files under https://example.org/, and 404 for anything else. */
function fakeFetch(files: Record<string, Uint8Array>): typeof fetch {
  return (input) => {
    const url = String(input);
    const path = url.replace("https://example.org/", "");
    const body = files[path];
    return Promise.resolve(
      body === undefined ? new Response(null, { status: 404 }) : new Response(body.slice()),
    );
  };
}

function fixtureFiles(prefix: string): Record<string, Uint8Array> {
  return Object.fromEntries(FILE_NAMES.map((name) => [prefix + name, fixtureBytes(name)]));
}

function expectFixtureBundle(bundle: Bundle): void {
  expect(bundle.sourceFile).toBe(table.metadata.source_file);
  expect(bundle.phases).toEqual([{ id: 1, laueGroup: "m-3m" }]);
  expect(bundle.grains.map((grain) => grain.id)).toEqual(table.grains.map((grain) => grain.id));
  expect(bundle.grains[0]?.colours.ipfZ).toEqual(table.grains[0]?.colours.ipf_z);
  expect([...bundle.meshes.keys()].sort((a, b) => a - b)).toEqual(
    table.grains.map((grain) => grain.id).sort((a, b) => a - b),
  );
  // The grain-ID volume, decoded from zstd: x varies fastest, then y, then z. Grain IDs at
  // (z, y, x) as Python's zstandard and numpy read the fixture's ids.bin.
  const idAt = (z: number, y: number, x: number) => bundle.idVolume[(z * 20 + y) * 24 + x];
  expect(bundle.idVolume).toHaveLength(16 * 20 * 24);
  expect([idAt(8, 2, 3), idAt(8, 10, 12), idAt(3, 5, 18), idAt(12, 15, 4), idAt(15, 10, 12)]).toEqual([
    15, 3, 19, 12, 2,
  ]);
  // Every decoded vertex lies inside the Microstructure's box (give or take one voxel, which
  // surface nets and smoothing may stray by), so the meshopt streams decoded to positions in µm.
  const [nz = 0, ny = 0, nx = 0] = table.metadata.id_volume.shape_zyx;
  const [sx = 0, sy = 0, sz = 0] = table.metadata.spacing_um;
  const [ox = 0, oy = 0, oz = 0] = table.metadata.origin_um;
  const boxMinUm = [ox - sx, oy - sy, oz - sz];
  const boxMaxUm = [ox + (nx + 1) * sx, oy + (ny + 1) * sy, oz + (nz + 1) * sz];
  for (const geometry of bundle.meshes.values()) {
    const positions = geometry.getAttribute("position");
    expect(positions.count).toBeGreaterThan(0);
    expect(geometry.getIndex()?.count ?? 0).toBeGreaterThan(0);
    geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    expect(box?.min.toArray().every((value, axis) => value >= (boxMinUm[axis] ?? 0))).toBe(true);
    expect(box?.max.toArray().every((value, axis) => value <= (boxMaxUm[axis] ?? 0))).toBe(true);
  }
}

describe("loading a Bundle", () => {
  it("opens a Bundle folder from a URL", async () => {
    const fetchBundle = fakeFetch(fixtureFiles("talk/cubic.bundle/"));

    const bundle = await loadBundleFromUrl("https://example.org/talk/cubic.bundle", fetchBundle);

    expectFixtureBundle(bundle);
  });

  it("opens a zipped Bundle from a URL", async () => {
    const zipped = zipSync(fixtureFiles("cubic.bundle/"));
    const fetchBundle = fakeFetch({ "cubic.zip": zipped });

    const bundle = await loadBundleFromUrl("https://example.org/cubic.zip", fetchBundle);

    expectFixtureBundle(bundle);
  });

  it("opens a dropped Bundle folder", async () => {
    const files = FILE_NAMES.map((name) => new File([fixtureBytes(name).slice()], name));

    const bundle = await loadBundleFromFiles(files);

    expectFixtureBundle(bundle);
  });

  it("opens a dropped .zip Bundle", async () => {
    const zipped = zipSync(fixtureFiles(""));

    const bundle = await loadBundleFromFiles([new File([zipped.slice()], "cubic.zip")]);

    expectFixtureBundle(bundle);
  });

  it("refuses a Bundle with a newer format version, saying why", async () => {
    const newer = structuredClone(table) as typeof table & {
      metadata: { bundle_format_version: number };
    };
    newer.metadata.bundle_format_version = 2;
    const files = fixtureFiles("");
    files["grains.json"] = new TextEncoder().encode(JSON.stringify(newer));

    await expect(loadBundleFromFiles(Object.entries(files).map(([name, bytes]) => new File([bytes.slice()], name))))
      .rejects.toThrow(/format version 2.*newer.*version 1/);
  });

  it("says which file is missing from an incomplete Bundle", async () => {
    const files = [new File([fixtureBytes("grains.json").slice()], "grains.json")];

    await expect(loadBundleFromFiles(files)).rejects.toThrow(/scene\.glb/);
  });
});
