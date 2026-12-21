// @vitest-environment node
// Session seam: touch. Fingers go down, move and lift on the view, Mode by Mode, and the
// Commands and the view come out; they are the Commands of the matching Gestures. Ray-casting
// into the scene is the GPU boundary, so the Session is given a fake that finds a Grain at the
// right of the view, a different one every twentieth of the view's height. The view is 800 ×
// 600 px.
import { describe, expect, it } from "vitest";
import { createSession, selectedGrainIds, type Command, type Session, type TouchInput, type ViewPoint } from "./session";

const VIEW_WIDTH_PX = 800;
const VIEW_HEIGHT_PX = 600;
/** The radius of the fake Microstructure's bounding sphere. */
const RADIUS_UM = 50;

function grainAt({ xRel, yRel }: ViewPoint): number | null {
  return xRel >= 0.7 ? Math.round(yRel * 20) : null;
}

/** A Session on the Visualize page in mode. */
function sessionIn(mode: "navigate" | "pick" | "slice"): Session {
  const session = createSession({ grainAt, radiusUm: () => RADIUS_UM });
  session.run({ type: "setMode", mode });
  return session;
}

/** A finger at (xPx, yPx) on the view. */
function at(xPx: number, yPx: number): Pick<Extract<TouchInput, { kind: "down" }>, "xPx" | "yPx" | "at"> {
  return { xPx, yPx, at: { xRel: xPx / VIEW_WIDTH_PX, yRel: yPx / VIEW_HEIGHT_PX } };
}

/** Feed inputs to session in turn and return all the Commands they triggered. */
function touch(session: Session, inputs: TouchInput[]): Command[] {
  return inputs.flatMap((input) => session.handleTouch(input));
}

/** A tap of finger id at (xPx, yPx), down at timeMs and up 80 ms later. */
function tap(id: number, timeMs: number, xPx: number, yPx: number): TouchInput[] {
  return [
    { kind: "down", id, timeMs, ...at(xPx, yPx) },
    { kind: "up", id, timeMs: timeMs + 80 },
  ];
}

/** Grain at the right of the view, 300 px down: the fake gives it ID 10. */
const GRAIN_X_PX = 700;
const GRAIN_Y_PX = 300;
const GRAIN = 10;
/** The Grain at the right of the view y px down. */
const grainAtY = (yPx: number): number => Math.round((yPx / VIEW_HEIGHT_PX) * 20);

/** A finger id held still at (xPx, yPx) from timeMs for holdMs, with the App's wait while it is held. */
function longPress(id: number, timeMs: number, xPx: number, yPx: number, holdMs = 600): TouchInput[] {
  return [
    { kind: "down", id, timeMs, ...at(xPx, yPx) },
    { kind: "wait", timeMs: timeMs + holdMs },
    { kind: "up", id, timeMs: timeMs + holdMs + 50 },
  ];
}

describe("touch in Pick Mode", () => {
  it("selects the Grain tapped, as a pinch does", () => {
    const session = sessionIn("pick");

    const commands = touch(session, tap(1, 0, GRAIN_X_PX, GRAIN_Y_PX));

    expect(commands).toEqual([
      { type: "highlightGrain", grainId: GRAIN },
      { type: "selectGrain", grainId: GRAIN },
    ]);
    expect(session.view.selectedGrainId).toBe(GRAIN);
  });

  it("leaves no cursor where a finger tapped or long-pressed, as a finger does not point", () => {
    const session = sessionIn("pick");

    touch(session, tap(1, 0, GRAIN_X_PX, GRAIN_Y_PX));
    expect(session.view.cursor).toBeNull();
    touch(session, longPress(1, 1000, GRAIN_X_PX, 120));
    expect(session.view.cursor).toBeNull();
    expect(selectedGrainIds(session.view)).toEqual([GRAIN, grainAtY(120)]);
  });
});

