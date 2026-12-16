/**
 * Navigate: turns the Presenter hands of Navigate Mode into camera Commands. Pure logic, with no
 * DOM, webcam or MediaPipe; time comes in with each frame and is never read from a clock.
 *
 * One open palm, the only Presenter hand, orbits the camera as its wrist moves, and spins it
 * about the vertical axis as the hand turns about the wrist in the image. Two open palms, the
 * only Presenter hands, zoom as they spread apart or close together. The landmarks come in
 * already smoothed (see poses.ts); on top of that, a motion slower than a dead-zone speed is
 * dropped, so the tremor and slow sway of a hand held still do not move the camera.
 */
import type { TrackedHand } from "./hands";
import type { Pose } from "./poses";
import type { Command } from "./session";

/** A Presenter hand of one frame: its smoothed landmarks, its held Pose and its tracking id. */
export interface NavigatingHand {
  id: number;
  smoothed: TrackedHand;
  pose: Pose | null;
}

export interface Navigator {
  /**
   * Take the Presenter hands of one frame, taken at timeMs, and return the camera Commands
   * their motion since the last frame triggers. Give no hands while Navigate does not apply
   * (another Mode, or a frozen view); motion then starts afresh.
   */
  update(timeMs: number, imageAspect: number, hands: NavigatingHand[]): Command[];
}

/** Moving the hand by one image height orbits the camera by this much. */
const ORBIT_RAD_PER_IMAGE_HEIGHT = Math.PI;
/** Wrist motion slower than this, in image heights per second, is tremor or sway. */
const ORBIT_DEAD_ZONE_IMAGE_HEIGHTS_PER_S = 0.15;
/** Turning the hand by one radian spins the camera by this many. */
const SPIN_RAD_PER_HAND_RAD = 2;
/** Turning slower than this, in radians per second, is tremor or sway. */
const SPIN_DEAD_ZONE_RAD_PER_S = 0.5;
/** Time constant of the extra easing of the hand's turn. */
const TURN_EASING_TIME_S = 0.08;
/** The camera distance changes as the hands' spread to this power (inversely). */
const ZOOM_GAIN = 2;
/** A change of the natural log of the hands' spread slower than this, per second, is sway. */
const ZOOM_DEAD_ZONE_PER_S = 0.2;

const WRIST = 0;
const FINGER_BASES = [5, 9, 13, 17] as const; // index, middle, ring, pinky

type Vec2 = [number, number];

/** A landmark in image heights (x scaled by the aspect), so both axes compare. */
function imagePoint(hand: TrackedHand, index: number, imageAspect: number): Vec2 {
  const landmark = hand.landmarks[index] ?? { x: Number.NaN, y: Number.NaN };
  return [landmark.x * imageAspect, landmark.y];
}

/**
 * How far the hand is turned in the camera image: the angle of the line from its wrist to the
 * middle of its four finger bases from image up, clockwise in the camera image positive.
 * Averaging the bases keeps their tremor from turning the line.
 */
function handTurnRad(hand: TrackedHand, imageAspect: number): number {
  const wrist = imagePoint(hand, WRIST, imageAspect);
  const bases = FINGER_BASES.map((index) => imagePoint(hand, index, imageAspect));
  const x = bases.reduce((sum, [bx]) => sum + bx, 0) / bases.length;
  const y = bases.reduce((sum, [, by]) => sum + by, 0) / bases.length;
  return Math.atan2(x - wrist[0], wrist[1] - y);
}

/** An angle wrapped into [-π, π). */
function wrapped(angleRad: number): number {
  return angleRad - 2 * Math.PI * Math.floor((angleRad + Math.PI) / (2 * Math.PI));
}

/**
 * The part of a change that is faster than deadZonePerS: the change shrunk by deadZonePerS × dtS
 * in size, or nothing if it is smaller than that.
 */
function beyondDeadZone(change: number[], dtS: number, deadZonePerS: number): number[] {
  const size = Math.hypot(...change);
  const keep = size === 0 ? 0 : Math.max(0, 1 - (deadZonePerS * dtS) / size);
  return change.map((value) => value * keep);
}

/** The last frame's gesture, to measure this frame's motion from. */
type Last =
  | { gesture: "orbit"; id: number; timeMs: number; wrist: Vec2; turnRad: number }
  | { gesture: "zoom"; ids: [number, number]; timeMs: number; logSpread: number }
  | null;

