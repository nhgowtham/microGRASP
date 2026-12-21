/**
 * Shutter: the two-hand Gesture for the Snapshot. One Presenter hand holds a still open palm
 * (see still-palm.ts) while the other, just beside it on either side, opens a C or an L of thumb
 * and index and snaps its index down onto its thumb (see shutterShape in poses.ts). Pure logic,
 * with no DOM, webcam or MediaPipe; time comes in with each frame and is never read from a clock.
 *
 * A C is beside a still palm when its wrist is within BESIDE_ACROSS_PALMS palm sizes of the
 * palm's wrist across the image and BESIDE_ALONG_PALMS up or down, in the palm's own palm sizes,
 * so the distance does not depend on how far the Presenter stands from the camera. It clicks when
 * it goes from open to shut within SNAP_MS: a C closed slowly clicks nothing. It clicks once,
 * until it opens again. From the click until the hand lets go of the Pose it closed into (a fist,
 * a pinch or a thumb), it is snapped: that Pose is the Shutter's, not one that freezes or picks.
 */
import { imagePoint } from "./hand-motion";
import { WRIST, palmSizeImageHeights, type TrackedHand } from "./hands";
import { shutterShape, type Pose } from "./poses";

/** Between the wrists of a C beside a still palm, at most this many palm sizes across the image. */
const BESIDE_ACROSS_PALMS = 3;
/** ... and at most this many up or down: about the same height. */
const BESIDE_ALONG_PALMS = 1;
/**
 * A C must go from open to shut within this time to click. Real snaps take 80 to 150 ms, a slow
 * one 330 ms; a C held half shut on its way takes longer. A pinch never shuts (see shutterShape).
 */
const SNAP_MS = 400;
/** The Poses a C may close into. */
const CLOSED_POSES: ReadonlySet<Pose> = new Set(["fist", "pinch", "thumbsUp", "thumbsLeft", "thumbsRight"]);

export interface ShutterUpdate {
  /** A C beside a still palm snapped shut in this frame. */
  clicked: boolean;
  /**
   * The tracking ids of the hands whose C has clicked and not opened since: the fist or pinch it
   * closed into is the Shutter's, so it neither freezes the view nor picks.
   */
  snappedIds: Set<number>;
}

export interface Shutter {
  /**
   * Take the Presenter hands of one frame, taken at timeMs, with their smoothed landmarks and the
   * Pose each holds, and the tracking ids of those holding a still open palm.
   */
  update(
    timeMs: number,
    imageAspect: number,
    hands: { id: number; smoothed: TrackedHand; held: Pose | null }[],
    stillPalmIds: Set<number>,
  ): ShutterUpdate;
}

export function createShutter(): Shutter {
  /**
   * Each C beside a still palm, by tracking id: when it was last open, whether it has shut since,
   * whether that shut clicked, and whether it has held a Pose it closed into since.
   */
  const cShapes = new Map<number, { openAtMs: number | null; shut: boolean; snapped: boolean; heldClosed: boolean }>();

  return {
    update(timeMs, imageAspect, hands, stillPalmIds) {
      const palms = hands.filter(({ id }) => stillPalmIds.has(id)).map(({ smoothed }) => smoothed);
      /** Whether hand's wrist is beside a still palm's. */
      const besidePalm = (hand: TrackedHand) => {
        const [x, y] = imagePoint(hand, WRIST, imageAspect);
        return palms.some((palm) => {
          const [px, py] = imagePoint(palm, WRIST, imageAspect);
          const palmSize = palmSizeImageHeights(palm, imageAspect);
          return Math.abs(x - px) <= BESIDE_ACROSS_PALMS * palmSize && Math.abs(y - py) <= BESIDE_ALONG_PALMS * palmSize;
        });
      };
      let clicked = false;
      const seen = new Set<number>();
      for (const { id, smoothed, held } of hands) {
        const shape = stillPalmIds.has(id) ? null : shutterShape(smoothed, imageAspect);
        const c = cShapes.get(id) ?? { openAtMs: null, shut: false, snapped: false, heldClosed: false };
        const closed = held !== null && CLOSED_POSES.has(held);
        // Snapped, the C stays the Shutter's until it lets go of the Pose it closed into, wherever
        // the palm is: the Pose ends only a moment after the hand has opened.
        if (c.snapped) {
          c.heldClosed ||= closed;
          c.snapped = closed || (!c.heldClosed && shape !== null && shape !== "open");
        }
        if (!c.snapped && (shape === null || !besidePalm(smoothed))) {
          continue;
        }
        seen.add(id);
        cShapes.set(id, c);
        if (shape === "open") {
          Object.assign(c, { openAtMs: timeMs, shut: false });
        } else if (shape === "shut" && !c.shut) {
          c.shut = true;
          c.snapped = c.openAtMs !== null && timeMs - c.openAtMs <= SNAP_MS;
          c.heldClosed = false;
          clicked ||= c.snapped;
        }
      }
      for (const id of cShapes.keys()) {
        if (!seen.has(id)) {
          cShapes.delete(id);
        }
      }
      const snappedIds = new Set([...cShapes].filter(([, { snapped }]) => snapped).map(([id]) => id));
      return { clicked, snappedIds };
    },
  };
}
