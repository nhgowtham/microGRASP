// @vitest-environment node
/// <reference types="node" />
// Session seam: recorded hand frames are replayed in Pick Mode; the Explode amount and the
// Pull-out offset of the view state, and the Commands, come out. Ray-casting into the scene is
// the GPU boundary, so the Session is given a fake that finds Grain 7 at the right of the view.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseRecording, replay, type ReplayStep } from "./rehearsal";
import { createSession, type Command, type Session, type ViewPoint } from "./session";

const GRAIN_AT_RIGHT = 7;
/** The radius of the fake Microstructure's bounding sphere. */
const RADIUS_UM = 50;

function grainAt({ xRel }: ViewPoint): number | null {
  return xRel >= 0.7 ? GRAIN_AT_RIGHT : null;
}

function sessionInPick(): Session {
  const session = createSession({ grainAt, radiusUm: () => RADIUS_UM });
  session.run({ type: "nextMode" });
  return session;
}

function replayFixture(name: string, session: Session = sessionInPick()): ReplayStep[] {
  const path = fileURLToPath(new URL(`../../tests/fixtures/hands/${name}`, import.meta.url));
  return replay(parseRecording(readFileSync(path, "utf8")), session);
}

function typesOf(steps: ReplayStep[]): Set<Command["type"]> {
  return new Set(steps.flatMap(({ commands }) => commands.map(({ type }) => type)));
}

describe("two open hands in Pick Mode", () => {
  // pick-explode.json: two open hands from 100 ms, spread apart from 600 to 1100 ms, held, then
  // brought back together from 1500 to 2000 ms.
  const steps = replayFixture("pick-explode.json");
  const amountAt = (timeMs: number): number =>
    steps.find((step) => step.timeMs >= timeMs)?.view.explodeAmount ?? Number.NaN;

  it("Explode the Grains as they spread apart", () => {
    expect(amountAt(550)).toBe(0);
    expect(amountAt(1400)).toBeGreaterThan(0.3);
  });

  it("reassemble them as they come back together", () => {
    expect(steps.at(-1)?.view.explodeAmount).toBeLessThan(0.05);
  });

  it("Explode without zooming the camera", () => {
    expect(typesOf(steps).has("explode")).toBe(true);
    expect(typesOf(steps).has("zoom")).toBe(false);
  });

  it("zoom, and do not Explode, in Navigate Mode", () => {
    const navigating = replayFixture("pick-explode.json", createSession({ grainAt }));

    expect(typesOf(navigating).has("explode")).toBe(false);
    expect(typesOf(navigating).has("zoom")).toBe(true);
  });
});

/** The pullOut Commands from timeMs on. */
function pullOutsFrom(steps: ReplayStep[], timeMs: number): Command[] {
  return steps
    .filter((step) => step.timeMs >= timeMs)
    .flatMap(({ commands }) => commands.filter(({ type }) => type === "pullOut"));
}

/** The size of a vector. */
function length(v: readonly number[]): number {
  return Math.hypot(...v);
}

