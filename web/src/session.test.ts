// Session seam: mouse input goes in; the Commands emitted and the camera state come out.
import { describe, expect, it } from "vitest";
import { createSession, type Session } from "./session";

const ISOMETRIC_POLAR_RAD = Math.acos(1 / Math.sqrt(3)); // camera on the (1, 1, 1) diagonal

/** Let the damped camera settle: two seconds of 60 fps frames. */
function settle(session: Session): void {
  for (let frame = 0; frame < 120; frame += 1) {
    session.tick(1 / 60);
  }
}

describe("a new Session", () => {
  it("starts with an isometric camera", () => {
    const session = createSession();

    expect(session.view.camera.azimuthRad).toBeCloseTo(Math.PI / 4, 12);
    expect(session.view.camera.polarRad).toBeCloseTo(ISOMETRIC_POLAR_RAD, 12);
    expect(session.view.camera.distanceRel).toBe(3);
  });

  it("starts in Navigate Mode", () => {
    expect(createSession().view.mode).toBe("navigate");
  });
});

describe("mouse drag", () => {
  it("emits an orbit Command per move and orbits the camera by 180° per 400 px", () => {
    const session = createSession();

    const commands = [
      session.handleMouse({ kind: "pointerDown", xPx: 10, yPx: 10 }),
      session.handleMouse({ kind: "pointerMove", xPx: 60, yPx: 35, at: { xRel: 0.5, yRel: 0.5 } }),
      session.handleMouse({ kind: "pointerMove", xPx: 110, yPx: 60, at: { xRel: 0.5, yRel: 0.5 } }),
      session.handleMouse({ kind: "pointerUp" }),
    ].flat();
    settle(session);

    const orbit = {
      type: "orbit",
      deltaAzimuthRad: expect.closeTo(-Math.PI / 8, 12),
      deltaPolarRad: expect.closeTo(-Math.PI / 16, 12),
    };
    expect(commands).toEqual([orbit, orbit]);
    expect(session.view.camera.azimuthRad).toBeCloseTo(0, 6);
    expect(session.view.camera.polarRad).toBeCloseTo(ISOMETRIC_POLAR_RAD - Math.PI / 8, 6);
  });

  it("does nothing when the button is not held", () => {
    const session = createSession();

    const commands = session.handleMouse({ kind: "pointerMove", xPx: 300, yPx: 300, at: { xRel: 0.5, yRel: 0.5 } });
    settle(session);

    expect(commands).toEqual([]);
    expect(session.view.camera.azimuthRad).toBeCloseTo(Math.PI / 4, 12);
  });

  it("damps the camera: it eases towards the new angle instead of jumping", () => {
    const session = createSession();
    session.handleMouse({ kind: "pointerDown", xPx: 0, yPx: 0 });
    session.handleMouse({ kind: "pointerMove", xPx: 400, yPx: 0, at: { xRel: 0.5, yRel: 0.5 } });

    session.tick(1 / 60);
    const afterOneFrame = session.view.camera.azimuthRad;
    settle(session);

    // The goal is π/4 − π; one frame later the camera has moved part of the way only.
    expect(afterOneFrame).toBeLessThan(Math.PI / 4);
    expect(afterOneFrame).toBeGreaterThan(Math.PI / 4 - Math.PI / 2);
    expect(session.view.camera.azimuthRad).toBeCloseTo(Math.PI / 4 - Math.PI, 6);
  });

  it("stops the camera short of the poles", () => {
    const session = createSession();
    session.handleMouse({ kind: "pointerDown", xPx: 0, yPx: 0 });
    session.handleMouse({ kind: "pointerMove", xPx: 0, yPx: -2000, at: { xRel: 0.5, yRel: 0.5 } });
    settle(session);

    expect(session.view.camera.polarRad).toBeGreaterThan(0);
    expect(session.view.camera.polarRad).toBeLessThan(Math.PI);
    expect(session.view.camera.polarRad).toBeCloseTo(Math.PI - 0.01, 6);
  });
});

