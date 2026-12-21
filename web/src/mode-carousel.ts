/**
 * Mode carousel: a V-sign held for MODE_CAROUSEL_HOLD_MS opens a carousel of the Modes, Navigate,
 * Pick and Slice from left to right as the presenter sees them on the mirrored screen, with the
 * current Mode centred. Each MODE_CAROUSEL_STEP_IMAGE_HEIGHTS of sideways wrist travel from where
 * it opened slides the next Mode that way into the centre (no further than the end Modes), and
 * dropping the V chooses the centred Mode. Moving up or down slides nothing; a V-sign dropped
 * before the carousel opens chooses nothing. Pure logic, with no DOM or MediaPipe.
 */
import type { Mode } from "./commands";
import { WRIST, type TrackedHand } from "./hands";
import { imagePoint } from "./hand-motion";

/** The Modes on the carousel, from left to right as the presenter sees them. */
export const CAROUSEL_MODES: readonly Mode[] = ["navigate", "pick", "slice"];

/** The Mode carousel as shown: the Mode in its centre. */
export interface ModeCarousel {
  centred: Mode;
}

/** A Presenter hand as the carousel needs it. */
export interface CarouselHand {
  id: number;
  smoothed: TrackedHand;
  /** Holds a V-sign that may act (not made while frozen or in the Mode cooldown). */
  holdsVSign: boolean;
  /** Shows a V-sign in this frame, not just one whose release dwell is still running. */
  showsVSign: boolean;
}

export interface ModeCarouselUpdate {
  /** The carousel to show after this frame, or null for none. */
  carousel: ModeCarousel | null;
  /** The Mode chosen in this frame by dropping the V, or null. */
  chosen: Mode | null;
}

export interface ModeCarouselTracker {
  /**
   * Take the Presenter hands of one frame, taken at timeMs, whether any V-sign is still held, a
   * lost hand's included, and the current Mode, which the carousel opens on. When blocked (frozen,
   * or a fist held) the carousel closes on nothing, and a V-sign then held must be dropped and made
   * again; so does losing the carousel's hand.
   */
  update(
    timeMs: number,
    imageAspect: number,
    hands: CarouselHand[],
    { blocked, vSignHeld, mode }: { blocked: boolean; vSignHeld: boolean; mode: Mode },
  ): ModeCarouselUpdate;
}

/** How long a V-sign must be held, after it counts as a Pose, to open the carousel: about 0.4 s from making it. */
const MODE_CAROUSEL_HOLD_MS = 250;
/** How far the wrist must move sideways, in image heights, to slide the carousel by one Mode. */
const MODE_CAROUSEL_STEP_IMAGE_HEIGHTS = 0.08;

export function createModeCarouselTracker(): ModeCarouselTracker {
  /** The hand holding a V-sign that may open the carousel, and since when. */
  let holding: { id: number; sinceMs: number } | null = null;
  /** The open carousel: its hand, where its wrist was when it opened (image heights), the index of the Mode it opened on and what is shown. */
  let open: { id: number; from: [number, number]; openedOn: number; shown: ModeCarousel } | null = null;
  /** Hands whose V-sign was blocked: they must drop it before it acts. */
  const spentIds = new Set<number>();

  return {
    update(timeMs, imageAspect, hands, { blocked, vSignHeld, mode }) {
      for (const id of spentIds) {
        if (!hands.some((hand) => hand.id === id && hand.holdsVSign)) {
          spentIds.delete(id);
        }
      }
      if (blocked || (open !== null && !vSignHeld && !hands.some(({ id }) => id === open?.id))) {
        for (const hand of hands) {
          if (hand.holdsVSign) {
            spentIds.add(hand.id);
          }
        }
        holding = null;
        open = null;
        return { carousel: null, chosen: null };
      }
      if (open !== null) {
        const carousel = open;
        const hand = hands.find(({ id }) => id === carousel.id);
        if (hand !== undefined && !hand.holdsVSign) {
          open = null;
          return { carousel: null, chosen: carousel.shown.centred };
        }
        // Only while the hand still shows the V: a hand dropping it moves as it changes shape.
        if (hand?.showsVSign === true) {
          // The view mirrors the camera image, so the presenter's right is image -x.
          const rightImageHeights = carousel.from[0] - imagePoint(hand.smoothed, WRIST, imageAspect)[0];
          const steps = Math.trunc(rightImageHeights / MODE_CAROUSEL_STEP_IMAGE_HEIGHTS);
          const index = Math.min(Math.max(carousel.openedOn + steps, 0), CAROUSEL_MODES.length - 1);
          const centred = CAROUSEL_MODES[index] ?? carousel.shown.centred;
          // A new object only when it slides, so the page is touched only then.
          if (centred !== carousel.shown.centred) {
            carousel.shown = { centred };
          }
        }
        return { carousel: carousel.shown, chosen: null };
      }
      const vSignHand =
        hands.find(({ id, holdsVSign }) => id === holding?.id && holdsVSign) ??
        hands.find(({ id, holdsVSign }) => holdsVSign && !spentIds.has(id));
      if (vSignHand === undefined) {
        holding = null;
        return { carousel: null, chosen: null };
      }
      if (holding?.id !== vSignHand.id) {
        holding = { id: vSignHand.id, sinceMs: timeMs };
      }
      // A V-sign already being dropped (its release dwell running) does not open the carousel.
      if (timeMs - holding.sinceMs < MODE_CAROUSEL_HOLD_MS || !vSignHand.showsVSign) {
        return { carousel: null, chosen: null };
      }
      const from = imagePoint(vSignHand.smoothed, WRIST, imageAspect);
      open = { id: vSignHand.id, from, openedOn: CAROUSEL_MODES.indexOf(mode), shown: { centred: mode } };
      holding = null;
      return { carousel: open.shown, chosen: null };
    },
  };
}
