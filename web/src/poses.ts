/**
 * Poses: which Pose each Presenter hand holds, from its landmarks over time. Pure logic, with no
 * DOM, webcam or MediaPipe; time comes in with each frame and is never read from a clock.
 *
 * Each hand is followed from frame to frame by its wrist, its landmarks are smoothed with a One
 * Euro filter (Casiez, Roussel and Vogel 2012, "1€ filter: a simple speed-based low-pass filter
 * for noisy input in interactive systems", CHI 2012, doi:10.1145/2207676.2208639), and the
 * smoothed hand is classified from finger-extension angles and the pinch distance normalised by
 * palm size. A Pose counts only once it has been seen for ENTER_DWELL_MS, and a held Pose ends
 * only once it has been missing for RELEASE_DWELL_MS, so a passing shape or a brief tracker
 * flicker changes nothing. These timings are the ones validated in the Mode and Pose prototype
 * (#12, branch prototype/mode-pose).
 */
import type { Landmark, TrackedHand } from "./hands";

export type Pose = "fist" | "openPalm" | "point" | "pinch" | "vSign" | "thumbsUp" | "littleFinger";

export interface PoseUpdate {
  /** The held Pose of each Presenter hand, in the order given; null while it holds none. */
  presenterPoses: (Pose | null)[];
  /**
   * Every Pose still held, including that of a hand lost in the last RELEASE_DWELL_MS, whose
   * Pose has not yet ended.
   */
  heldPoses: Pose[];
  /**
   * Each Presenter hand with its landmarks smoothed, in the order given; an id that stays the
   * same for as long as the hand is followed from frame to frame; and the Pose this frame shows,
   * held or not (null for none).
   */
  presenterHands: { id: number; smoothed: TrackedHand; shown: Pose | null }[];
}

export interface PoseTracker {
  /** Take the Presenter hands of one frame, taken at timeMs, and return the held Poses. */
  update(timeMs: number, imageAspect: number, presenter: TrackedHand[]): PoseUpdate;
}

const ENTER_DWELL_MS = 150;
const RELEASE_DWELL_MS = 100;

// One Euro filter settings for landmarks in normalised image coordinates. At rest the cutoff is
// MIN_CUTOFF_HZ, which removes tremor; a finger closing at about one image width per second
// raises it to about 11 Hz, so a change of shape is not held back.
const MIN_CUTOFF_HZ = 1.5;
const SPEED_COEFFICIENT = 10;
const DERIVATIVE_CUTOFF_HZ = 1;

/** A hand in the next frame is the same hand if its wrist moved less than this. */
const MAX_WRIST_STEP_IMAGE_HEIGHTS = 0.2;

// Landmark indices in MediaPipe's hand model.
const WRIST = 0;
// The thumb's root (CMC joint), base (MCP joint) and tip.
const THUMB_ROOT = 1;
const THUMB_BASE = 2;
const THUMB_TIP = 4;
const FINGER_BASES = [5, 9, 13, 17] as const; // index, middle, ring, pinky
const INDEX_TIP = 8;
const MIDDLE_FINGER_BASE = 9;

/**
 * A finger bent by less than this from the line it starts on is extended; by more than
 * CURLED_BEND_RAD, curled; in between (a relaxed, half-bent finger), neither.
 */
const EXTENDED_BEND_RAD = (45 * Math.PI) / 180;
const CURLED_BEND_RAD = (75 * Math.PI) / 180;
/** Thumb and index tips closer than this many palm sizes are pinching. */
const PINCH_DISTANCE_NORM = 0.25;
/** A thumb points up when its base-to-tip direction is within about 50° of image up. */
const THUMB_UP_MIN_COS = 0.65;

type Vec3 = [number, number, number];
type Finger = "extended" | "curled" | "neither";

