// @vitest-environment node
/// <reference types="node" />
// The Cap: the fixture Bundle's grain-ID volume on a Slice plane, coloured per Grain like an
// EBSD map. Expected Grain IDs at each voxel are as Python's zstandard and numpy read ids.bin.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadBundleFromFiles } from "./bundle";
import { capImage, type CapImage } from "./cap";

const FIXTURE_DIR = fileURLToPath(
  new URL("../../tests/fixtures/bundles/synthetic_cubic_24x20x16.bundle/", import.meta.url),
);
const bundle = await loadBundleFromFiles(
  ["grains.json", "ids.bin", "scene.glb"].map((name) => new File([readFileSync(FIXTURE_DIR + name)], name)),
);
const table = JSON.parse(readFileSync(FIXTURE_DIR + "grains.json", "utf8")) as {
  grains: { id: number; colours: { ipf_z: number[]; phase: number[] } }[];
};

/** A Grain's colour as grains.json gives it, as the bytes of an opaque sRGB pixel. */
function grainPixel(id: number, colour: "ipf_z" | "phase" = "ipf_z"): number[] {
  const rgb = table.grains.find((grain) => grain.id === id)?.colours[colour] ?? [];
  return [...rgb.map((value) => Math.round(value * 255)), 255];
}

/** The pixel of image at a point on its plane, in µm. */
function pixelAt(image: CapImage, pointUm: [number, number, number]): number[] {
  const along = (step: number[]) =>
    Math.floor(
      pointUm.reduce((sum, p, axis) => sum + (p - (image.cornerUm[axis] ?? 0)) * (step[axis] ?? 0), 0) /
        step.reduce((sum, s) => sum + s * s, 0),
    );
  const [i, j] = [along(image.uStepUm), along(image.vStepUm)];
  if (i < 0 || j < 0 || i >= image.widthPx || j >= image.heightPx) {
    return [0, 0, 0, 0];
  }
  return [...image.rgba.subarray(4 * (j * image.widthPx + i), 4 * (j * image.widthPx + i) + 4)];
}

// The fixture is 24 × 20 × 16 voxels of 1 × 1.25 × 1.5 µm from (5, -3, 2) µm: its box runs
// from 5 to 29, -3 to 22 and 2 to 26 µm, centred on (17, 9.5, 14) µm.
const RADIUS_UM = Math.hypot(24, 25, 24) / 2;
/** Where voxel (z, y, x) has its centre, in µm. */
const voxelCentreUm = (z: number, y: number, x: number): [number, number, number] => [
  5 + (x + 0.5) * 1,
  -3 + (y + 0.5) * 1.25,
  2 + (z + 0.5) * 1.5,
];

describe("the Cap", () => {
  it("leaves the Grains pulled out of the Microstructure empty, and shows the rest as before", () => {
    const plane = { normal: [0, 0, 1] as [number, number, number], offsetRel: 0.75 / RADIUS_UM };

    const image = capImage(bundle, plane, "ipfZ", new Set([3]));

    expect(pixelAt(image, voxelCentreUm(8, 10, 12))).toEqual([0, 0, 0, 0]);
    expect(pixelAt(image, voxelCentreUm(8, 2, 3))).toEqual(grainPixel(15));
    expect(pixelAt(image, voxelCentreUm(8, 10, 5))).toEqual(grainPixel(23));
  });

  it("shows each Grain's colour where a horizontal Slice plane cuts it", () => {
    // Through the middle of voxel layer z = 8, at 14.75 µm.
    const image = capImage(bundle, { normal: [0, 0, 1], offsetRel: 0.75 / RADIUS_UM }, "ipfZ");

    expect(pixelAt(image, voxelCentreUm(8, 2, 3))).toEqual(grainPixel(15));
    expect(pixelAt(image, voxelCentreUm(8, 10, 12))).toEqual(grainPixel(3));
    expect(pixelAt(image, voxelCentreUm(8, 10, 5))).toEqual(grainPixel(23));
  });

  it("shows the Grains on an X plane, and leaves the plane clear outside the Microstructure", () => {
    // Through the middle of voxel column x = 12, at 17.5 µm.
    const image = capImage(bundle, { normal: [1, 0, 0], offsetRel: 0.5 / RADIUS_UM }, "ipfZ");

    expect(pixelAt(image, voxelCentreUm(1, 10, 12))).toEqual(grainPixel(16));
    expect(pixelAt(image, voxelCentreUm(5, 10, 12))).toEqual(grainPixel(21));
    expect(pixelAt(image, voxelCentreUm(10, 10, 12))).toEqual(grainPixel(3));
    expect(pixelAt(image, voxelCentreUm(15, 10, 12))).toEqual(grainPixel(2));
    expect(pixelAt(image, [17.5, 9.5, 27])).toEqual([0, 0, 0, 0]);
    expect(pixelAt(image, [17.5, -4, 14])).toEqual([0, 0, 0, 0]);
  });

  it("colours the Grains in the colour mode asked for", () => {
    const image = capImage(bundle, { normal: [0, 0, 1], offsetRel: 0.75 / RADIUS_UM }, "phase");

    expect(pixelAt(image, voxelCentreUm(8, 2, 3))).toEqual(grainPixel(15, "phase"));
  });

  it("covers the whole Microstructure on a plane through its centre", () => {
    const image = capImage(bundle, { normal: [0, 1, 0], offsetRel: 0 }, "ipfZ");
    const opaque = image.rgba.filter((_, i) => i % 4 === 3 && image.rgba[i] === 255).length;
    // The plane y = 9.5 µm cuts the box in a 24 × 24 µm square, all of it Grains.
    const pixelAreaUm2 = Math.hypot(...image.uStepUm) * Math.hypot(...image.vStepUm);

    // Pixels straddling the edge make it a little more or less.
    expect(opaque * pixelAreaUm2).toBeGreaterThan(0.95 * 24 * 24);
    expect(opaque * pixelAreaUm2).toBeLessThan(1.05 * 24 * 24);
  });
});
