/**
 * Navigate: turns the Presenter hands of Navigate Mode into camera Commands. Pure logic, with no
 * DOM, webcam or MediaPipe; time comes in with each frame and is never read from a clock.
 *
 * One open palm, the only Presenter hand, orbits the camera as its wrist moves. The landmarks
 * come in already smoothed (see poses.ts); on top of that, a motion slower than a dead-zone
 * speed is dropped, so the tremor and slow sway of a hand held still do not move the camera.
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

const WRIST = 0;

type Vec2 = [number, number];

/** A landmark in image heights (x scaled by the aspect), so both axes compare. */
function imagePoint(hand: TrackedHand, index: number, imageAspect: number): Vec2 {
  const landmark = hand.landmarks[index] ?? { x: Number.NaN, y: Number.NaN };
  return [landmark.x * imageAspect, landmark.y];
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

/** What the last frame's gesture was, to measure this frame's motion from. */
type Last = { gesture: "orbit"; id: number; timeMs: number; wrist: Vec2 } | null;

export function createNavigator(): Navigator {
  let last: Last = null;

  return {
    update(timeMs, imageAspect, hands) {
      const [only] = hands;
      if (hands.length !== 1 || only === undefined || only.pose !== "openPalm") {
        last = null;
        return [];
      }
      const wrist = imagePoint(only.smoothed, WRIST, imageAspect);
      const previous = last;
      last = { gesture: "orbit", id: only.id, timeMs, wrist };
      if (previous === null || previous.id !== only.id || timeMs <= previous.timeMs) {
        return [];
      }
      const dtS = (timeMs - previous.timeMs) / 1000;
      const [dx, dy] = beyondDeadZone(
        [wrist[0] - previous.wrist[0], wrist[1] - previous.wrist[1]],
        dtS,
        ORBIT_DEAD_ZONE_IMAGE_HEIGHTS_PER_S,
      ) as Vec2;
      if (dx === 0 && dy === 0) {
        return [];
      }
      // The camera image is not mirrored, so the presenter's right is the image's left (-x).
      // Like the mouse: moving right turns the Microstructure right (the camera goes left), and
      // moving up tips its top away (the camera goes down).
      return [
        {
          type: "orbit",
          deltaAzimuthRad: dx * ORBIT_RAD_PER_IMAGE_HEIGHT,
          deltaPolarRad: -dy * ORBIT_RAD_PER_IMAGE_HEIGHT,
        },
      ];
    },
  };
}