describe("multi-Pick by touch", () => {
  it("adds a Grain with a long-press, as a pinch beside a still palm does, while the finger is still held", () => {
    const session = sessionIn("pick");
    touch(session, tap(1, 0, GRAIN_X_PX, 120));

    const held = touch(session, longPress(1, 1000, GRAIN_X_PX, 240).slice(0, 2));

    expect(held).toEqual([
      { type: "highlightGrain", grainId: grainAtY(240) },
      { type: "addGrain", grainId: grainAtY(240) },
    ]);
    expect(touch(session, [{ kind: "up", id: 1, timeMs: 1700 }])).toEqual([]);
    expect(selectedGrainIds(session.view)).toEqual([grainAtY(120), grainAtY(240)]);
  });

  it("adds with a long hold lifted before the App's wait came, and not twice", () => {
    const session = sessionIn("pick");
    touch(session, tap(1, 0, GRAIN_X_PX, 120));

    touch(session, [
      { kind: "down", id: 1, timeMs: 1000, ...at(GRAIN_X_PX, 240) },
      { kind: "up", id: 1, timeMs: 1700 },
      { kind: "wait", timeMs: 1700 },
    ]);

    expect(selectedGrainIds(session.view)).toEqual([grainAtY(120), grainAtY(240)]);
  });

  it("replaces the Selected Grains with the Grain tapped", () => {
    const session = sessionIn("pick");
    touch(session, [...tap(1, 0, GRAIN_X_PX, 120), ...longPress(1, 1000, GRAIN_X_PX, 240)]);

    touch(session, tap(1, 3000, GRAIN_X_PX, 360));

    expect(selectedGrainIds(session.view)).toEqual([grainAtY(360)]);
  });

  it("still taps for a finger that trembles a few pixels", () => {
    const session = sessionIn("pick");

    touch(session, [
      { kind: "down", id: 1, timeMs: 0, ...at(GRAIN_X_PX, GRAIN_Y_PX) },
      { kind: "move", id: 1, timeMs: 40, ...at(GRAIN_X_PX + 3, GRAIN_Y_PX - 2) },
      { kind: "up", id: 1, timeMs: 80 },
    ]);

    expect(session.view.selectedGrainId).toBe(GRAIN);
  });

  it("leaves the selection as it is for a tap or long-press over the background", () => {
    const session = sessionIn("pick");
    touch(session, tap(1, 0, GRAIN_X_PX, GRAIN_Y_PX));

    touch(session, [...tap(1, 1000, 100, 300), ...longPress(1, 2000, 100, 300)]);

    expect(selectedGrainIds(session.view)).toEqual([GRAIN]);
  });
});

/** Finger id dragged from (xPx, yPx) by (dxPx, dyPx) in steps of 10 frames from timeMs, then lifted. */
function drag(id: number, timeMs: number, xPx: number, yPx: number, dxPx: number, dyPx: number): TouchInput[] {
  const steps = Array.from({ length: 10 }, (_, i): TouchInput => ({
    kind: "move",
    id,
    timeMs: timeMs + 16 * (i + 1),
    ...at(xPx + (dxPx * (i + 1)) / 10, yPx + (dyPx * (i + 1)) / 10),
  }));
  return [{ kind: "down", id, timeMs, ...at(xPx, yPx) }, ...steps, { kind: "up", id, timeMs: timeMs + 200 }];
}

