/**
 * Slice: turns the Presenter hand of Slice Mode into Slice-plane Commands. Pure logic, with no
 * DOM, webcam or MediaPipe.
 *
 * One open palm, the only Presenter hand, holds the Slice plane. Raising or lowering it moves
 * the plane along its normal. Tilting it (turning it about the wrist in the image) rotates the
 * plane: a quarter turn of the plane per TILT_RAD_PER_AXIS of tilt, round the path Z → X → Y →
 * Z, so a clockwise tilt (as the presenter sees it) takes a horizontal plane to one normal to
 * X, then to one normal to Y, then back. Near each axis the plane snaps to it exactly.
 *
 * The plane follows the hand's motion since the palm was made, so a palm made again picks the
 * plane up where it was left; a Microstructure with no Slice plane gets a horizontal one
 * through its centre once the palm moves. Changes smaller than a small backlash are dropped, so
 * the tremor of a hand held still does not shake the plane.
 */
import { handTurnRad, imagePoint, wrapped } from "./hand-motion";
import { WRIST } from "./hands";
import type { NavigatingHand } from "./navigate";
import { MAX_SLICE_OFFSET_REL, SLICE_AXIS_PATH, horizontalSlicePlane, type Command, type SlicePlane } from "./commands";

export interface Slicer {
  /**
   * Take the Presenter hands of one frame and the Slice plane as it is, and return the Commands
   * their motion triggers. Give no hands while Slice does not apply (another Mode, or a frozen
   * view); the next palm then starts afresh.
   */
  update(imageAspect: number, hands: NavigatingHand[], plane: SlicePlane | null): Command[];
}

/** Raising the palm by one image height moves the plane by this many bounding-sphere radii. */
const OFFSET_REL_PER_IMAGE_HEIGHT = 3;
/** The plane follows the hand only once it has moved this far (bounding-sphere radii). */
const OFFSET_BACKLASH_REL = 0.03;
/** Tilting the palm by this much turns the plane a quarter turn, from one axis to the next. */
const TILT_RAD_PER_AXIS = (45 * Math.PI) / 180;
/** Tilt within this fraction of TILT_RAD_PER_AXIS of an axis snaps the plane to that axis. */
const SNAP_AXES = 0.15;
/** The plane turns only once the tilt has changed by this fraction of TILT_RAD_PER_AXIS. */
const TILT_BACKLASH_AXES = 0.04;


type Vec3 = [number, number, number];

/** value moved towards target until it is within backlash of it. */
function backlashed(value: number, target: number, backlash: number): number {
  return Math.min(Math.max(value, target - backlash), target + backlash);
}

function axis(index: number): Vec3 {
  return [index === 0 ? 1 : 0, index === 1 ? 1 : 0, index === 2 ? 1 : 0];
}

/**
 * The normal at position tiltAxes along SLICE_AXIS_PATH (0 is z, 1 is x, 2 is y, 3 is z again),
 * snapped to the nearest axis within SNAP_AXES of it.
 */
function normalAt(tiltAxes: number): Vec3 {
  const nearest = Math.round(tiltAxes);
  const pathIndex = (k: number) => SLICE_AXIS_PATH[((k % 3) + 3) % 3] ?? 2;
  if (Math.abs(tiltAxes - nearest) < SNAP_AXES) {
    return axis(pathIndex(nearest));
  }
  const from = Math.floor(tiltAxes);
  const angleRad = ((tiltAxes - from) * Math.PI) / 2;
  const normal: Vec3 = [0, 0, 0];
  normal[pathIndex(from)] = Math.cos(angleRad);
  normal[pathIndex(from + 1)] = Math.sin(angleRad);
  return normal;
}

/** Where normal lies along SLICE_AXIS_PATH; a normal off the path counts as its largest axis. */
function tiltOf(normal: Vec3): number {
  for (let k = 0; k < 3; k++) {
    const [a, b] = [SLICE_AXIS_PATH[k] ?? 2, SLICE_AXIS_PATH[(k + 1) % 3] ?? 0];
    const [na, nb, nOff] = [normal[a], normal[b], normal[3 - a - b] ?? 0];
    if (Math.abs(nOff) < 1e-9 && na > 0 && nb >= 0) {
      return k + Math.atan2(nb, na) / (Math.PI / 2);
    }
  }
  const largest = normal.map(Math.abs).indexOf(Math.max(...normal.map(Math.abs)));
  return SLICE_AXIS_PATH.indexOf(largest as 0 | 1 | 2);
}