describe("a pinch-and-drag in Pick Mode", () => {
  // pick-pinch-and-drag.json: a point moved onto Grain 7, pinched there from 1300 ms, dragged up
  // by a fifth of the image height from 1700 to 2100 ms, held, and let go into an open palm at
  // 2400 ms.
  const steps = replayFixture("pick-pinch-and-drag.json");
  const offsetAt = (timeMs: number): [number, number, number] =>
    steps.find((step) => step.timeMs >= timeMs)?.view.pullOutOffsetUm ?? [Number.NaN, Number.NaN, Number.NaN];

  it("selects the Grain under the cursor and leaves it in place while the pinch is still", () => {
    expect(steps.find((step) => step.timeMs >= 1650)?.view.selectedGrainId).toBe(GRAIN_AT_RIGHT);
    expect(offsetAt(1650)).toEqual([0, 0, 0]);
  });

  it("pulls the Selected Grain out along the drag: up on the view, as the camera sees it", () => {
    const offset = offsetAt(2300);
    // The isometric camera's up direction in the sample frame: (-1, -1, 2) / √6.
    const up = [-1, -1, 2].map((value) => value / Math.sqrt(6));
    const along = offset.reduce((sum, value, axis) => sum + value * (up[axis] ?? 0), 0);

    expect(along / length(offset)).toBeGreaterThan(0.95);
    // A drag of a fifth of the view pulls it out by a good part of the Microstructure's radius.
    expect(length(offset)).toBeGreaterThan(0.3 * RADIUS_UM);
    expect(length(offset)).toBeLessThan(1.5 * RADIUS_UM);
  });

  it("sets the Pull-out through pullOut Commands, and keeps it once the hand opens", () => {
    expect(pullOutsFrom(steps, 0).length).toBeGreaterThan(0);
    // Only the hand's tremor moves it while the pinch is held still after the drag; letting go
    // moves it no more.
    const held = offsetAt(2300);
    const last = steps.at(-1)?.view.pullOutOffsetUm ?? [];
    expect(length(last.map((value, axis) => value - (held[axis] ?? 0)))).toBeLessThan(0.05 * RADIUS_UM);
    expect(pullOutsFrom(steps, 2500)).toEqual([]);
    expect(steps.at(-1)?.view.selectedGrainId).toBe(GRAIN_AT_RIGHT);
  });

  it("does nothing in Navigate Mode", () => {
    const navigating = replayFixture("pick-pinch-and-drag.json", createSession({ grainAt, radiusUm: () => RADIUS_UM }));

    expect(typesOf(navigating).has("pullOut")).toBe(false);
  });
});

describe("a pinch-and-drag let go straight into a V-sign", () => {
  it("switches the Mode, puts the dragged Grain back in its place and keeps it selected", () => {
    // pick-pinch-drag-then-v-sign.json: as pick-pinch-and-drag.json, but the pinch goes
    // straight into a V-sign at 2400 ms. Grain 7 is already selected and pulled out.
    const session = sessionInPick();
    session.run({ type: "selectGrain", grainId: GRAIN_AT_RIGHT });
    session.run({ type: "pullOut", offsetUm: [3, -2, 5] });

    const steps = replayFixture("pick-pinch-drag-then-v-sign.json", session);
    const last = steps.at(-1)?.view;

    const dragged = steps.find((step) => step.timeMs >= 2300)?.view.pullOutOffsetUm ?? [];
    const start = [3, -2, 5];
    expect(length(dragged.map((value, axis) => value - (start[axis] ?? NaN)))).toBeGreaterThan(0.3 * RADIUS_UM);
    expect(last?.mode).toBe("slice");
    expect(last?.selectedGrainId).toBe(GRAIN_AT_RIGHT);
    expect(last?.pullOutOffsetUm).toEqual([0, 0, 0]);
  });
});

describe("a pinch-and-drag let go as the other hand makes a V-sign", () => {
  it("keeps the dragged Pull-out until the V-sign switches the Mode, which puts the Grain back", () => {
    // pick-pinch-drag-other-hand-v-sign.json: as pick-pinch-and-drag.json, let go into an open
    // palm at 2400 ms, while the other hand comes into view and makes a V-sign from 2400 ms.
    const steps = replayFixture("pick-pinch-drag-other-hand-v-sign.json");
    const switchedAt = steps.find(({ view }) => view.mode === "slice")?.timeMs ?? NaN;

    const dragged = steps.find((step) => step.timeMs >= 2300)?.view.pullOutOffsetUm ?? [];
    expect(length(dragged)).toBeGreaterThan(0.3 * RADIUS_UM);
    // Only the hand's tremor moves it between the let-go and the switch; it is not put back.
    const beforeSwitch = steps.filter(({ timeMs }) => timeMs >= 2400 && timeMs < switchedAt);
    expect(beforeSwitch.length).toBeGreaterThan(0);
    for (const { view } of beforeSwitch) {
      const moved = view.pullOutOffsetUm.map((value, axis) => value - (dragged[axis] ?? NaN));
      expect(length(moved)).toBeLessThan(0.05 * RADIUS_UM);
    }
    expect(steps.at(-1)?.view.pullOutOffsetUm).toEqual([0, 0, 0]);
  });
});