describe("a one-finger drag", () => {
  it("orbits in Navigate as a mouse drag does", () => {
    const byTouch = sessionIn("navigate");
    const byMouse = sessionIn("navigate");

    const commands = touch(byTouch, drag(1, 0, 400, 300, 120, -60));
    byMouse.handleMouse({ kind: "pointerDown", xPx: 400, yPx: 300 });
    byMouse.handleMouse({ kind: "pointerMove", xPx: 520, yPx: 240, at: { xRel: 0.65, yRel: 0.4 } });
    byTouch.tick(5);
    byMouse.tick(5);

    expect(new Set(commands.map(({ type }) => type))).toEqual(new Set(["orbit"]));
    // Dragging right turns the Microstructure right: the camera goes left.
    expect(byTouch.view.camera.azimuthRad).toBeLessThan(Math.PI / 4);
    expect(byTouch.view.camera.azimuthRad).toBeCloseTo(byMouse.view.camera.azimuthRad, 6);
    expect(byTouch.view.camera.polarRad).toBeCloseTo(byMouse.view.camera.polarRad, 6);
  });

  it("from the Selected Grain in Pick pulls it out as a Shift-drag does, and leaves it where lifted", () => {
    const byTouch = sessionIn("pick");
    touch(byTouch, tap(1, 0, GRAIN_X_PX, GRAIN_Y_PX));
    const byMouse = sessionIn("pick");
    byMouse.handleMouse({ kind: "pointerMove", xPx: GRAIN_X_PX, yPx: GRAIN_Y_PX, at: at(GRAIN_X_PX, GRAIN_Y_PX).at });
    byMouse.handleMouse({ kind: "pointerDown", xPx: GRAIN_X_PX, yPx: GRAIN_Y_PX, shift: true });
    byMouse.handleMouse({ kind: "pointerMove", xPx: GRAIN_X_PX - 40, yPx: GRAIN_Y_PX - 150, at: { xRel: 0.8, yRel: 0.25 } });
    byMouse.handleMouse({ kind: "pointerUp" });

    const commands = touch(byTouch, drag(1, 1000, GRAIN_X_PX, GRAIN_Y_PX, -40, -150));

    expect(new Set(commands.map(({ type }) => type))).toEqual(new Set(["pullOut"]));
    expect(byTouch.view.camera).toEqual(byMouse.view.camera);
    expect(byTouch.view.selectedGrainId).toBe(GRAIN);
    expect(Math.hypot(...byTouch.view.pullOutOffsetUm)).toBeGreaterThan(0.3 * RADIUS_UM);
    byTouch.view.pullOutOffsetUm.forEach((value, axis) => expect(value).toBeCloseTo(byMouse.view.pullOutOffsetUm[axis] ?? NaN, 6));
  });

  it("from an earlier Selected Grain makes it the last and pulls it out, keeping the others", () => {
    const session = sessionIn("pick");
    touch(session, [...tap(1, 0, GRAIN_X_PX, 120), ...longPress(1, 1000, GRAIN_X_PX, 240)]);

    touch(session, drag(1, 3000, GRAIN_X_PX, 120, 0, -100));

    expect(selectedGrainIds(session.view)).toEqual([grainAtY(240), grainAtY(120)]);
    expect(Math.hypot(...session.view.pullOutOffsetUm)).toBeGreaterThan(0);
    expect(session.view.earlierSelectedGrains[0]?.pullOutOffsetUm).toEqual([0, 0, 0]);
  });

  it("in Pick from a Grain not selected, or the background, changes nothing", () => {
    const session = sessionIn("pick");
    touch(session, tap(1, 0, GRAIN_X_PX, 120));

    const commands = touch(session, [...drag(1, 1000, GRAIN_X_PX, 360, 0, -100), ...drag(1, 2000, 100, 300, 200, 0)]);

    expect(commands).toEqual([]);
    expect(selectedGrainIds(session.view)).toEqual([grainAtY(120)]);
    expect(session.view.pullOutOffsetUm).toEqual([0, 0, 0]);
  });
});

