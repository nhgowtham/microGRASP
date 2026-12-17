// Session seam: synthetic hand frames go in; the Presenter hands and ignored hands come out.
import { describe, expect, it } from "vitest";
import type { HandFrame, TrackedHand } from "./hands";
import { createSession } from "./session";

const LANDMARKS_PER_HAND = 21;
const WRIST = 0;
const MIDDLE_FINGER_BASE = 9;

/**
 * A hand whose wrist and middle-finger base are offset by (dx, dy) in normalised image
 * coordinates (fractions of the image width and height), around (x, y). The other landmarks
 * sit at the palm centre: the Presenter-hand filter only looks at palm size.
 */
function syntheticHand(x: number, y: number, dx: number, dy: number): TrackedHand {
  const landmarks = Array.from({ length: LANDMARKS_PER_HAND }, () => ({ x, y, z: 0 }));
  landmarks[WRIST] = { x: x - dx / 2, y: y + dy / 2, z: 0 };
  landmarks[MIDDLE_FINGER_BASE] = { x: x + dx / 2, y: y - dy / 2, z: 0 };
  return { landmarks };
}

/** An upright hand whose palm is palmSize image heights long, in a square image. */
function uprightHand(x: number, palmSize: number): TrackedHand {
  return syntheticHand(x, 0.5, 0, palmSize);
}

function frame(hands: TrackedHand[], imageAspect = 1): HandFrame {
  return { timeMs: 1000, imageAspect, hands };
}

describe("Presenter-hand filter", () => {
  it("starts with no hands", () => {
    const session = createSession();

    expect(session.view.hands).toEqual({ presenter: [], ignored: [] });
  });

  it("ignores a hand below the size threshold and flags it as too small", () => {
    const session = createSession();
    const near = uprightHand(0.3, 0.15);
    const distant = uprightHand(0.7, 0.03);

    session.handleHands(frame([near, distant]));

    expect(session.view.hands.presenter).toEqual([near]);
    expect(session.view.hands.ignored).toEqual([{ hand: distant, reason: "tooSmall" }]);
  });

  it("keeps the two largest hands and flags a third as one hand too many", () => {
    const session = createSession();
    const left = uprightHand(0.2, 0.2);
    const behind = uprightHand(0.5, 0.1);
    const right = uprightHand(0.8, 0.15);

    session.handleHands(frame([left, behind, right]));

    expect(session.view.hands.presenter).toEqual([left, right]);
    expect(session.view.hands.ignored).toEqual([{ hand: behind, reason: "extraHand" }]);
  });

  it("measures the palm in image heights, so a sideways palm in a wide image is not undersized", () => {
    const session = createSession();
    // 0.05 of a 16:9 image's width is 0.089 image heights; 0.05 of its height is 0.05.
    const sideways = syntheticHand(0.3, 0.5, 0.05, 0);
    const upright = syntheticHand(0.7, 0.5, 0, 0.05);

    session.handleHands(frame([sideways, upright], 16 / 9));

    expect(session.view.hands.presenter).toEqual([sideways]);
    expect(session.view.hands.ignored).toEqual([{ hand: upright, reason: "tooSmall" }]);
  });

  it("forgets hands that have left the picture", () => {
    const session = createSession();
    session.handleHands(frame([uprightHand(0.3, 0.15), uprightHand(0.7, 0.03)]));

    session.handleHands(frame([]));

    expect(session.view.hands).toEqual({ presenter: [], ignored: [] });
  });
});

describe("changing Microstructure", () => {
  it("keeps the tracked hands, so the hand overlay does not blink out", () => {
    const session = createSession();
    session.handleHands(frame([uprightHand(0.3, 0.2), uprightHand(0.7, 0.02)]));
    const hands = session.view.hands;

    session.handleKey({ key: "ArrowRight" });
    session.showNewMicrostructure();

    expect(session.view.hands).toEqual(hands);
    expect(session.view.hands.presenter).toHaveLength(1);
    expect(session.view.hands.ignored).toHaveLength(1);
  });
});