/** A landmark in image heights, with x and z scaled by the aspect so all three axes compare. */
function point(hand: TrackedHand, index: number, imageAspect: number): Vec3 {
  const landmark = hand.landmarks[index];
  if (landmark === undefined) {
    return [Number.NaN, Number.NaN, Number.NaN];
  }
  return [landmark.x * imageAspect, landmark.y, landmark.z * imageAspect];
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function length(v: Vec3): number {
  return Math.hypot(v[0], v[1], v[2]);
}

function angleRad(a: Vec3, b: Vec3): number {
  const cos = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (length(a) * length(b));
  return Math.acos(Math.min(1, Math.max(-1, cos)));
}

/**
 * How far a finger bends: the angle between the bone leading into its first joint (from
 * before to base) and the line from that joint to its tip. Comparing long spans rather than
 * summing the angle at each joint keeps MediaPipe's depth noise on the short bones from
 * adding up.
 */
function bendRad(before: Vec3, base: Vec3, tip: Vec3): number {
  return angleRad(sub(base, before), sub(tip, base));
}

function finger(bend: number): Finger {
  if (bend < EXTENDED_BEND_RAD) {
    return "extended";
  }
  return bend > CURLED_BEND_RAD ? "curled" : "neither";
}

/** The Pose one hand's landmarks show, or null if they show none. */
function classify(hand: TrackedHand, imageAspect: number): Pose | null {
  const p = (index: number) => point(hand, index, imageAspect);
  const palmSize = length(sub(p(MIDDLE_FINGER_BASE), p(WRIST)));
  if (!(palmSize > 0)) {
    return null;
  }
  const [index, middle, ring, pinky] = FINGER_BASES.map((base) =>
    finger(bendRad(p(WRIST), p(base), p(base + 3))),
  );

  if ([index, middle, ring, pinky].every((f) => f === "curled")) {
    const thumbBaseToTip = sub(p(THUMB_TIP), p(THUMB_BASE));
    const thumbUp = -thumbBaseToTip[1] / length(thumbBaseToTip) > THUMB_UP_MIN_COS;
    const thumb = finger(bendRad(p(THUMB_ROOT), p(THUMB_BASE), p(THUMB_TIP)));
    return thumb === "extended" && thumbUp ? "thumbsUp" : "fist";
  }
  // Before the pinch: a thumb tucked over the curled index finger may rest near its tip. A thumb
  // held out as well (the shaka sign) is not this Pose.
  if ([index, middle, ring].every((f) => f === "curled") && pinky === "extended") {
    const thumb = finger(bendRad(p(THUMB_ROOT), p(THUMB_BASE), p(THUMB_TIP)));
    return thumb === "extended" ? null : "littleFinger";
  }
  if (length(sub(p(THUMB_TIP), p(INDEX_TIP))) / palmSize < PINCH_DISTANCE_NORM) {
    return "pinch";
  }
  // The index, middle, ring and pinky fingers of each remaining Pose.
  const isShape = (...expected: Finger[]) =>
    [index, middle, ring, pinky].every((f, i) => f === expected[i]);
  if (isShape("extended", "extended", "extended", "extended")) {
    return "openPalm";
  }
  if (isShape("extended", "extended", "curled", "curled")) {
    return "vSign";
  }
  if (isShape("extended", "curled", "curled", "curled")) {
    return "point";
  }
  return null;
}

/** A One Euro filter on one coordinate. */
interface OneEuro {
  value: number;
  derivative: number;
}

function smoothingFactor(cutoffHz: number, dtS: number): number {
  const timeConstantS = 1 / (2 * Math.PI * cutoffHz);
  return 1 / (1 + timeConstantS / dtS);
}

function filtered(state: OneEuro, raw: number, dtS: number): number {
  const rawDerivative = (raw - state.value) / dtS;
  state.derivative += (rawDerivative - state.derivative) * smoothingFactor(DERIVATIVE_CUTOFF_HZ, dtS);
  const cutoffHz = MIN_CUTOFF_HZ + SPEED_COEFFICIENT * Math.abs(state.derivative);
  state.value += (raw - state.value) * smoothingFactor(cutoffHz, dtS);
  return state.value;
}

/** One hand followed across frames, with its smoothed landmarks and its Pose dwell state. */
interface Track {
  id: number;
  wrist: [number, number];
  filters: OneEuro[][];
  lastMs: number;
  /** The Pose the latest frame showed, and since when. */
  seen: Pose | null;
  seenSinceMs: number;
  held: Pose | null;
  /** When the seen Pose stopped matching the held one, if it has. */
  heldMissingSinceMs: number | null;
}

function wristOf(hand: TrackedHand, imageAspect: number): [number, number] {
  const wrist = hand.landmarks[WRIST] ?? { x: Number.NaN, y: Number.NaN };
  return [wrist.x * imageAspect, wrist.y];
}

function newTrack(id: number, hand: TrackedHand, timeMs: number, imageAspect: number): Track {
  return {
    id,
    wrist: wristOf(hand, imageAspect),
    filters: hand.landmarks.map(({ x, y, z }) => [x, y, z].map((value) => ({ value, derivative: 0 }))),
    lastMs: timeMs,
    seen: null,
    seenSinceMs: timeMs,
    held: null,
    heldMissingSinceMs: null,
  };
}

/** The hand smoothed by the track's filters, which it updates. */
function smooth(track: Track, hand: TrackedHand, timeMs: number): TrackedHand {
  const dtS = (timeMs - track.lastMs) / 1000;
  track.lastMs = timeMs;
  const landmarks = hand.landmarks.map((landmark: Landmark, i): Landmark => {
    const filters = track.filters[i];
    if (filters === undefined || dtS <= 0) {
      return landmark;
    }
    const [x, y, z] = [landmark.x, landmark.y, landmark.z].map((raw, axis) => {
      const state = filters[axis];
      return state === undefined ? raw : filtered(state, raw, dtS);
    }) as Vec3;
    return { x, y, z };
  });
  return { landmarks };
}

/** Apply any enter or release dwell that has completed by timeMs. */
function advance(track: Track, timeMs: number): void {
  if (track.heldMissingSinceMs !== null && timeMs - track.heldMissingSinceMs >= RELEASE_DWELL_MS) {
    track.held = null;
    track.heldMissingSinceMs = null;
  }
  if (track.held === null && track.seen !== null && timeMs - track.seenSinceMs >= ENTER_DWELL_MS) {
    track.held = track.seen;
  }
}

function see(track: Track, pose: Pose | null, timeMs: number): void {
  advance(track, timeMs);
  if (pose !== track.seen) {
    track.seen = pose;
    track.seenSinceMs = timeMs;
    if (pose === track.held) {
      track.heldMissingSinceMs = null;
    } else if (track.held !== null) {
      track.heldMissingSinceMs ??= timeMs;
    }
  }
  advance(track, timeMs);
}

/**
 * Pair this frame's hands with the tracks of earlier frames, nearest wrists first; returns the
 * track index for each hand, or -1 for a hand that is new.
 */
function match(tracks: Track[], wrists: [number, number][]): number[] {
  const pairs = wrists.flatMap((wrist, hand) =>
    tracks.map((track, trackIndex) => ({
      hand,
      trackIndex,
      distance: Math.hypot(wrist[0] - track.wrist[0], wrist[1] - track.wrist[1]),
    })),
  );
  pairs.sort((a, b) => a.distance - b.distance);
  const trackOf = wrists.map(() => -1);
  const claimed = new Set<number>();
  for (const { hand, trackIndex, distance } of pairs) {
    if (distance <= MAX_WRIST_STEP_IMAGE_HEIGHTS && trackOf[hand] === -1 && !claimed.has(trackIndex)) {
      trackOf[hand] = trackIndex;
      claimed.add(trackIndex);
    }
  }
  return trackOf;
}

export function createPoseTracker(): PoseTracker {
  let tracks: Track[] = [];
  let nextId = 0;

  return {
    update(timeMs, imageAspect, presenter) {
      const wrists = presenter.map((hand) => wristOf(hand, imageAspect));
      const trackOf = match(tracks, wrists);
      const followed = presenter.map((hand, i) => {
        const known = tracks[trackOf[i] ?? -1];
        const track = known ?? newTrack(nextId++, hand, timeMs, imageAspect);
        track.wrist = wrists[i] ?? track.wrist;
        const smoothed = smooth(track, hand, timeMs);
        see(track, classify(smoothed, imageAspect), timeMs);
        return { track, smoothed };
      });
      const current = followed.map(({ track }) => track);
      // A hand that left the picture shows no Pose; its held Pose ends after the release dwell.
      const lost = tracks.filter((track) => !current.includes(track));
      lost.forEach((track) => see(track, null, timeMs));
      tracks = [...current, ...lost.filter((track) => track.held !== null)];

      return {
        presenterPoses: current.map((track) => track.held),
        heldPoses: tracks.flatMap((track) => (track.held === null ? [] : [track.held])),
        presenterHands: followed.map(({ track, smoothed }) => ({ id: track.id, smoothed, shown: track.seen })),
      };
    },
  };
}
