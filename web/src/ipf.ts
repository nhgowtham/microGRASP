/**
 * IPF key: the colour-key images of the Laue groups, and where a Grain's orientation falls on
 * them. The images and their geometry (symmetry operations, fundamental-sector normals and
 * image frame) are written by the Python core with orix (`python -m micrograsp.orient
 * web/src/ipf-keys`), so this module only rotates one direction into the sector and projects it.
 */
import geometryJson from "./ipf-keys/geometry.json";

/** A sample axis an IPF key can be drawn for. */
export type SampleAxis = "x" | "y" | "z";

/** A point on a key image, as fractions of its width from the left and its height from the top. */
export interface KeyPoint {
  xRel: number;
  yRel: number;
}

interface KeyGeometry {
  /** Row-major 3 × 3 matrices acting on crystal directions, improper ones included. */
  operations: number[][];
  /** A unit direction d is in the fundamental sector when d · n > -1e-9 for every normal n. */
  sector_normals: number[][];
  x_min: number;
  y_max: number;
  unit_per_px: number;
  width_px: number;
  height_px: number;
}

const GEOMETRY: Partial<Record<string, KeyGeometry>> = geometryJson;

// Keyed by file name: the Laue group symbol with "/" written as "_".
const KEY_URLS = import.meta.glob<string>("./ipf-keys/*.png", {
  eager: true,
  query: "?url",
  import: "default",
});

const SAMPLE_AXES: Record<SampleAxis, [number, number, number]> = {
  x: [1, 0, 0],
  y: [0, 1, 0],
  z: [0, 0, 1],
};
/** orix's tolerance for a direction on the edge of the sector. */
const SECTOR_TOLERANCE = 1e-9;

/** The URL of the IPF key image of laueGroup (a Hermann-Mauguin symbol), if the app has one. */
export function ipfKeyUrl(laueGroup: string): string | undefined {
  return KEY_URLS[`./ipf-keys/${laueGroup.replace(/\//g, "_")}.png`];
}

/**
 * Where on laueGroup's key image the crystal direction parallel to the sample axis falls, for
 * the orientation quaternion (w, x, y, z), passive, sample to crystal (ADR 0002); null if the
 * app has no key for laueGroup.
 */
export function ipfKeyPoint(
  quaternion: readonly [number, number, number, number],
  laueGroup: string,
  axis: SampleAxis,
): KeyPoint | null {
  const geometry = GEOMETRY[laueGroup];
  if (geometry === undefined) {
    return null;
  }
  const crystalDirection = sampleToCrystal(quaternion, SAMPLE_AXES[axis]);
  const [x, y, z] = intoSector(crystalDirection, geometry);
  // Stereographic projection from the south pole, as orix draws the key.
  const projectedX = x / (1 + z);
  const projectedY = y / (1 + z);
  return {
    xRel: (projectedX - geometry.x_min) / geometry.unit_per_px / geometry.width_px,
    yRel: (geometry.y_max - projectedY) / geometry.unit_per_px / geometry.height_px,
  };
}

/**
 * The crystal direction parallel to the sample direction v. With P = -1 (ADR 0002) the passive
 * sample-to-crystal quaternion rotates v as the P = +1 rotation with the opposite vector part.
 */
function sampleToCrystal(
  [w, qx, qy, qz]: readonly [number, number, number, number],
  [vx, vy, vz]: [number, number, number],
): [number, number, number] {
  const [ux, uy, uz] = [-qx, -qy, -qz];
  // v' = v + 2w (u × v) + 2u × (u × v)
  const [tx, ty, tz] = [2 * (uy * vz - uz * vy), 2 * (uz * vx - ux * vz), 2 * (ux * vy - uy * vx)];
  return [
    vx + w * tx + (uy * tz - uz * ty),
    vy + w * ty + (uz * tx - ux * tz),
    vz + w * tz + (ux * ty - uy * tx),
  ];
}

/**
 * The symmetry-equivalent of direction inside the fundamental sector. The sector is a
 * fundamental domain of the group, so exactly one equivalent lies inside (more only on its
 * edges, where they meet); the one deepest inside is taken, which also absorbs rounding.
 */
function intoSector(direction: [number, number, number], geometry: KeyGeometry): [number, number, number] {
  let best = direction;
  let bestDepth = -Infinity;
  for (const m of geometry.operations) {
    const [m0 = 0, m1 = 0, m2 = 0, m3 = 0, m4 = 0, m5 = 0, m6 = 0, m7 = 0, m8 = 0] = m;
    const [x, y, z] = direction;
    const candidate: [number, number, number] = [
      m0 * x + m1 * y + m2 * z,
      m3 * x + m4 * y + m5 * z,
      m6 * x + m7 * y + m8 * z,
    ];
    const depth = Math.min(
      ...geometry.sector_normals.map(
        ([nx = 0, ny = 0, nz = 0]) =>
          (nx * candidate[0] + ny * candidate[1] + nz * candidate[2]) / Math.hypot(nx, ny, nz),
      ),
    );
    if (depth > bestDepth) {
      best = candidate;
      bestDepth = depth;
    }
    if (depth > SECTOR_TOLERANCE) {
      break;
    }
  }
  return best;
}
