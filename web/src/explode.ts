/**
 * Explode: turns two open hands in Pick Mode into Explode Commands. Pure logic, with no DOM,
 * webcam or MediaPipe; time comes in with each frame and is never read from a clock.
 *
 * Two open palms, the only Presenter hands, Explode the Grains as they spread apart and
 * reassemble them as they come back together: the Explode amount changes with the distance
 * between the wrists, from wherever it was. A change slower than a dead-zone speed is dropped,
 * so hands held still do not drift the Grains.
 */
import { beyondDeadZone, imagePoint } from "./hand-motion";
import { WRIST } from "./hands";
import type { NavigatingHand } from "./navigate";
import type { Command } from "./commands";

/** Spreading the wrists one image height further apart adds this much to the Explode amount. */
const EXPLODE_PER_IMAGE_HEIGHT = 4;
/** A change of the wrists' spread slower than this, in image heights per second, is sway. */
const EXPLODE_DEAD_ZONE_IMAGE_HEIGHTS_PER_S = 0.1;
/** The Explode amount stays within this: Grains at most this many times further out again. */
export const MAX_EXPLODE_AMOUNT = 3;

export interface Exploder {
  /**
   * Take the Presenter hands of one frame, taken at timeMs, and the Explode amount now, and
   * return the Explode Command their spreading or closing since the last frame triggers. Give
   * no hands while Explode does not apply (another Mode, or a frozen view); motion then starts
   * afresh.
   */
  update(timeMs: number, imageAspect: number, hands: NavigatingHand[], amount: number): Command[];
}

export function createExploder(): Exploder {
  let last: { ids: [number, number]; timeMs: number; spread: number } | null = null;

  return {
    update(timeMs, imageAspect, hands, amount) {
      const [a, b] = hands;
      if (a === undefined || b === undefined || hands.length !== 2 || !hands.every(({ pose }) => pose === "openPalm")) {
        last = null;
        return [];
      }
      const [ax, ay] = imagePoint(a.smoothed, WRIST, imageAspect);
      const [bx, by] = imagePoint(b.smoothed, WRIST, imageAspect);
      // Presenter hands are ordered by size, which can swap from frame to frame; compare as a set.
      const ids: [number, number] = a.id < b.id ? [a.id, b.id] : [b.id, a.id];
      const previous = last;
      last = { ids, timeMs, spread: Math.hypot(ax - bx, ay - by) };
      if (previous === null || previous.ids[0] !== ids[0] || previous.ids[1] !== ids[1] || timeMs <= previous.timeMs) {
        return [];
      }
      const dtS = (timeMs - previous.timeMs) / 1000;
      const [change] = beyondDeadZone([last.spread - previous.spread], dtS, EXPLODE_DEAD_ZONE_IMAGE_HEIGHTS_PER_S) as [
        number,
      ];
      const next = Math.min(MAX_EXPLODE_AMOUNT, Math.max(0, amount + change * EXPLODE_PER_IMAGE_HEIGHT));
      return next === amount ? [] : [{ type: "explode", amount: next }];
    },
  };
}