/** Orbit and spin from one open hand, given where it was last frame (if it was orbiting). */
function orbit(
  previous: Last,
  timeMs: number,
  imageAspect: number,
  hand: NavigatingHand,
): { last: Last; commands: Command[] } {
  const wrist = imagePoint(hand.smoothed, WRIST, imageAspect);
  const rawTurnRad = handTurnRad(hand.smoothed, imageAspect);
  if (previous?.gesture !== "orbit" || previous.id !== hand.id || timeMs <= previous.timeMs) {
    return { last: { gesture: "orbit", id: hand.id, timeMs, wrist, turnRad: rawTurnRad }, commands: [] };
  }
  const dtS = (timeMs - previous.timeMs) / 1000;
  // The turn rests on a short line across the palm, so it is eased once more.
  const turnRad =
    previous.turnRad + wrapped(rawTurnRad - previous.turnRad) * (1 - Math.exp(-dtS / TURN_EASING_TIME_S));
  const last: Last = { gesture: "orbit", id: hand.id, timeMs, wrist, turnRad };
  const [dx, dy] = beyondDeadZone(
    [wrist[0] - previous.wrist[0], wrist[1] - previous.wrist[1]],
    dtS,
    ORBIT_DEAD_ZONE_IMAGE_HEIGHTS_PER_S,
  ) as Vec2;
  const [turn] = beyondDeadZone([wrapped(turnRad - previous.turnRad)], dtS, SPIN_DEAD_ZONE_RAD_PER_S) as [number];
  if (dx === 0 && dy === 0 && turn === 0) {
    return { last, commands: [] };
  }
  // The camera image is not mirrored, so the presenter's right is the image's left (-x), and a
  // turn they see as clockwise on the mirrored screen is anticlockwise in the image. Like the
  // mouse: moving right turns the Microstructure right (the camera goes left), and moving up
  // tips its top away (the camera goes down). Turning clockwise also turns it right, about the
  // vertical axis.
  const command: Command = {
    type: "orbit",
    deltaAzimuthRad: dx * ORBIT_RAD_PER_IMAGE_HEIGHT + turn * SPIN_RAD_PER_HAND_RAD,
    deltaPolarRad: -dy * ORBIT_RAD_PER_IMAGE_HEIGHT,
  };
  return { last, commands: [command] };
}

/** Zoom from two open hands, given how far apart they were last frame (if they were zooming). */
function zoom(
  previous: Last,
  timeMs: number,
  imageAspect: number,
  [a, b]: [NavigatingHand, NavigatingHand],
): { last: Last; commands: Command[] } {
  const [ax, ay] = imagePoint(a.smoothed, WRIST, imageAspect);
  const [bx, by] = imagePoint(b.smoothed, WRIST, imageAspect);
  const logSpread = Math.log(Math.hypot(ax - bx, ay - by));
  // Presenter hands are ordered by size, which can swap from frame to frame; compare as a set.
  const ids: [number, number] = a.id < b.id ? [a.id, b.id] : [b.id, a.id];
  const last: Last = { gesture: "zoom", ids, timeMs, logSpread };
  if (
    previous?.gesture !== "zoom" ||
    previous.ids[0] !== ids[0] ||
    previous.ids[1] !== ids[1] ||
    timeMs <= previous.timeMs
  ) {
    return { last, commands: [] };
  }
  const dtS = (timeMs - previous.timeMs) / 1000;
  const [change] = beyondDeadZone([logSpread - previous.logSpread], dtS, ZOOM_DEAD_ZONE_PER_S) as [number];
  if (change === 0) {
    return { last, commands: [] };
  }
  // Spreading the hands brings the Microstructure closer: the camera distance shrinks.
  return { last, commands: [{ type: "zoom", factor: Math.exp(-change * ZOOM_GAIN) }] };
}

/** Whether two frames' gestures are the same gesture by the same hands. */
function sameGesture(a: Last, b: Last): boolean {
  if (a?.gesture === "orbit" && b?.gesture === "orbit") {
    return a.id === b.id;
  }
  if (a?.gesture === "zoom" && b?.gesture === "zoom") {
    return a.ids[0] === b.ids[0] && a.ids[1] === b.ids[1];
  }
  return false;
}

export function createNavigator(): Navigator {
  let last: Last = null;
  /** The last frame's Commands, held back until this frame shows the gesture still going on. */
  let pending: Command[] = [];

  return {
    update(timeMs, imageAspect, hands) {
      const [a, b] = hands;
      const open = hands.every(({ pose }) => pose === "openPalm");
      const gesture =
        !open || a === undefined
          ? { last: null, commands: [] }
          : b === undefined
            ? orbit(last, timeMs, imageAspect, a)
            : zoom(last, timeMs, imageAspect, [a, b]);
      // A hand that starts to change shape can still read as an open palm for a frame while it
      // already turns (a thumbs-up turns the whole hand), so a frame's motion counts only once
      // the next frame shows the same gesture: one frame of delay, which the camera's easing
      // hides.
      const released = sameGesture(last, gesture.last) ? pending : [];
      pending = gesture.commands;
      last = gesture.last;
      return released;
    },
  };
}