describe("a one-finger drag in Slice Mode", () => {
  it("moves the Slice plane up along its normal as the finger goes up, two radii per view height", () => {
    const session = sessionIn("slice");

    const commands = touch(session, drag(1, 0, 400, 400, 0, -0.2 * VIEW_HEIGHT_PX));

    expect(new Set(commands.map(({ type }) => type))).toEqual(new Set(["setSlicePlane"]));
    expect(session.view.slicePlane?.normal).toEqual([0, 0, 1]);
    expect(session.view.slicePlane?.offsetRel).toBeCloseTo(0.4, 6);
  });

  it("moves it from where it was, down as the finger goes down, and no further than the bounding sphere", () => {
    const session = sessionIn("slice");
    session.run({ type: "setSlicePlane", plane: { normal: [1, 0, 0], offsetRel: 0.5 } });

    touch(session, drag(1, 0, 400, 100, 0, 0.1 * VIEW_HEIGHT_PX));
    expect(session.view.slicePlane?.offsetRel).toBeCloseTo(0.3, 6);
    expect(session.view.slicePlane?.normal).toEqual([1, 0, 0]);
    touch(session, drag(1, 1000, 400, 100, 0, 0.9 * VIEW_HEIGHT_PX));
    expect(session.view.slicePlane?.offsetRel).toBe(-1);
  });

  it("ignores a sideways drag", () => {
    const session = sessionIn("slice");

    expect(touch(session, drag(1, 0, 200, 300, 300, 0))).toEqual([]);
    expect(session.view.slicePlane).toBeNull();
  });
});

/**
 * Fingers 1 and 2 go down on either side of (400, 300), span px apart at angleDeg clockwise from
 * the x axis, then move in 10 frames to spanTo px apart at angleToDeg, and lift.
 */
function twoFingers(
  timeMs: number,
  [span, angleDeg]: [number, number],
  [spanTo, angleToDeg]: [number, number],
): TouchInput[] {
  const fingersAt = (spanPx: number, deg: number, t: number, kind: "down" | "move"): TouchInput[] => {
    const [dx, dy] = [(Math.cos((deg * Math.PI) / 180) * spanPx) / 2, (Math.sin((deg * Math.PI) / 180) * spanPx) / 2];
    return [
      { kind, id: 1, timeMs: t, ...at(400 - dx, 300 - dy) },
      { kind, id: 2, timeMs: t, ...at(400 + dx, 300 + dy) },
    ];
  };
  const moves = Array.from({ length: 10 }, (_, i) => {
    const f = (i + 1) / 10;
    return fingersAt(span + (spanTo - span) * f, angleDeg + (angleToDeg - angleDeg) * f, timeMs + 16 * (i + 1), "move");
  }).flat();
  return [
    ...fingersAt(span, angleDeg, timeMs, "down"),
    ...moves,
    { kind: "up", id: 1, timeMs: timeMs + 200 },
    { kind: "up", id: 2, timeMs: timeMs + 210 },
  ];
}

