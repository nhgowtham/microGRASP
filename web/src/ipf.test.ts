// @vitest-environment node
/// <reference types="node" />
// IPF key seam: where a Grain's orientation falls on the IPF key image its card shows.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { unzlibSync } from "fflate";
import { describe, expect, it } from "vitest";
import type { Rgb } from "./bundle";
import { ipfKeyPoint, type SampleAxis } from "./ipf";

const FIXTURE_TABLE = fileURLToPath(
  new URL("../../tests/fixtures/bundles/synthetic_cubic_24x20x16.bundle/grains.json", import.meta.url),
);
const KEY_DIR = fileURLToPath(new URL("./ipf-keys/", import.meta.url));

/** Grain 1 of the fixture Bundle: an orientation with no symmetry of its own. */
const GRAIN_1: [number, number, number, number] = [
  0.30896554379299385, 0.67972954873963, -0.6045548246236336, 0.2775274713306885,
];
const inverse = ([w, x, y, z]: [number, number, number, number]): [number, number, number, number] => [
  w,
  -x,
  -y,
  -z,
];

describe("the IPF key point of an orientation", () => {
  it("is where orix puts it, for each sample axis and for cubic and hexagonal keys", () => {
    // Reference values from orix: (orientation * axis).in_fundamental_sector(group), projected
    // stereographically and placed in the key image's frame.
    const expected: [string, SampleAxis, [number, number, number, number], number, number][] = [
      ["m-3m", "x", GRAIN_1, 0.13926020111598525, 0.9934071590483468],
      ["m-3m", "y", GRAIN_1, 0.8943693964154208, 0.8771222050230985],
      ["m-3m", "z", GRAIN_1, 0.9032134006804204, 0.8668894793059883],
      // The inverse rotation lands elsewhere, so a convention mix-up shows.
      ["m-3m", "x", inverse(GRAIN_1), 0.8967838738048394, 0.8193393177949593],
      ["6/mmm", "x", GRAIN_1, 0.9143713172042297, 0.20873637938108303],
      ["6/mmm", "z", GRAIN_1, 0.4536818197694393, 0.8979299609037958],
      ["6/mmm", "z", inverse(GRAIN_1), 0.396495338921072, 0.547349083626469],
    ];

    for (const [laueGroup, axis, quaternion, xRel, yRel] of expected) {
      const point = ipfKeyPoint(quaternion, laueGroup, axis);
      expect(point?.xRel).toBeCloseTo(xRel, 6);
      expect(point?.yRel).toBeCloseTo(yRel, 6);
    }
  });

  it("is where orix puts it for every Laue group", () => {
    // One orientation's sample Y on each key, from orix as above.
    const quaternion: [number, number, number, number] = [
      0.6100061839757498, -0.7638575467969289, 0.12496471778007319, -0.16969950802187994,
    ];
    const expected: [string, number, number][] = [
      ["-1", 0.39469557964921387, 0.5594210697451076],
      ["2/m", 0.6053044203507861, 0.8811578605097848],
      ["mmm", 0.21060884070157226, 0.8811578605097848],
      ["4/m", 0.21060884070157226, 0.8811578605097848],
      ["4/mmm", 0.21060884070157226, 0.8344179314841594],
      ["-3", 0.3349227390081106, 0.7600865402964819],
      ["-3m", 0.21060884070157226, 0.6188421394902152],
      ["6/m", 0.21060884070157226, 0.8637956812649983],
      ["6/mmm", 0.21060884070157226, 0.7623157210195696],
      ["m-3", 0.5084547195774105, 0.7130896950612873],
      ["m-3m", 0.5084547195774105, 0.6742973887579294],
    ];

    for (const [laueGroup, xRel, yRel] of expected) {
      const point = ipfKeyPoint(quaternion, laueGroup, "y");
      expect(point?.xRel, laueGroup).toBeCloseTo(xRel, 6);
      expect(point?.yRel, laueGroup).toBeCloseTo(yRel, 6);
    }
  });

  it("takes the equivalent inside the sector where orix's nearest-centre rule lands just outside (m-3)", () => {
    // orix gives (0.693, 0.202, 0.692) for this sample Z, 0.0014 beyond the sector's x <= z edge;
    // the equivalent inside it is (0.202, 0.692, 0.693).
    const point = ipfKeyPoint(
      [0.7921439077382387, -0.2860592447104241, 0.26878823334694124, 0.4673660487916561],
      "m-3",
      "z",
    );

    expect(point?.xRel).toBeCloseTo(0.28794901736939044, 6);
    expect(point?.yRel).toBeCloseTo(0.013561508414549308, 6);
  });

  it("puts a cube orientation's sample Z at the [001] corner of the cubic key", () => {
    const point = ipfKeyPoint([1, 0, 0, 0], "m-3m", "z");

    // [001] projects to (0, 0): the left of the image, on its bottom edge.
    expect(point?.xRel).toBeCloseTo(0, 6);
    expect(point?.yRel).toBeCloseTo(1, 2);
  });

  it("lands every Grain of the fixture on the key pixel coloured as the Grain is", () => {
    const table = JSON.parse(readFileSync(FIXTURE_TABLE, "utf8")) as {
      grains: { quaternion: [number, number, number, number]; colours: Record<string, Rgb> }[];
    };
    const key = readKeyImage(KEY_DIR + "m-3m.png");

    for (const grain of table.grains) {
      for (const axis of ["x", "y", "z"] as const) {
        const point = ipfKeyPoint(grain.quaternion, "m-3m", axis);
        const rgb = key.colourNear(point?.xRel ?? NaN, point?.yRel ?? NaN);
        const want = grain.colours[`ipf_${axis}`] ?? [NaN, NaN, NaN];
        rgb.forEach((value, channel) => expect(Math.abs(value - (want[channel] ?? NaN))).toBeLessThan(0.1));
      }
    }
  });

  it("is null for a Laue group the app has no key for", () => {
    expect(ipfKeyPoint([1, 0, 0, 0], "not a group", "z")).toBeNull();
  });
});