describe("a pinch begun while the other hand holds a fist", () => {
  it("drags nothing, not even once the fist is let go while the pinch moves on", () => {
    // frozen-pinch-and-drag.json: a fist from 800 to 1800 ms; the other hand points at Grain 7,
    // pinches at 1200 ms, drags up from 1600 to 2000 ms, holds, and opens at 2300 ms.
    const session = sessionInPick();
    session.run({ type: "selectGrain", grainId: GRAIN_AT_RIGHT });

    const steps = replayFixture("frozen-pinch-and-drag.json", session);

    expect(steps.some(({ view }) => view.frozen)).toBe(true);
    expect(pullOutsFrom(steps, 0)).toEqual([]);
    expect(steps.at(-1)?.view.pullOutOffsetUm).toEqual([0, 0, 0]);
    expect(steps.at(-1)?.view.selectedGrainId).toBe(GRAIN_AT_RIGHT);
  });
});

describe("Explode and Pull-out", () => {
  function explodedAndPulledOut(): Session {
    const session = sessionInPick();
    session.run({ type: "selectGrain", grainId: GRAIN_AT_RIGHT });
    session.run({ type: "pullOut", offsetUm: [0, 0, 40] });
    session.run({ type: "explode", amount: 1 });
    return session;
  }

  it("ease towards where the Commands sent them, frame by frame", () => {
    const session = explodedAndPulledOut();

    session.tick(1 / 60);
    const explodeEarly = session.view.easedExplodeAmount;
    const pullOutEarly = session.view.easedPullOutOffsetUm[2];
    for (let frame = 0; frame < 120; frame += 1) {
      session.tick(1 / 60);
    }

    expect(explodeEarly).toBeGreaterThan(0);
    expect(explodeEarly).toBeLessThan(0.5);
    expect(pullOutEarly).toBeGreaterThan(0);
    expect(pullOutEarly).toBeLessThan(20);
    expect(session.view.easedExplodeAmount).toBeCloseTo(1, 3);
    expect(session.view.easedPullOutOffsetUm).toEqual([0, 0, expect.closeTo(40, 2)]);
  });

  it("ease back to assembled on a Mode switch", () => {
    const session = explodedAndPulledOut();
    session.tick(2);

    session.handleKey({ key: "v" });
    session.tick(1 / 60);
    const explodeEarly = session.view.easedExplodeAmount;
    session.tick(2);

    expect(session.view.mode).toBe("slice");
    expect(session.view.explodeAmount).toBe(0);
    expect(session.view.pullOutOffsetUm).toEqual([0, 0, 0]);
    expect(explodeEarly).toBeGreaterThan(0.5);
    expect(session.view.easedExplodeAmount).toBeCloseTo(0, 3);
    expect(session.view.easedPullOutOffsetUm[2]).toBeCloseTo(0, 2);
  });

  it("reset at once on a Microstructure change, so the next one starts assembled", () => {
    const session = explodedAndPulledOut();
    session.tick(2);

    session.handleKey({ key: "ArrowRight" });

    expect(session.view.explodeAmount).toBe(0);
    expect(session.view.pullOutOffsetUm).toEqual([0, 0, 0]);
    expect(session.view.easedExplodeAmount).toBe(0);
    expect(session.view.easedPullOutOffsetUm).toEqual([0, 0, 0]);
  });
});

describe("a little-finger Pose made by the other hand during a pinch-and-drag", () => {
  it("ends the drag: the Grain is deselected and put back, and the moving pinch pulls nothing out", () => {
    // pick-pinch-drag-other-hand-little-finger.json: as pick-pinch-and-drag.json to the pinch at
    // 1300 ms, which goes on moving up from 1700 to 2700 ms; the other hand holds a little finger
    // from 1900 to 2500 ms.
    const steps = replayFixture("pick-pinch-drag-other-hand-little-finger.json");

    const deselectedAt = steps.find(({ commands }) =>
      commands.some((command) => command.type === "selectGrain" && command.grainId === null),
    )?.timeMs;
    expect(deselectedAt).toBeGreaterThan(2000);
    expect(length(steps.find(({ timeMs }) => timeMs >= 2000)?.view.pullOutOffsetUm ?? [])).toBeGreaterThan(0);
    const after = steps.filter(({ timeMs }) => timeMs >= (deselectedAt ?? NaN));
    expect(after.flatMap(({ commands }) => commands).filter(({ type }) => type === "pullOut")).toEqual([]);
    expect(steps.at(-1)?.view.selectedGrainId).toBeNull();
    expect(steps.at(-1)?.view.pullOutOffsetUm).toEqual([0, 0, 0]);
  });
});
