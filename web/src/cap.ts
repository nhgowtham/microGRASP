/**
 * Cap: the Microstructure drawn solid on its Slice plane, coloured per Grain like an EBSD map,
 * sampled from the Bundle's grain-ID volume. Pure logic, with no DOM or three.js; the
 * viewer draws the image on a quad on the plane.
 */
import type { Bundle, ColourMode } from "./bundle";
import type { SlicePlane } from "./commands";

type Vec3 = [number, number, number];

/** An image lying on a Slice plane. */
export interface CapImage {
  widthPx: number;
  heightPx: number;
  /**
   * sRGB bytes, four per pixel, row after row: pixel (i, j) covers cornerUm + [i, i + 1) ×
   * uStepUm + [j, j + 1) × vStepUm. Alpha is 0 where the plane cuts no Grain.
   */
  rgba: Uint8Array;
  /** The corner of pixel (0, 0), in µm in the sample frame. */
  cornerUm: Vec3;
  /** One pixel along a row, and one row, in µm in the sample frame. */
  uStepUm: Vec3;
  vStepUm: Vec3;
}

/** Pixels per voxel along the finest voxel spacing, so every voxel shows whole. */
const PIXELS_PER_VOXEL = 2;
/** The image is at most this many pixels on a side, however large the Microstructure. */
const MAX_SIDE_PX = 1024;

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function scaled(a: Vec3, factor: number): Vec3 {
  return [a[0] * factor, a[1] * factor, a[2] * factor];
}

function unit(a: Vec3): Vec3 {
  return scaled(a, 1 / Math.hypot(...a));
}

/**
 * The grain ID of the voxel of bundle's grain-ID volume that holds pointUm (µm in the sample
 * frame), or 0 outside the volume.
 */
export function grainIdAt(
  bundle: Pick<Bundle, "spacingUm" | "originUm" | "shapeZyx" | "idVolume">,
  pointUm: Vec3,
): number {
  const [nz, ny, nx] = bundle.shapeZyx;
  const [sx, sy, sz] = bundle.spacingUm;
  const [ox, oy, oz] = bundle.originUm;
  const x = (pointUm[0] - ox) / sx;
  const y = (pointUm[1] - oy) / sy;
  const z = (pointUm[2] - oz) / sz;
  if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) {
    return 0;
  }
  return bundle.idVolume[(Math.floor(z) * ny + Math.floor(y)) * nx + Math.floor(x)] ?? 0;
}

/**
 * The Cap of bundle on plane, in colourMode: a square image on the plane, centred where the
 * normal through the Microstructure's centre meets it and as wide as its bounding sphere. The
 * Grains of pulledOutIds are no longer in the Microstructure, so their voxels are left empty.
 */
export function capImage(
  bundle: Pick<Bundle, "spacingUm" | "originUm" | "shapeZyx" | "idVolume" | "grains">,
  plane: SlicePlane,
  colourMode: ColourMode,
  pulledOutIds: ReadonlySet<number> = new Set(),
): CapImage {
  const [nz, ny, nx] = bundle.shapeZyx;
  const [sx, sy, sz] = bundle.spacingUm;
  const [ox, oy, oz] = bundle.originUm;
  const sizeUm: Vec3 = [nx * sx, ny * sy, nz * sz];
  const radiusUm = Math.hypot(...sizeUm) / 2;
  const normal = unit(plane.normal);
  const offsetUm = plane.offsetRel * radiusUm;
  const centreUm: Vec3 = [
    ox + sizeUm[0] / 2 + normal[0] * offsetUm,
    oy + sizeUm[1] / 2 + normal[1] * offsetUm,
    oz + sizeUm[2] / 2 + normal[2] * offsetUm,
  ];

  // Two directions across the plane, the first square to the axis the normal leans on least.
  const leastAxis = normal.map(Math.abs).indexOf(Math.min(...normal.map(Math.abs)));
  const u = unit(cross(normal, [leastAxis === 0 ? 1 : 0, leastAxis === 1 ? 1 : 0, leastAxis === 2 ? 1 : 0]));
  const v = cross(normal, u);
  const sidePx = Math.min(MAX_SIDE_PX, Math.ceil((2 * radiusUm * PIXELS_PER_VOXEL) / Math.min(sx, sy, sz)));
  const pixelUm = (2 * radiusUm) / sidePx;
  const uStepUm = scaled(u, pixelUm);
  const vStepUm = scaled(v, pixelUm);
  const cornerUm: Vec3 = [
    centreUm[0] - radiusUm * (u[0] + v[0]),
    centreUm[1] - radiusUm * (u[1] + v[1]),
    centreUm[2] - radiusUm * (u[2] + v[2]),
  ];

  // RGBA bytes of each grain ID's colour; IDs with no Grain (0: matrix or void) and pulled-out
  // Grains stay clear.
  const palette = new Uint8Array(4 * (Math.max(0, ...bundle.grains.map((grain) => grain.id)) + 1));
  for (const grain of bundle.grains.filter(({ id }) => !pulledOutIds.has(id))) {
    const [r, g, b] = grain.colours[colourMode];
    palette.set([Math.round(r * 255), Math.round(g * 255), Math.round(b * 255), 255], 4 * grain.id);
  }
  const rgba = new Uint8Array(sidePx * sidePx * 4);
  for (let j = 0; j < sidePx; j++) {
    for (let i = 0; i < sidePx; i++) {
      // The centre of pixel (i, j).
      const id = grainIdAt(bundle, [
        cornerUm[0] + (i + 0.5) * uStepUm[0] + (j + 0.5) * vStepUm[0],
        cornerUm[1] + (i + 0.5) * uStepUm[1] + (j + 0.5) * vStepUm[1],
        cornerUm[2] + (i + 0.5) * uStepUm[2] + (j + 0.5) * vStepUm[2],
      ]);
      if (id === 0) {
        continue;
      }
      const [from, to] = [4 * id, 4 * (j * sidePx + i)];
      rgba[to] = palette[from] ?? 0;
      rgba[to + 1] = palette[from + 1] ?? 0;
      rgba[to + 2] = palette[from + 2] ?? 0;
      rgba[to + 3] = palette[from + 3] ?? 0;
    }
  }
  return { widthPx: sidePx, heightPx: sidePx, rgba, cornerUm, uStepUm, vStepUm };
}