describe("two fingers", () => {
  it("zoom in Navigate as they spread apart, as two open hands do: twice the span, half the distance", () => {
    const session = sessionIn("navigate");

    const commands = touch(session, twoFingers(0, [200, 0], [400, 0]));
    session.tick(5);

    expect(new Set(commands.map(({ type }) => type))).toEqual(new Set(["zoom"]));
    expect(session.view.camera.distanceRel).toBeCloseTo(1.5, 6);
  });

  it("spin the camera in Navigate as they twist: a quarter turn clockwise turns the Microstructure a quarter turn right", () => {
    const session = sessionIn("navigate");

    const commands = touch(session, twoFingers(0, [300, 0], [300, 90]));
    session.tick(5);

    // The fingers move one at a time, so the span wavers on the way and zooms back and forth.
    expect(commands.some(({ type }) => type === "orbit")).toBe(true);
    expect(session.view.camera.azimuthRad).toBeCloseTo(Math.PI / 4 - Math.PI / 2, 6);
    expect(session.view.camera.distanceRel).toBeCloseTo(3, 6);
  });

  it("Explode the Grains in Pick as they spread apart, and reassemble them as they come back", () => {
    const session = sessionIn("pick");

    const spread = touch(session, twoFingers(0, [200, 0], [400, 0]));
    expect(new Set(spread.map(({ type }) => type))).toEqual(new Set(["explode"]));
    expect(session.view.explodeAmount).toBeCloseTo(1.5, 6);
    touch(session, twoFingers(1000, [400, 0], [200, 0]));
    expect(session.view.explodeAmount).toBeCloseTo(0, 6);
  });

  it("select nothing in Pick, though one went down on a Grain", () => {
    const session = sessionIn("pick");

    const commands = touch(session, [
      { kind: "down", id: 1, timeMs: 0, ...at(GRAIN_X_PX, GRAIN_Y_PX) },
      { kind: "down", id: 2, timeMs: 30, ...at(100, 300) },
      { kind: "up", id: 2, timeMs: 90 },
      { kind: "wait", timeMs: 600 },
      { kind: "up", id: 1, timeMs: 700 },
    ]);

    expect(commands).toEqual([]);
  });

  it.each([
    { twistDeg: 45, normal: [1, 0, 0] },
    { twistDeg: 90, normal: [0, 1, 0] },
    { twistDeg: 135, normal: [0, 0, 1] },
    { twistDeg: 43, normal: [1, 0, 0] },
  ])("tilt the Slice plane round Z → X → Y as they twist clockwise, snapping to the axes: $twistDeg° to $normal", ({ twistDeg, normal }) => {
    const session = sessionIn("slice");
    session.run({ type: "setSlicePlane", plane: { normal: [0, 0, 1], offsetRel: 0.25 } });

    touch(session, twoFingers(0, [300, 10], [300, 10 + twistDeg]));

    expect(session.view.slicePlane).toEqual({ normal, offsetRel: 0.25 });
  });

  it("tilt the Slice plane part way between two axes, and back again anticlockwise", () => {
    const session = sessionIn("slice");

    touch(session, twoFingers(0, [300, 0], [300, 22.5]));
    const [x, y, z] = session.view.slicePlane?.normal ?? [NaN, NaN, NaN];
    expect([x, y, z].map((value) => Number(value.toFixed(6)))).toEqual([0.707107, 0, 0.707107]);
    touch(session, twoFingers(1000, [300, 0], [300, -22.5]));
    expect(session.view.slicePlane?.normal).toEqual([0, 0, 1]);
  });

  it("leave the finger still down after the other lifts doing nothing", () => {
    const session = sessionIn("navigate");
    const camera = { ...session.view.camera };

    const commands = touch(session, [
      { kind: "down", id: 1, timeMs: 0, ...at(400, 300) },
      { kind: "down", id: 2, timeMs: 10, ...at(500, 300) },
      { kind: "up", id: 2, timeMs: 50 },
      { kind: "move", id: 1, timeMs: 66, ...at(500, 300) },
      { kind: "move", id: 1, timeMs: 82, ...at(600, 300) },
      { kind: "up", id: 1, timeMs: 100 },
    ]);
    session.tick(5);

    expect(commands).toEqual([]);
    expect(session.view.camera).toEqual(camera);
  });
});

describe("a double tap", () => {
  it("resets the camera in Navigate, as a double fist does", () => {
    const session = sessionIn("navigate");
    touch(session, drag(1, 0, 400, 300, 200, 100));

    const commands = touch(session, [...tap(1, 1000, 400, 300), ...tap(1, 1250, 410, 305)]);
    session.tick(5);

    expect(commands).toEqual([{ type: "resetCamera" }]);
    expect(session.view.camera.azimuthRad).toBeCloseTo(Math.PI / 4, 6);
  });

  it("is two taps when they are too far apart in time or on the view", () => {
    const session = sessionIn("navigate");

    expect(touch(session, [...tap(1, 0, 400, 300), ...tap(1, 600, 400, 300)])).toEqual([]);
    expect(touch(session, [...tap(1, 2000, 400, 300), ...tap(1, 2200, 600, 300)])).toEqual([]);
  });

  it("selects in Pick as two taps do", () => {
    const session = sessionIn("pick");

    touch(session, [...tap(1, 0, 100, 300), ...tap(1, 200, 100, 300)]);
    touch(session, [...tap(1, 1000, GRAIN_X_PX, GRAIN_Y_PX), ...tap(1, 1200, GRAIN_X_PX, GRAIN_Y_PX)]);

    expect(selectedGrainIds(session.view)).toEqual([GRAIN]);
    expect(session.view.camera.azimuthRad).toBeCloseTo(Math.PI / 4, 6);
  });
});