/**
 * Read one of the key images, which the Python core writes as 8-bit RGBA with one IDAT chunk
 * and no scanline filtering, so inflating it gives the pixels after one filter byte per row.
 */
function readKeyImage(path: string) {
  const png = readFileSync(path);
  const widthPx = png.readUInt32BE(16);
  const heightPx = png.readUInt32BE(20);
  const idatLength = png.readUInt32BE(33);
  const pixels = unzlibSync(png.subarray(41, 41 + idatLength));
  const at = (column: number, row: number) => {
    const offset = row * (widthPx * 4 + 1) + 1 + column * 4;
    return pixels.subarray(offset, offset + 4);
  };
  return {
    /**
     * The colour of the opaque pixel nearest the point given as fractions of the image's width
     * and height, as sRGB in [0, 1]. A point on the triangle's edge may fall on a transparent
     * pixel just outside it.
     */
    colourNear(xRel: number, yRel: number): Rgb {
      const column = Math.min(widthPx - 1, Math.floor(xRel * widthPx));
      const row = Math.min(heightPx - 1, Math.floor(yRel * heightPx));
      for (let reach = 0; reach <= 2; reach += 1) {
        for (let dRow = -reach; dRow <= reach; dRow += 1) {
          for (let dColumn = -reach; dColumn <= reach; dColumn += 1) {
            const [c, r] = [column + dColumn, row + dRow];
            const pixel = c >= 0 && c < widthPx && r >= 0 && r < heightPx ? at(c, r) : undefined;
            if (pixel?.[3] === 255) {
              return [(pixel[0] ?? 0) / 255, (pixel[1] ?? 0) / 255, (pixel[2] ?? 0) / 255];
            }
          }
        }
      }
      return [NaN, NaN, NaN];
    },
  };
}
