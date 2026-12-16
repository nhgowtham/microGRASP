/**
 * Hand motion: where a Presenter hand is and how it is turned in the camera image, for the
 * Modes that follow a moving hand (Navigate, Pick and Slice). Pure logic, with no DOM or MediaPipe.
 */
import type { TrackedHand } from "./hands";

const WRIST = 0;
const FINGER_BASES = [5, 9, 13, 17] as const; // index, middle, ring, pinky

/** A landmark in image heights (x scaled by the aspect), so both axes compare. */
export function imagePoint(hand: TrackedHand, index: number, imageAspect: number): [number, number] {
  const landmark = hand.landmarks[index] ?? { x: Number.NaN, y: Number.NaN };
  return [landmark.x * imageAspect, landmark.y];
}

/**
 * How far the hand is turned in the camera image: the angle of the line from its wrist to the
 * middle of its four finger bases from image up, clockwise in the camera image positive.
 * Averaging the bases keeps their tremor from turning the line.
 */
export function handTurnRad(hand: TrackedHand, imageAspect: number): number {
  const wrist = imagePoint(hand, WRIST, imageAspect);
  const bases = FINGER_BASES.map((index) => imagePoint(hand, index, imageAspect));
  const x = bases.reduce((sum, [bx]) => sum + bx, 0) / bases.length;
  const y = bases.reduce((sum, [, by]) => sum + by, 0) / bases.length;
  return Math.atan2(x - wrist[0], wrist[1] - y);
}

/** An angle wrapped into [-π, π). */
export function wrapped(angleRad: number): number {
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
