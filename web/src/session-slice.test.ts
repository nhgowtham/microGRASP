// @vitest-environment node
/// <reference types="node" />
// Session seam: recorded hand frames in Slice Mode are replayed; the Slice plane comes out.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseRecording, replay, type ReplayStep } from "./rehearsal";
import { createSession, type Session, type SlicePlane } from "./session";

function sessionInSlice(): Session {
  const session = createSession();
  session.run({ type: "nextMode" });
  session.run({ type: "nextMode" });
  return session;
}

function replayFixture(name: string, session: Session = sessionInSlice()): ReplayStep[] {
  const path = fileURLToPath(new URL(`../../tests/fixtures/hands/${name}`, import.meta.url));
  return replay(parseRecording(readFileSync(path, "utf8")), session);
}

/** The Slice plane at the first step at or after timeMs. */
function planeAt(steps: ReplayStep[], timeMs: number): SlicePlane | null {
  const step = steps.find((s) => s.timeMs >= timeMs) ?? steps[steps.length - 1];
  if (step === undefined) {
    throw new Error("empty replay");
  }
  return step.view.slicePlane;
}

describe("raising and lowering an open palm in Slice", () => {
  // slice-raise-lower.json: an open palm from 100 ms, held still to 600 ms, raised by a fifth
  // of the image height from 600 to 1100 ms, held, lowered by three fifths of it from 1500 to
  // 2500 ms, held to 2900 ms.
  const steps = replayFixture("slice-raise-lower.json");

  it("does not make a Slice plane while the palm is held still", () => {
    expect(planeAt(steps, 590)).toBeNull();
  });

  it("moves a horizontal Slice plane up as the palm rises", () => {
    const plane = planeAt(steps, 1450);

    expect(plane?.normal).toEqual([0, 0, 1]);
    expect(plane?.offsetRel).toBeGreaterThan(0.4);
    expect(plane?.offsetRel).toBeLessThan(0.8);
  });

  it("moves it down as the palm is lowered, stopping at the edge of the Microstructure", () => {
    expect(planeAt(steps, 2000)?.offsetRel).toBeLessThan(0);
    expect(planeAt(steps, Infinity)).toEqual({ normal: [0, 0, 1], offsetRel: -1 });
  });

  it("moves only the Slice plane, not the camera", () => {
    const types = new Set(steps.flatMap(({ commands }) => commands.map(({ type }) => type)));
    expect(types).toEqual(new Set(["setSlicePlane"]));
  });
});

describe("tilting an open palm in Slice", () => {
  // slice-tilt.json: an open palm from 100 ms, held still to 600 ms, then tilted clockwise as
  // the presenter sees it by 40° from 600 to 1100 ms, held, by 25° more from 1500 to 1900 ms,
  // held, and by 25° more from 2300 to 2700 ms, held to 3100 ms.
  const steps = replayFixture("slice-tilt.json");
  const normals = steps.flatMap(({ view }) => (view.slicePlane === null ? [] : [view.slicePlane.normal]));

  it("rotates the horizontal Slice plane smoothly from Z towards X as the palm tilts", () => {
    expect(normals.some(([x, , z]) => x > 0.3 && x < 0.9 && z > 0.3 && z < 0.9)).toBe(true);
  });

  it("snaps the plane to X when the tilt comes close, keeping it through the centre", () => {
    expect(planeAt(steps, 1450)).toEqual({ normal: [1, 0, 0], offsetRel: 0 });
  });

  it("leaves the plane between X and Y half-way through the next quarter turn", () => {
    const [x = 0, y = 0, z = 0] = planeAt(steps, 2250)?.normal ?? [];

    expect(x).toBeGreaterThan(0.3);
    expect(y).toBeGreaterThan(0.3);
    expect(Math.abs(z)).toBeLessThan(1e-9);
    expect(Math.hypot(x, y, z)).toBeCloseTo(1, 9);
  });

  it("snaps to Y after a quarter turn more", () => {
    expect(planeAt(steps, Infinity)).toEqual({ normal: [0, 1, 0], offsetRel: 0 });
  });
});

describe("an open palm in Slice that is not meant to slice", () => {
  it("leaves the Slice plane still while the palm is held still with tremor and sway", () => {
    // navigate-tremor.json: an open palm held still from 100 to 2600 ms, with four times the
    // usual tremor on top of a slow sway.
    const session = sessionInSlice();
    session.run({ type: "setSlicePlane", plane: { normal: [1, 0, 0], offsetRel: 0.25 } });

    const steps = replayFixture("navigate-tremor.json", session);

    expect(steps.flatMap(({ commands }) => commands)).toEqual([]);
    expect(session.view.slicePlane).toEqual({ normal: [1, 0, 0], offsetRel: 0.25 });
  });

  it("neither orbits the camera nor swipes to another Microstructure", () => {
    // navigate-swipes.json: fast sideways sweeps of an open palm, which swipe in Navigate.
    const steps = replayFixture("navigate-swipes.json");

    const types = new Set(steps.flatMap(({ commands }) => commands.map(({ type }) => type)));
    expect(types).toEqual(new Set());
  });

  it("does nothing in Navigate: raising the palm there orbits the camera instead", () => {
    const steps = replayFixture("slice-raise-lower.json", createSession());

    expect(steps.every(({ view }) => view.slicePlane === null)).toBe(true);
    expect(steps.some(({ commands }) => commands.some(({ type }) => type === "orbit"))).toBe(true);
  });
});

describe("slicing an exploded Microstructure", () => {
  it("moves the Slice plane and keeps the Grains exploded", () => {
    const session = sessionInSlice();
    session.run({ type: "explode", amount: 0.6 });

    const steps = replayFixture("slice-raise-lower.json", session);

    expect(planeAt(steps, 1450)?.offsetRel).toBeGreaterThan(0.4);
    expect(steps.every(({ view }) => view.explodeAmount === 0.6)).toBe(true);
  });
});

describe("moving to another Microstructure while an open palm holds the Slice plane", () => {
  it("starts the new Microstructure with no Slice plane, and a fresh one once the palm moves", () => {
    // slice-raise-lower.json, with the right arrow key pressed at 1300 ms, while the raised
    // palm is held still, before it is lowered from 1500 ms.
    const path = fileURLToPath(new URL("../../tests/fixtures/hands/slice-raise-lower.json", import.meta.url));
    const recording = parseRecording(readFileSync(path, "utf8"));
    const session = sessionInSlice();
    const before = replay({ ...recording, frames: recording.frames.filter(({ timeMs }) => timeMs < 1300) }, session);
    session.handleKey({ key: "ArrowRight" });
    const after = replay({ ...recording, frames: recording.frames.filter(({ timeMs }) => timeMs >= 1300) }, session);

    expect(before.at(-1)?.view.slicePlane?.offsetRel).toBeGreaterThan(0.4);
    expect(after.filter(({ timeMs }) => timeMs < 1500).every(({ view }) => view.slicePlane === null)).toBe(true);
    // Lowered from the centre, not from where the old plane was raised to.
    expect(planeAt(after, 1800)?.offsetRel).toBeLessThan(-0.3);
  });
});