describe("mouse wheel", () => {
  it("emits a zoom Command; each 100 px scrolled down moves the camera 1.25× further", () => {
    const session = createSession();

    const commands = session.handleMouse({ kind: "wheel", deltaYPx: 100 });
    settle(session);

    expect(commands).toEqual([{ type: "zoom", factor: expect.closeTo(1.25, 12) }]);
    expect(session.view.camera.distanceRel).toBeCloseTo(3.75, 6);
  });

  it("zooms in when scrolled up", () => {
    const session = createSession();

    session.handleMouse({ kind: "wheel", deltaYPx: -200 });
    settle(session);

    expect(session.view.camera.distanceRel).toBeCloseTo(3 / 1.5625, 6);
  });

  it("keeps the camera between 1.2 and 20 Microstructure radii away", () => {
    const session = createSession();

    session.handleMouse({ kind: "wheel", deltaYPx: 10_000 });
    settle(session);
    const farthest = session.view.camera.distanceRel;
    session.handleMouse({ kind: "wheel", deltaYPx: -100_000 });
    settle(session);

    expect(farthest).toBeCloseTo(20, 6);
    expect(session.view.camera.distanceRel).toBeCloseTo(1.2, 6);
  });
});

describe("changing Microstructure", () => {
  it("emits next and previous Microstructure Commands for the right and left arrow keys", () => {
    const session = createSession();

    expect(session.handleKey({ key: "ArrowRight" })).toEqual([
      { type: "nextMicrostructure" },
    ]);
    expect(session.handleKey({ key: "ArrowLeft" })).toEqual([
      { type: "previousMicrostructure" },
    ]);
    expect(session.handleKey({ key: "a" })).toEqual([]);
  });

  it("clears Selected Grain, Explode, Pull-out and Slice plane but keeps the camera angle", () => {
    const session = createSession();
    session.handleMouse({ kind: "pointerDown", xPx: 0, yPx: 0 });
    session.handleMouse({ kind: "pointerMove", xPx: 100, yPx: 50, at: { xRel: 0.5, yRel: 0.5 } });
    session.handleMouse({ kind: "pointerUp" });
    session.run({ type: "highlightGrain", grainId: 7 });
    session.run({ type: "selectGrain", grainId: 7 });
    session.run({ type: "explode", amount: 0.6 });
    session.run({ type: "pullOut", offsetUm: [3, 0, -2] });
    session.run({ type: "setSlicePlane", plane: { normal: [0, 0, 1], offsetRel: 0.25 } });
    session.handleKey({ key: "c" });
    settle(session);
    const cameraBefore = { ...session.view.camera };
    expect(session.view.selectedGrainId).toBe(7);

    session.handleKey({ key: "ArrowRight" });
    settle(session);

    expect(session.view.highlightedGrainId).toBeNull();
    expect(session.view.selectedGrainId).toBeNull();
    expect(session.view.explodeAmount).toBe(0);
    expect(session.view.pullOutOffsetUm).toEqual([0, 0, 0]);
    expect(session.view.slicePlane).toBeNull();
    expect(session.view.camera.azimuthRad).toBeCloseTo(cameraBefore.azimuthRad, 6);
    expect(session.view.camera.polarRad).toBeCloseTo(cameraBefore.polarRad, 6);
    expect(session.view.camera.distanceRel).toBeCloseTo(cameraBefore.distanceRel, 6);
    expect(cameraBefore.azimuthRad).not.toBeCloseTo(Math.PI / 4, 2); // the drag moved it
    expect(session.view.colourMode).toBe("phase"); // a preference, not part of the Microstructure
  });

  it("starts clean: nothing selected, assembled, no Pull-out and no Slice plane", () => {
    const view = createSession().view;

    expect(view.highlightedGrainId).toBeNull();
    expect(view.selectedGrainId).toBeNull();
    expect(view.explodeAmount).toBe(0);
    expect(view.pullOutOffsetUm).toEqual([0, 0, 0]);
    expect(view.slicePlane).toBeNull();
  });
});

describe("the colour-mode key", () => {
  it("starts on IPF Z and cycles IPF X, Y, Z, phase and random, one Command per press", () => {
    const session = createSession();
    const modes = [session.view.colourMode];
    const commands = [];

    for (let press = 0; press < 5; press += 1) {
      commands.push(...session.handleKey({ key: "c" }));
      modes.push(session.view.colourMode);
    }

    expect(modes).toEqual(["ipfZ", "phase", "random", "ipfX", "ipfY", "ipfZ"]);
    expect(commands).toEqual(Array(5).fill({ type: "nextColourMode" }));
  });

  it("ignores other keys", () => {
    const session = createSession();

    expect(session.handleKey({ key: "x" })).toEqual([]);
    expect(session.view.colourMode).toBe("ipfZ");
  });
});