/** The palm being followed: where it and the plane were when it was made, and where they are. */
interface Grip {
  id: number;
  wristY: number;
  turnRad: number;
  plane: SlicePlane;
  offsetRel: number;
  /** Where the plane's normal was along SLICE_AXIS_PATH when the palm was made, and where it is. */
  startTiltAxes: number;
  tiltAxes: number;
}

export function createSlicer(): Slicer {
  let grip: Grip | null = null;
  /** The last frame's plane, held back until this frame shows the same palm still held. */
  let pending: SlicePlane | null = null;
  /** The plane as the slicer last left it, to notice another Command changing it. */
  let known: SlicePlane | null = null;

  return {
    update(imageAspect, hands, plane) {
      const [hand, other] = hands;
      if (hand === undefined || other !== undefined || hand.pose !== "openPalm") {
        grip = null;
        pending = null;
        return [];
      }
      const [, wristY] = imagePoint(hand.smoothed, WRIST, imageAspect);
      const turnRad = handTurnRad(hand.smoothed, imageAspect);
      // A plane changed by anything else (a new Microstructure clears it) is gripped afresh.
      if (grip?.id !== hand.id || !samePlaneOrNone(plane, known)) {
        const held = plane ?? horizontalSlicePlane();
        const tiltAxes = tiltOf(held.normal);
        grip = { id: hand.id, wristY, turnRad, plane: held, offsetRel: held.offsetRel, startTiltAxes: tiltAxes, tiltAxes };
        pending = null;
        known = plane;
        return [];
      }
      // Image y grows downwards, so raising the palm moves the plane along its normal.
      const targetRel = grip.plane.offsetRel + (grip.wristY - wristY) * OFFSET_REL_PER_IMAGE_HEIGHT;
      grip.offsetRel = backlashed(grip.offsetRel, targetRel, OFFSET_BACKLASH_REL);
      const clampedRel = Math.min(Math.max(grip.offsetRel, -MAX_SLICE_OFFSET_REL), MAX_SLICE_OFFSET_REL);
      if (clampedRel !== grip.offsetRel) {
        // Past the edge: grip again there, so moving back moves the plane straight away.
        grip = { ...grip, wristY, plane: { ...grip.plane, offsetRel: clampedRel }, offsetRel: clampedRel };
      }
      // The camera image is not mirrored: a tilt the presenter sees as clockwise is
      // anticlockwise in the image (a negative turn).
      const targetAxes = grip.startTiltAxes - wrapped(turnRad - grip.turnRad) / TILT_RAD_PER_AXIS;
      grip.tiltAxes = backlashed(grip.tiltAxes, targetAxes, TILT_BACKLASH_AXES);
      // A palm that starts to change shape can still read as open for a frame, so a frame's
      // plane is sent only once the next frame shows the palm still held.
      const released = pending;
      pending = { normal: normalAt(grip.tiltAxes), offsetRel: clampedRel };
      // With no Slice plane yet, one is made only once the palm moves the horizontal one.
      if (released === null || samePlane(released, plane ?? horizontalSlicePlane())) {
        return [];
      }
      known = released;
      return [{ type: "setSlicePlane", plane: released }];
    },
  };
}

/**
 * from tilted by clockwiseRad, as seen on the screen: round SLICE_AXIS_PATH as a palm tilts it
 * (TILT_RAD_PER_AXIS per quarter turn), snapping to the axes; its offset is kept.
 */
export function slicePlaneTilted(from: SlicePlane, clockwiseRad: number): SlicePlane {
  return { normal: normalAt(tiltOf(from.normal) + clockwiseRad / TILT_RAD_PER_AXIS), offsetRel: from.offsetRel };
}

function samePlane(a: SlicePlane, b: SlicePlane): boolean {
  return a.offsetRel === b.offsetRel && a.normal.every((value, i) => value === b.normal[i]);
}

/** Whether a and b are the same plane, or both none. */
export function samePlaneOrNone(a: SlicePlane | null, b: SlicePlane | null): boolean {
  return a === null || b === null ? a === b : samePlane(a, b);
}
