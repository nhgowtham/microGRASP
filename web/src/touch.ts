/**
 * Touch: turns the fingers on the view into touch gestures (a tap, a double tap, a long-press, a
 * one-finger drag, and two fingers spreading and twisting). Pure logic, with no DOM; time comes
 * in with each input and is never read from a clock. The Session maps the gestures, Mode by
 * Mode, to the Commands of the matching Gestures.
 *
 * Once a second finger goes down, the fingers make only the two-finger gesture, and once one of
 * them lifts, none of the fingers still down acts until all have lifted, so a pinch that ends
 * one finger at a time does not tap or drag.
 */
import { wrapped } from "./hand-motion";
import type { ViewPoint } from "./commands";

/**
 * One touch input: finger id goes down, moves or lifts at timeMs, at (xPx, yPx) in screen pixels
 * (x to the right, y down) and at on the view. A cancelled finger (the browser took the touch)
 * makes no tap. A wait says time has passed with no input, so a finger held still becomes a
 * long-press.
 */
export type TouchInput =
  | { kind: "down"; id: number; timeMs: number; xPx: number; yPx: number; at: ViewPoint }
  | { kind: "move"; id: number; timeMs: number; xPx: number; yPx: number; at: ViewPoint }
  | { kind: "up"; id: number; timeMs: number }
  | { kind: "cancel"; id: number; timeMs: number }
  | { kind: "wait"; timeMs: number };

export type TouchGesture =
  /** A finger down and up again in place, quickly; at is where it went down. */
  | { type: "tap"; at: ViewPoint }
  /** A second tap within DOUBLE_TAP_MS of a tap, near it; at is where it went down. */
  | { type: "doubleTap"; at: ViewPoint }
  /** A finger held in place for LONG_PRESS_MS; at is where it went down. It may drag after. */
  | { type: "longPress"; at: ViewPoint }
  /**
   * The one finger on the view moved, once it has moved off the place it went down (first is
   * true then): startAt is where it went down, stepPx how far it moved since the last drag
   * (since it went down, the first time), totalPx how far since it went down, in screen pixels
   * (x to the right, y down), and totalRel the same on the view, as fractions of its width and
   * height.
   */
  | {
      type: "drag";
      first: boolean;
      startAt: ViewPoint;
      stepPx: [number, number];
      totalPx: [number, number];
      totalRel: [number, number];
    }
  /**
   * The one finger on the view lifted after a drag: totalPx is how far it moved since it went
   * down, in screen pixels.
   */
  | { type: "dragEnd"; totalPx: [number, number] }
  /**
   * Two fingers on the view moved (first is true the first time): how many times further apart
   * they are, and how far the line between them has turned clockwise on the screen, since the
   * last time (step) and since the second went down (total).
   */
  | {
      type: "twoFingers";
      first: boolean;
      stepSpreadRatio: number;
      totalSpreadRatio: number;
      stepTwistRad: number;
      totalTwistRad: number;
    };

/** A finger held in place this long is a long-press; the App sends a wait this long after a finger goes down. */
export const LONG_PRESS_MS = 500;
/** A finger that moves less than this from where it went down, in pixels, stays in place. */
const TAP_SLOP_PX = 10;
/** A tap lifted within this time of the last tap lifted is a double tap. */
const DOUBLE_TAP_MS = 300;
/** A double tap's second tap goes down within this many pixels of the first. */
const DOUBLE_TAP_SLOP_PX = 40;

export interface TouchRecognizer {
  /** Take one touch input and return the touch gestures it completes or continues. */
  update(input: TouchInput): TouchGesture[];
}

interface Finger {
  startMs: number;
  startPx: [number, number];
  startAt: ViewPoint;
  px: [number, number];
  /** It has moved off the place it went down, so it is no tap, nor a long-press if not one already. */
  moved: boolean;
  /** Its long-press has been made. */
  pressed: boolean;
  /** It has been on the view with another finger, so it makes no one-finger gesture. */
  shared: boolean;
}

/** Two fingers making the two-finger gesture: their ids, and their span and angle at the start and last time. */
interface Pair {
  ids: [number, number];
  started: boolean;
  startSpanPx: number;
  startAngleRad: number;
  spanPx: number;
  angleRad: number;
}

/** The long-press of finger, if it has been held in place for LONG_PRESS_MS by timeMs and has made none. */
function longPress(finger: Finger, timeMs: number): TouchGesture[] {
  if (finger.moved || finger.pressed || finger.shared || timeMs - finger.startMs < LONG_PRESS_MS) {
    return [];
  }
  finger.pressed = true;
  return [{ type: "longPress", at: finger.startAt }];
}

