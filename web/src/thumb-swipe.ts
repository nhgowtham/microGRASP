/**
 * Thumb swipe: the Visualize page's Gesture for going back to the Import page. A held thumbs left
 * (the thumb pointing to the presenter's left on the mirrored screen) moved to their left, by
 * THUMB_SWIPE_MIN_TRAVEL_IMAGE_HEIGHTS and mostly sideways, within THUMB_SWIPE_WINDOW_MS. A
 * thumbs left held still, as a pinching hand can briefly be misread, does not count, nor does a
 * one-frame jump of the tracked wrist: the travel must be spread over several frames. A frame
 * in which the hand is lost or shows another shape, while its thumbs left is still held, is
 * skipped. Pure logic, with no DOM, webcam or MediaPipe; time comes in with each frame.
 */
import { imagePoint } from "./hand-motion";
import { WRIST, type TrackedHand } from "./hands";
import type { Pose } from "./poses";

/** The wrist must travel this far to the presenter's left, in image heights. */
const THUMB_SWIPE_MIN_TRAVEL_IMAGE_HEIGHTS = 0.15;
/** It must travel that far within this long: a slow, deliberate move, or a quicker one. */
const THUMB_SWIPE_WINDOW_MS = 1500;
/** It travels at least this many times further sideways than up or down. */
const THUMB_SWIPE_MIN_SIDEWAYS_RATIO = 2;
/**
 * No one frame's step to the left makes up more than this share of the travel, so a jump of the
 * tracked wrist is not a swipe (the smoothing spreads a jump over a few frames, the most in the first).
 */
const THUMB_SWIPE_MAX_STEP_SHARE = 0.4;

/** A Presenter hand of one frame: its smoothed landmarks, its held Pose, the Pose it shows now and its tracking id. */
export interface ThumbSwipingHand {
  id: number;
  smoothed: TrackedHand;
  held: Pose | null;
  shown: Pose | null;
}

export interface ThumbSwipeDetector {
  /**
   * Take the Presenter hands of one frame, taken at timeMs, and return whether one of them has
   * just made a thumb swipe left. One hold swipes once: the hand must let go of the thumbs left
   * before it swipes again.
   */
  update(timeMs: number, imageAspect: number, hands: ThumbSwipingHand[]): boolean;
  /** Forget every hand's motion, while the swipe does not apply; it then starts afresh. */
  reset(): void;
}

interface WristSample {
  timeMs: number;
  wrist: [number, number];
}

/** Whether the wrist, now at the last of samples (oldest first), has swiped left since one of them. */
function swiped(samples: WristSample[]): boolean {
  const now = samples[samples.length - 1];
  if (now === undefined) {
    return false;
  }
  // From the newest back, the largest step to the left since each sample.
  let largestStep = 0;
  for (let i = samples.length - 2; i >= 0; i--) {
    const [x, y] = samples[i]?.wrist ?? now.wrist;
    const [nextX] = samples[i + 1]?.wrist ?? now.wrist;
    largestStep = Math.max(largestStep, nextX - x);
    // The view mirrors the camera image: the presenter's left is image +x.
    const left = now.wrist[0] - x;
    if (
      left >= THUMB_SWIPE_MIN_TRAVEL_IMAGE_HEIGHTS &&
      left >= THUMB_SWIPE_MIN_SIDEWAYS_RATIO * Math.abs(now.wrist[1] - y) &&
      largestStep <= THUMB_SWIPE_MAX_STEP_SHARE * left
    ) {
      return true;
    }
  }
  return false;
}

export function createThumbSwipeDetector(): ThumbSwipeDetector {
  /** The wrist of each hand holding a thumbs left, over the last THUMB_SWIPE_WINDOW_MS, by tracking id. */
  let samplesById = new Map<number, WristSample[]>();
  /** Hands whose thumbs left has swiped, until they let it go. */
  let spentIds = new Set<number>();

  return {
    update(timeMs, imageAspect, hands) {
      // A hand lost for a moment keeps its samples, which age out of the window.
      const next = new Map(
        [...samplesById].filter(([, samples]) => timeMs - (samples.at(-1)?.timeMs ?? -Infinity) <= THUMB_SWIPE_WINDOW_MS),
      );
      let swipe = false;
      for (const hand of hands) {
        if (hand.held !== "thumbsLeft") {
          next.delete(hand.id);
          spentIds.delete(hand.id);
          continue;
        }
        if (spentIds.has(hand.id) || hand.shown !== "thumbsLeft") {
          continue;
        }
        const samples = [
          ...(next.get(hand.id) ?? []),
          { timeMs, wrist: imagePoint(hand.smoothed, WRIST, imageAspect) },
        ].filter((sample) => timeMs - sample.timeMs <= THUMB_SWIPE_WINDOW_MS);
        if (swiped(samples)) {
          swipe = true;
          spentIds.add(hand.id);
          next.delete(hand.id);
        } else {
          next.set(hand.id, samples);
        }
      }
      samplesById = next;
      return swipe;
    },
    reset() {
      samplesById = new Map();
      spentIds = new Set();
    },
  };
}
