/**
 * Still palm: which Presenter hands hold an open palm still, as multi-Pick and the Explode check
 * need. Pure logic, with no DOM, webcam or MediaPipe; time comes in with each frame and is never
 * read from a clock.
 *
 * A hand holds a still palm once it has held an open palm for STILL_FOR_MS and its wrist has
 * stayed within STILL_RADIUS_IMAGE_HEIGHTS of where it is now for that long.
 */
import { imagePoint } from "./hand-motion";
import { WRIST } from "./hands";
import type { NavigatingHand } from "./navigate";

/** How long an open palm must be held still before it counts as still. */
const STILL_FOR_MS = 300;
/**
 * How far the wrist may have been from where it is now during the last STILL_FOR_MS, in image
 * heights: above a held hand's tremor and slow sway, below a hand moving on purpose.
 */
const STILL_RADIUS_IMAGE_HEIGHTS = 0.02;

export interface StillPalms {
  /**
   * Take the Presenter hands of one frame, taken at timeMs, each with the Pose it holds, and
   * return the tracking ids of those holding a still open palm.
   */
  update(timeMs: number, imageAspect: number, hands: NavigatingHand[]): Set<number>;
}

export function createStillPalms(): StillPalms {
  /** Each open palm's wrist positions over the last STILL_FOR_MS, and since when it is open, by tracking id. */
  const palms = new Map<number, { sinceMs: number; wrists: { timeMs: number; at: [number, number] }[] }>();

  return {
    update(timeMs, imageAspect, hands) {
      const still = new Set<number>();
      const open = new Set<number>();
      for (const { id, smoothed, pose } of hands) {
        if (pose !== "openPalm") {
          continue;
        }
        open.add(id);
        const palm = palms.get(id) ?? { sinceMs: timeMs, wrists: [] };
        palms.set(id, palm);
        const at = imagePoint(smoothed, WRIST, imageAspect);
        palm.wrists = [...palm.wrists.filter((wrist) => wrist.timeMs >= timeMs - STILL_FOR_MS), { timeMs, at }];
        const reach = Math.max(...palm.wrists.map((wrist) => Math.hypot(wrist.at[0] - at[0], wrist.at[1] - at[1])));
        if (timeMs - palm.sinceMs >= STILL_FOR_MS && reach <= STILL_RADIUS_IMAGE_HEIGHTS) {
          still.add(id);
        }
      }
      for (const id of palms.keys()) {
        if (!open.has(id)) {
          palms.delete(id);
        }
      }
      return still;
    },
  };
}
