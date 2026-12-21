/**
 * Hand frames, as the tracker adapter emits them, and the Presenter-hand filter the Session
 * applies to them. Pure logic, with no DOM, webcam or MediaPipe.
 */

/**
 * One hand landmark in normalised image coordinates: x is a fraction of the image width from
 * the left of the camera image (not mirrored), y a fraction of the image height from the top,
 * and z MediaPipe's depth relative to the wrist, on roughly the same scale as x.
 */
export interface Landmark {
  x: number;
  y: number;
  z: number;
}

/** A hand as the tracker sees it: MediaPipe's 21 landmarks, wrist first. */
export interface TrackedHand {
  landmarks: Landmark[];
}

/** Every hand the tracker found in one camera image. */
export interface HandFrame {
  /** When the camera image was taken, in ms on the tracker's clock. */
  timeMs: number;
  /** Width over height of the camera image, to compare x and y distances. */
  imageAspect: number;
  hands: TrackedHand[];
}

/** Why a hand does not drive Gestures: too far from the camera, or a third hand. */
export type IgnoredReason = "tooSmall" | "extraHand";

export interface IgnoredHand {
  hand: TrackedHand;
  reason: IgnoredReason;
}

/** The hands of the latest frame, split into Presenter hands and ignored hands. */
export interface Hands {
  presenter: TrackedHand[];
  ignored: IgnoredHand[];
}

// Landmark indices in MediaPipe's hand model.
export const WRIST = 0;
/** The thumb's root (CMC joint), base (MCP joint) and tip. */
export const THUMB_ROOT = 1;
export const THUMB_BASE = 2;
export const THUMB_TIP = 4;
export const INDEX_TIP = 8;
export const MIDDLE_FINGER_BASE = 9;

/**
 * The wrist to middle-finger base distance of an adult hand is about 9.5 cm. A 70° webcam
 * whose 16:9 image is about 1.6 m tall at 2 m sees it as about 0.06 image heights.
 */
const MIN_PALM_SIZE_IMAGE_HEIGHTS = 0.06;
const MAX_PRESENTER_HANDS = 2;

/** Wrist to middle-finger base distance in image heights, whichever way the hand points. */
export function palmSizeImageHeights(hand: TrackedHand, imageAspect: number): number {
  const wrist = hand.landmarks[WRIST];
  const middleBase = hand.landmarks[MIDDLE_FINGER_BASE];
  if (wrist === undefined || middleBase === undefined) {
    return 0;
  }
  return Math.hypot((middleBase.x - wrist.x) * imageAspect, middleBase.y - wrist.y);
}

/**
 * Keep the Presenter hands of a frame: hands above the size threshold, at most two, choosing
 * the largest (nearest the camera), in the order the tracker reported them.
 */
export function presenterHands(frame: HandFrame): Hands {
  const sized = frame.hands.map((hand) => ({
    hand,
    palmSize: palmSizeImageHeights(hand, frame.imageAspect),
  }));
  const largeEnough = sized.filter(({ palmSize }) => palmSize >= MIN_PALM_SIZE_IMAGE_HEIGHTS);
  const kept = new Set(
    [...largeEnough]
      .sort((a, b) => b.palmSize - a.palmSize)
      .slice(0, MAX_PRESENTER_HANDS)
      .map(({ hand }) => hand),
  );
  return {
    presenter: frame.hands.filter((hand) => kept.has(hand)),
    ignored: sized
      .filter(({ hand }) => !kept.has(hand))
      .map(({ hand, palmSize }) => ({
        hand,
        reason: palmSize < MIN_PALM_SIZE_IMAGE_HEIGHTS ? "tooSmall" : "extraHand",
      })),
  };
}

/** Why hand tracking could not start; the page still works with the mouse. */
export type TrackerFailure = "cameraRefused" | "noCamera" | "trackerFailed";

/** Raised by the tracker adapter when it cannot start tracking. */
export class TrackerError extends Error {
  constructor(
    readonly failure: TrackerFailure,
    /** What went wrong, for a failure with no message of its own. */
    readonly detail = "",
  ) {
    super(detail === "" ? failure : `${failure}: ${detail}`);
    this.name = "TrackerError";
  }
}