describe("resetting the camera", () => {
  it("brings it back to isometric the short way round, after several turns", () => {
    const session = createSession();
    // Drag 2¼ turns to the right (the camera goes left) and zoom out.
    session.handleMouse({ kind: "pointerDown", xPx: 0, yPx: 0 });
    session.handleMouse({ kind: "pointerMove", xPx: 1800, yPx: 100, at: { xRel: 0.5, yRel: 0.5 } });
    session.handleMouse({ kind: "pointerUp" });
    session.handleMouse({ kind: "wheel", deltaYPx: 300 });
    settle(session);
    const turned = session.view.camera.azimuthRad;

    session.run({ type: "resetCamera" });
    settle(session);

    // Isometric is π/4 plus whole turns; the nearest such angle is 2 turns back from π/4.
    expect(turned).toBeCloseTo(Math.PI / 4 - 4.5 * Math.PI, 6);
    expect(session.view.camera.azimuthRad).toBeCloseTo(Math.PI / 4 - 4 * Math.PI, 6);
    expect(session.view.camera.polarRad).toBeCloseTo(ISOMETRIC_POLAR_RAD, 6);
    expect(session.view.camera.distanceRel).toBeCloseTo(3, 6);
  });
});

describe("the snapshot key", () => {
  it("emits the same snapshot Command as a thumbs-up, and changes nothing in the view", () => {
    const session = createSession();
    const before = structuredClone(session.view);

    expect(session.handleKey({ key: "s" })).toEqual([{ type: "snapshot" }]);
    expect(session.view).toEqual(before);
  });
});

describe("keys for the Commands of every Gesture", () => {
  const press = (session: Session, key: string) => session.handleKey({ key });

  it("F freezes the view and F again unfreezes it, whatever the hands do meanwhile", () => {
    const session = createSession();

    expect(press(session, "f")).toEqual([{ type: "freeze" }]);
    // A hand frame with no fist in it does not let go of a freeze the key made.
    session.handleHands({ timeMs: 0, imageAspect: 16 / 9, hands: [] });
    session.handleHands({ timeMs: 40, imageAspect: 16 / 9, hands: [] });
    expect(session.view.frozen).toBe(true);
    expect(press(session, "f")).toEqual([{ type: "unfreeze" }]);
    expect(session.view.frozen).toBe(false);
  });

  it("I resets the camera to isometric, as a double fist does", () => {
    const session = createSession();
    session.handleMouse({ kind: "wheel", deltaYPx: 300 });

    expect(press(session, "i")).toEqual([{ type: "resetCamera" }]);
    settle(session);
    expect(session.view.camera.distanceRel).toBeCloseTo(3, 3);
  });

  it("E Explodes the Grains, and E again puts them back", () => {
    const session = createSession();

    expect(press(session, "e")).toEqual([{ type: "explode", amount: 1 }]);
    expect(press(session, "e")).toEqual([{ type: "explode", amount: 0 }]);
  });

  it("P pulls the Selected Grain out by one bounding radius, up, and P again puts it back", () => {
    const session = createSession({ grainAt: () => null, radiusUm: () => 40 });
    expect(press(session, "p")).toEqual([]); // nothing selected

    session.run({ type: "selectGrain", grainId: 7 });

    expect(press(session, "p")).toEqual([{ type: "pullOut", offsetUm: [0, 0, 40] }]);
    expect(press(session, "p")).toEqual([{ type: "pullOut", offsetUm: [0, 0, 0] }]);
  });

  it("↑ and ↓ move the Slice plane along its normal, from a horizontal one through the centre", () => {
    const session = createSession();

    expect(press(session, "ArrowUp")).toEqual([
      { type: "setSlicePlane", plane: { normal: [0, 0, 1], offsetRel: 0.1 } },
    ]);
    press(session, "ArrowDown");
    press(session, "ArrowDown");
    expect(session.view.slicePlane).toEqual({ normal: [0, 0, 1], offsetRel: -0.1 });
    for (let k = 0; k < 20; k += 1) {
      press(session, "ArrowDown");
    }
    expect(session.view.slicePlane?.offsetRel).toBeCloseTo(-1, 9);
  });

  it("T turns the Slice plane to the next sample axis, Z, X, Y and Z again, as a tilt does", () => {
    const session = createSession();

    const normals = [0, 1, 2, 3].map(() => {
      press(session, "t");
      return session.view.slicePlane?.normal;
    });

    expect(normals).toEqual([
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
      [1, 0, 0],
    ]);
  });
});
