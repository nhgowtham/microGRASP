/**
 * Navigate: turns the Presenter hands of Navigate Mode into camera Commands. Pure logic, with no
 * DOM, webcam or MediaPipe; time comes in with each frame and is never read from a clock.
 *
 * One open palm, the only Presenter hand, orbits the camera as its wrist moves, and spins it
 * about the vertical axis as the hand turns about the wrist in the image. Two open palms, the
 * only Presenter hands, zoom as they spread apart or close together. The landmarks come in
 * already smoothed (see poses.ts); on top of that, a motion slower than a dead-zone speed is
 * dropped, so the tremor and slow sway of a hand held still do not move the camera.
 *
 * A fast sideways sweep of the one open palm is a swipe instead: to the presenter's right it
 * moves to the next Microstructure in the Gallery, to their left to the previous one, as the
 * arrow keys do. Only a sweep faster than ordinary hand movement counts, and one sweep makes
 * one swipe however long it lasts.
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

/** A sideways sweep faster than this, in image heights per second, is a swipe. */
const SWIPE_SPEED_IMAGE_HEIGHTS_PER_S = 1.5;
/** The sweep's speed is measured over this long, so a one-frame jump of the tracker is not one. */
const SWIPE_WINDOW_MS = 100;
/** A swipe moves at least this many times further sideways than up or down. */
const SWIPE_MIN_SIDEWAYS_RATIO = 2;
/** The hand is still sweeping while it moves faster than this, in image heights per second. */
const SWEEPING_IMAGE_HEIGHTS_PER_S = 1;
/** A swipe's sweep has ended once the hand moves slower than this, in image heights per second. */
const SWIPE_SETTLED_IMAGE_HEIGHTS_PER_S = 0.3;
/** No second swipe within this time of the last, so a quick return stroke does not swipe back. */
const SWIPE_COOLDOWN_MS = 600;

const WRIST = 0;
const FINGER_BASES = [5, 9, 13, 17] as const; // index, middle, ring, pinky

type Vec2 = [number, number];

/** A landmark in image heights (x scaled by the aspect), so both axes compare. */
export function imagePoint(hand: TrackedHand, index: number, imageAspect: number): Vec2 {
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
export function beyondDeadZone(change: number[], dtS: number, deadZonePerS: number): number[] {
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

/** Where the orbiting hand's wrist was in the recent frames, in image heights. */
interface WristSample {
  timeMs: number;
  wrist: Vec2;
}

/**
 * Swipes of the orbiting hand. Takes its wrist each frame and says whether the hand is sweeping
 * (moving fast) and whether this frame's sweep is a new swipe.
 */
function createSwipeDetector() {
  let id: number | null = null;
  let recent: WristSample[] = [];
  /** True from a swipe until the hand stops sweeping: one sweep is one swipe. */
  let swiped = false;
  let lastSwipeMs = -Infinity;

  /** Forget the hand: the next one starts afresh. */
  function reset(): void {
    id = null;
    recent = [];
    swiped = false;
  }

  return {
    reset,
    /**
     * Take the wrist of the orbiting hand, handId, at timeMs. sweeping: it moves fast; swipe: the
     * Command of a swipe that starts now; swiping: the rest of a swipe's sweep, after the swipe.
     */
    update(
      timeMs: number,
      handId: number,
      wrist: Vec2,
    ): { sweeping: boolean; swipe: Command | null; swiping: boolean } {
      if (handId !== id) {
        reset();
        id = handId;
      }
      const previous = recent[recent.length - 1];
      recent = [...recent.filter((s) => s.timeMs >= timeMs - SWIPE_WINDOW_MS), { timeMs, wrist }];
      const stepS = previous === undefined ? 0 : (timeMs - previous.timeMs) / 1000;
      const speed =
        previous === undefined || stepS <= 0
          ? 0
          : Math.hypot(wrist[0] - previous.wrist[0], wrist[1] - previous.wrist[1]) / stepS;
      const sweeping = speed > SWEEPING_IMAGE_HEIGHTS_PER_S;
      // The hand slows down after a swipe; that slowing is still the swipe, not an orbit.
      if (speed < SWIPE_SETTLED_IMAGE_HEIGHTS_PER_S) {
        swiped = false;
      }
      const swiping = swiped;
      const oldest = recent[0];
      const spanS = oldest === undefined ? 0 : (timeMs - oldest.timeMs) / 1000;
      // Measure over at least two frame steps (half the window), not a single one.
      if (
        oldest === undefined ||
        swiped ||
        spanS < SWIPE_WINDOW_MS / 2000 ||
        timeMs - lastSwipeMs < SWIPE_COOLDOWN_MS
      ) {
        return { sweeping, swipe: null, swiping };
      }
      const dx = wrist[0] - oldest.wrist[0];
      const dy = wrist[1] - oldest.wrist[1];
      if (
        Math.abs(dx) / spanS < SWIPE_SPEED_IMAGE_HEIGHTS_PER_S ||
        Math.abs(dx) < SWIPE_MIN_SIDEWAYS_RATIO * Math.abs(dy)
      ) {
        return { sweeping, swipe: null, swiping };
      }
      swiped = true;
      lastSwipeMs = timeMs;
      // The camera image is not mirrored: the presenter's right is the image's left (-x).
      return {
        sweeping,
        swipe: { type: dx < 0 ? "nextMicrostructure" : "previousMicrostructure" },
        swiping: false,
      };
    },
  };
}

export function createNavigator(): Navigator {
  let last: Last = null;
  /** The last frame's Commands, held back until this frame shows the gesture still going on. */
  let pending: Command[] = [];
  const swipes = createSwipeDetector();
  /** Orbit Commands held back while the hand sweeps, until it is clear whether it swipes. */
  let heldBack: Command[] = [];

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
      if (last?.gesture !== "orbit") {
        // A sweep that ends with the hand lost or changing shape is too unclear to orbit.
        swipes.reset();
        heldBack = [];
        return released;
      }
      // A swipe starts as a fast move of the open hand, which would orbit the camera before it
      // is fast enough to tell. So the orbit is held back while the hand sweeps, dropped if the
      // sweep turns out to be a swipe, and sent once the hand slows down if it does not.
      const { sweeping, swipe, swiping } = swipes.update(timeMs, last.id, last.wrist);
      if (swipe !== null || swiping) {
        heldBack = [];
        pending = [];
        return swipe === null ? [] : [swipe];
      }
      if (sweeping) {
        heldBack = [...heldBack, ...released];
        return [];
      }
      const all = [...heldBack, ...released];
      heldBack = [];
      return all;
    },
  };
}