/** The span between fingers a and b in pixels, and the angle of the line from a to b, clockwise on the screen. */
function spanAndAngle(a: Finger, b: Finger): [number, number] {
  const [dx, dy] = [b.px[0] - a.px[0], b.px[1] - a.px[1]];
  // Screen y runs down, so the angle grows clockwise.
  return [Math.max(Math.hypot(dx, dy), 1), Math.atan2(dy, dx)];
}

export function createTouchRecognizer(): TouchRecognizer {
  const fingers = new Map<number, Finger>();
  let pair: Pair | null = null;
  /** The last tap, while a second one could make it a double tap. */
  let lastTap: { upMs: number; px: [number, number] } | null = null;

  /** The two-finger gesture as the pair's fingers are now; none if they have not moved. */
  function pairGestures(): TouchGesture[] {
    const [a, b] = pair === null ? [] : pair.ids.map((id) => fingers.get(id));
    if (pair === null || a === undefined || b === undefined) {
      return [];
    }
    const [spanPx, angleRad] = spanAndAngle(a, b);
    if (spanPx === pair.spanPx && angleRad === pair.angleRad) {
      return [];
    }
    const gesture: TouchGesture = {
      type: "twoFingers",
      first: !pair.started,
      stepSpreadRatio: spanPx / pair.spanPx,
      totalSpreadRatio: spanPx / pair.startSpanPx,
      stepTwistRad: wrapped(angleRad - pair.angleRad),
      totalTwistRad: wrapped(angleRad - pair.startAngleRad),
    };
    Object.assign(pair, { started: true, spanPx, angleRad });
    return [gesture];
  }

  /** The tap of finger, lifted at timeMs, or the double tap it completes. */
  function tapGestures(finger: Finger, timeMs: number): TouchGesture[] {
    const double =
      lastTap !== null &&
      timeMs - lastTap.upMs <= DOUBLE_TAP_MS &&
      Math.hypot(finger.startPx[0] - lastTap.px[0], finger.startPx[1] - lastTap.px[1]) <= DOUBLE_TAP_SLOP_PX;
    lastTap = double ? null : { upMs: timeMs, px: finger.startPx };
    return [{ type: double ? "doubleTap" : "tap", at: finger.startAt }];
  }

  return {
    update(input) {
      switch (input.kind) {
        case "down": {
          const finger: Finger = {
            startMs: input.timeMs,
            startPx: [input.xPx, input.yPx],
            startAt: input.at,
            px: [input.xPx, input.yPx],
            moved: false,
            pressed: false,
            shared: fingers.size > 0,
          };
          fingers.forEach((other) => (other.shared = true));
          fingers.set(input.id, finger);
          const [a, b] = [...fingers.entries()];
          if (fingers.size === 2 && a !== undefined && b !== undefined) {
            const [spanPx, angleRad] = spanAndAngle(a[1], b[1]);
            pair = { ids: [a[0], b[0]], started: false, startSpanPx: spanPx, startAngleRad: angleRad, spanPx, angleRad };
          } else {
            pair = null;
          }
          return [];
        }
        case "move": {
          const finger = fingers.get(input.id);
          if (finger === undefined) {
            return [];
          }
          const stepPx: [number, number] = [input.xPx - finger.px[0], input.yPx - finger.px[1]];
          finger.px = [input.xPx, input.yPx];
          if (finger.shared) {
            return pairGestures();
          }
          const totalPx: [number, number] = [input.xPx - finger.startPx[0], input.yPx - finger.startPx[1]];
          const first = !finger.moved && Math.hypot(...totalPx) >= TAP_SLOP_PX;
          finger.moved ||= first;
          if (!finger.moved) {
            return [];
          }
          return [
            {
              type: "drag",
              first,
              startAt: finger.startAt,
              stepPx: first ? totalPx : stepPx,
              totalPx,
              totalRel: [input.at.xRel - finger.startAt.xRel, input.at.yRel - finger.startAt.yRel],
            },
          ];
        }
        case "wait":
          return [...fingers.values()].flatMap((finger) => longPress(finger, input.timeMs));
        case "up":
        case "cancel": {
          const finger = fingers.get(input.id);
          fingers.delete(input.id);
          if (pair?.ids.includes(input.id) === true) {
            pair = null;
          }
          if (finger === undefined || finger.shared || input.kind === "cancel") {
            return [];
          }
          if (finger.moved) {
            return [{ type: "dragEnd", totalPx: [finger.px[0] - finger.startPx[0], finger.px[1] - finger.startPx[1]] }];
          }
          if (finger.pressed) {
            return [];
          }
          const pressed = longPress(finger, input.timeMs);
          return pressed.length > 0 ? pressed : tapGestures(finger, input.timeMs);
        }
      }
    },
  };
}
