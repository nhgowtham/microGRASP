/**
 * Palm push: the Import page's Gesture for opening the centred Microstructure. An open palm
 * pushed toward the camera looks larger quickly, and stays about where it was in the image; a
 * palm drifting nearer slowly does not count, nor an arm swinging down past the camera.
 * Pure logic, with no DOM, webcam or MediaPipe; time comes in with each frame.
 */
import { MIDDLE_FINGER_BASE, WRIST, palmSizeImageHeights } from "./hands";
import type { NavigatingHand } from "./navigate";

export interface PalmPushDetector {
  /**
   * Take the Presenter hands of one frame, taken at timeMs, and return the tracking id of an
   * open palm among them just pushed toward the camera, or null for none. One push counts once.
   */
  update(timeMs: number, imageAspect: number, hands: NavigatingHand[]): number | null;
}

/** The palm's growth is measured over this long. */
const PUSH_WINDOW_MS = 250;
/** Within PUSH_WINDOW_MS the palm must look this many times larger. */
const PUSH_MIN_GROWTH = 1.25;
/** Meanwhile the middle of the palm moves less than this many (current) palm sizes. */
const PUSH_MAX_TRAVEL_PALM_SIZES = 0.5;


/** One frame of an open palm: its apparent size, and the middle of the palm, in image heights (x by the aspect). */
interface Sample {
  timeMs: number;
  palmSize: number;
  middle: [number, number];
}

function sampleOf(hand: NavigatingHand, timeMs: number, imageAspect: number): Sample | null {
  const wrist = hand.smoothed.landmarks[WRIST];
  const base = hand.smoothed.landmarks[MIDDLE_FINGER_BASE];
  if (wrist === undefined || base === undefined) {
    return null;
  }
  return {
    timeMs,
    palmSize: palmSizeImageHeights(hand.smoothed, imageAspect),
    middle: [((wrist.x + base.x) / 2) * imageAspect, (wrist.y + base.y) / 2],
  };
}

export function createPalmPushDetector(): PalmPushDetector {
  /** The recent samples of each open palm, by tracking id, oldest first. */
  let samplesById = new Map<number, Sample[]>();

  return {
    update(timeMs, imageAspect, hands) {
      const next = new Map<number, Sample[]>();
      let pushedId: number | null = null;
      for (const hand of hands) {
        const sample = hand.pose === "openPalm" ? sampleOf(hand, timeMs, imageAspect) : null;
        if (sample === null) {
          continue;
        }
        const samples = [...(samplesById.get(hand.id) ?? []), sample].filter(
          (earlier) => timeMs - earlier.timeMs <= PUSH_WINDOW_MS,
        );
        const [oldest] = samples;
        const travel =
          oldest === undefined
            ? Infinity
            : Math.hypot(sample.middle[0] - oldest.middle[0], sample.middle[1] - oldest.middle[1]);
        if (
          oldest !== undefined &&
          sample.palmSize >= PUSH_MIN_GROWTH * oldest.palmSize &&
          travel < PUSH_MAX_TRAVEL_PALM_SIZES * sample.palmSize
        ) {
          pushedId = hand.id;
          // The push is spent: growing on does not count again.
          next.set(hand.id, [sample]);
        } else {
          next.set(hand.id, samples);
        }
      }
      samplesById = next;
      return pushedId;
    },
  };
}