describe("touch on the Import page", () => {
  const importSession = (): Session => createSession({ grainAt, radiusUm: () => RADIUS_UM, page: "import" });

  it("moves the carousel with a swipe: to the left for the next Microstructure, to the right for the previous", () => {
    const session = importSession();

    expect(touch(session, drag(1, 0, 600, 300, -200, 30))).toEqual([{ type: "nextMicrostructure" }]);
    expect(touch(session, drag(1, 1000, 200, 300, 200, -30))).toEqual([{ type: "previousMicrostructure" }]);
  });

  it("does not move it for a short or mostly vertical drag", () => {
    const session = importSession();

    expect(touch(session, drag(1, 0, 400, 300, -30, 0))).toEqual([]);
    expect(touch(session, drag(1, 1000, 400, 300, -100, 120))).toEqual([]);
  });

  it("leaves taps, long-presses and two fingers to the page, changing no view", () => {
    const session = importSession();

    const commands = touch(session, [
      ...tap(1, 0, GRAIN_X_PX, GRAIN_Y_PX),
      ...tap(1, 100, GRAIN_X_PX, GRAIN_Y_PX),
      ...longPress(1, 1000, GRAIN_X_PX, GRAIN_Y_PX),
      ...twoFingers(3000, [200, 0], [400, 90]),
    ]);

    expect(commands).toEqual([]);
    expect(session.view).toMatchObject({ page: "import", selectedGrainId: null, explodeAmount: 0 });
  });
});

describe("a one-finger drag on the Visualize page", () => {
  it("never moves the carousel, however fast it sweeps sideways", () => {
    const session = sessionIn("navigate");

    const commands = touch(session, drag(1, 0, 600, 300, -300, 0));

    expect(commands.some(({ type }) => type === "nextMicrostructure" || type === "previousMicrostructure")).toBe(false);
  });
});

describe("a finger held still before it drags", () => {
  /** Finger 1 held at (xPx, yPx) past the long-press, then dragged by (dxPx, dyPx). */
  const holdThenDrag = (xPx: number, yPx: number, dxPx: number, dyPx: number): TouchInput[] => [
    { kind: "down", id: 1, timeMs: 0, ...at(xPx, yPx) },
    { kind: "wait", timeMs: 600 },
    ...drag(1, 600, xPx, yPx, dxPx, dyPx).slice(1),
  ];

  it("still orbits in Navigate", () => {
    const session = sessionIn("navigate");

    const commands = touch(session, holdThenDrag(400, 300, 120, 0));

    expect(new Set(commands.map(({ type }) => type))).toEqual(new Set(["orbit"]));
  });

  it("adds the Grain in Pick and pulls it out, as a Shift-press and drag does", () => {
    const session = sessionIn("pick");
    touch(session, tap(1, -1000, GRAIN_X_PX, 120));

    const commands = touch(session, holdThenDrag(GRAIN_X_PX, GRAIN_Y_PX, 0, -150));

    expect(commands.map(({ type }) => type).slice(0, 3)).toEqual(["highlightGrain", "addGrain", "pullOut"]);
    expect(selectedGrainIds(session.view)).toEqual([grainAtY(120), GRAIN]);
    expect(Math.hypot(...session.view.pullOutOffsetUm)).toBeGreaterThan(0.3 * RADIUS_UM);
  });

  it("still swipes the carousel on the Import page", () => {
    const session = createSession({ grainAt, page: "import" });

    expect(touch(session, holdThenDrag(600, 300, -200, 0))).toEqual([{ type: "nextMicrostructure" }]);
  });
});
