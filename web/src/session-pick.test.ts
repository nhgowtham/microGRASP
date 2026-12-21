// @vitest-environment node
/// <reference types="node" />
// Session seam: recorded hand frames, or mouse input, are replayed in Pick Mode; the Highlighted
// Grain, the Selected Grain and the Commands come out. Ray-casting into the scene is the GPU
// boundary, so the Session is given a fake that finds Grain 7 at the right of the view.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseRecording, replay, type ReplayStep } from "./rehearsal";
import { createSession, type Command, type Session, type ViewPoint } from "./session";

const GRAIN_AT_RIGHT = 7;

/** Grain 7 fills the view right of 70% of its width; elsewhere is background. */
function grainAt({ xRel }: ViewPoint): number | null {
  return xRel >= 0.7 ? GRAIN_AT_RIGHT : null;
}

function sessionInPick(): Session {
  const session = createSession({ grainAt });
  session.run({ type: "nextMode" });
  return session;
}

function replayFixture(name: string, session: Session = sessionInPick()): ReplayStep[] {
  const path = fileURLToPath(new URL(`../../tests/fixtures/hands/${name}`, import.meta.url));
  return replay(parseRecording(readFileSync(path, "utf8")), session);
}

function commandsOf(steps: ReplayStep[], type: Command["type"]): { timeMs: number; command: Command }[] {
  return steps.flatMap(({ timeMs, commands }) =>
    commands.filter((command) => command.type === type).map((command) => ({ timeMs, command })),
  );
}

describe("pointing in Pick Mode", () => {
  // pick-point-and-pinch.json: a point from 100 ms with the fingertip at about 57% of the view's
  // width, moved right to about 76% from 600 to 1000 ms, held, then a pinch from 1300 to 1700 ms.
  const steps = replayFixture("pick-point-and-pinch.json");

  it("shows a cursor at the fingertip, mirrored like the hand overlay", () => {
    const pointing = steps.find(({ timeMs }) => timeMs >= 500 && timeMs < 600);

    expect(pointing?.view.cursor?.xRel).toBeCloseTo(0.57, 1);
    expect(pointing?.view.cursor?.yRel).toBeCloseTo(0.52, 1);
  });

  it("makes the Grain under the cursor the Highlighted Grain once the finger reaches it", () => {
    const highlights = commandsOf(steps, "highlightGrain");

    // Grain 7 is highlighted from the move until the hand opens out of the pinch.
    expect(highlights.map(({ command }) => command)).toEqual([
      { type: "highlightGrain", grainId: GRAIN_AT_RIGHT },
      { type: "highlightGrain", grainId: null },
    ]);
    // The fingertip passes 70% of the width at about 870 ms.
    expect(highlights[0]?.timeMs).toBeGreaterThan(800);
    expect(highlights[0]?.timeMs).toBeLessThan(1000);
    expect(highlights[1]?.timeMs).toBeGreaterThan(1700);
    expect(steps.find(({ timeMs }) => timeMs >= 600)?.view.highlightedGrainId).toBeNull();
  });

  it("makes the Highlighted Grain the Selected Grain on a pinch, once", () => {
    const selections = commandsOf(steps, "selectGrain");

    expect(selections.map(({ command }) => command)).toEqual([
      { type: "selectGrain", grainId: GRAIN_AT_RIGHT },
    ]);
    // After the 150 ms dwell, plus a frame or two of smoothing.
    expect(selections[0]?.timeMs).toBeGreaterThanOrEqual(1450);
    expect(selections[0]?.timeMs).toBeLessThan(1600);
    expect(steps.at(-1)?.view.selectedGrainId).toBe(GRAIN_AT_RIGHT);
  });

  it("drops the cursor and the Highlighted Grain once the hand opens", () => {
    const last = steps.at(-1)?.view;

    expect(last?.cursor).toBeNull();
    expect(last?.highlightedGrainId).toBeNull();
  });
});

describe("a pinch with nothing under the cursor", () => {
  it("leaves the Selected Grain selected", () => {
    // pick-pinch-in-place.json: as pick-point-and-pinch.json, but the hand never moves right.
    const session = sessionInPick();
    session.run({ type: "selectGrain", grainId: 3 });

    const steps = replayFixture("pick-pinch-in-place.json", session);

    expect(commandsOf(steps, "highlightGrain")).toEqual([]);
    expect(commandsOf(steps, "selectGrain")).toEqual([]);
    expect(session.view.selectedGrainId).toBe(3);
  });
});

describe("pointing outside Pick Mode", () => {
  it("highlights and selects nothing in Navigate", () => {
    const steps = replayFixture("pick-point-and-pinch.json", createSession({ grainAt }));

    expect(commandsOf(steps, "highlightGrain")).toEqual([]);
    expect(commandsOf(steps, "selectGrain")).toEqual([]);
    expect(steps.every(({ view }) => view.cursor === null)).toBe(true);
  });
});

describe("selecting another Grain", () => {
  it("puts the Pull-out of the last one back", () => {
    const session = sessionInPick();
    session.run({ type: "selectGrain", grainId: 3 });
    session.run({ type: "pullOut", offsetUm: [10, 0, 0] });

    session.run({ type: "selectGrain", grainId: 3 });
    expect(session.view.pullOutOffsetUm).toEqual([10, 0, 0]);

    session.run({ type: "selectGrain", grainId: GRAIN_AT_RIGHT });
    expect(session.view.pullOutOffsetUm).toEqual([0, 0, 0]);
  });

  it("by pinching it, while another is selected and pulled out", () => {
    const session = sessionInPick();
    session.run({ type: "selectGrain", grainId: 3 });
    session.run({ type: "pullOut", offsetUm: [10, 0, 0] });

    replayFixture("pick-point-and-pinch.json", session);

    expect(session.view.selectedGrainId).toBe(GRAIN_AT_RIGHT);
    expect(session.view.pullOutOffsetUm).toEqual([0, 0, 0]);
  });
});

describe("the mouse in Pick Mode", () => {
  it("highlights the Grain it hovers over and selects it with a click", () => {
    const session = sessionInPick();

    const overBackground = session.handleMouse({ kind: "pointerMove", xPx: 100, yPx: 50, at: { xRel: 0.2, yRel: 0.5 } });
    const overGrain = session.handleMouse({ kind: "pointerMove", xPx: 400, yPx: 50, at: { xRel: 0.8, yRel: 0.5 } });
    const click = [
      session.handleMouse({ kind: "pointerDown", xPx: 400, yPx: 50 }),
      session.handleMouse({ kind: "pointerUp" }),
    ].flat();

    expect(overBackground).toEqual([]);
    expect(overGrain).toEqual([{ type: "highlightGrain", grainId: GRAIN_AT_RIGHT }]);
    expect(session.view.cursor).toEqual({ xRel: 0.8, yRel: 0.5 });
    expect(click).toEqual([{ type: "selectGrain", grainId: GRAIN_AT_RIGHT }]);
    expect(session.view.selectedGrainId).toBe(GRAIN_AT_RIGHT);
  });

  it("leaves the Selected Grain selected with a click over the background, as a pinch does", () => {
    const session = sessionInPick();
    session.run({ type: "selectGrain", grainId: 3 });

    session.handleMouse({ kind: "pointerMove", xPx: 100, yPx: 50, at: { xRel: 0.2, yRel: 0.5 } });
    const click = [
      session.handleMouse({ kind: "pointerDown", xPx: 100, yPx: 50 }),
      session.handleMouse({ kind: "pointerUp" }),
    ].flat();

    expect(click).toEqual([]);
    expect(session.view.selectedGrainId).toBe(3);
  });

  it("keeps its cursor while the webcam sees no hands", () => {
    const session = sessionInPick();
    session.handleMouse({ kind: "pointerMove", xPx: 400, yPx: 50, at: { xRel: 0.8, yRel: 0.5 } });

    session.handleHands({ timeMs: 0, imageAspect: 16 / 9, hands: [] });

    expect(session.view.cursor).toEqual({ xRel: 0.8, yRel: 0.5 });
    expect(session.view.highlightedGrainId).toBe(GRAIN_AT_RIGHT);
  });

  it("still orbits with a drag, which selects nothing", () => {
    const session = sessionInPick();
    session.handleMouse({ kind: "pointerMove", xPx: 400, yPx: 50, at: { xRel: 0.8, yRel: 0.5 } });

    const drag = [
      session.handleMouse({ kind: "pointerDown", xPx: 400, yPx: 50 }),
      session.handleMouse({ kind: "pointerMove", xPx: 300, yPx: 50, at: { xRel: 0.6, yRel: 0.5 } }),
      session.handleMouse({ kind: "pointerUp" }),
    ].flat();

    expect(drag.map(({ type }) => type)).toEqual(["orbit"]);
    expect(session.view.selectedGrainId).toBeNull();
  });
});

describe("the V key", () => {
  it("moves to the next Mode, so the mouse can pick without a webcam", () => {
    const session = createSession();

    expect(session.handleKey({ key: "v" })).toEqual([{ type: "nextMode" }]);
    expect(session.view.mode).toBe("pick");
  });
});

describe("a held little-finger Pose", () => {
  /** A Session in mode with Grain 3 selected and pulled out. */
  function sessionWithPulledOutGrain(mode: Session["view"]["mode"]): Session {
    const session = createSession({ grainAt });
    while (session.view.mode !== mode) {
      session.run({ type: "nextMode" });
    }
    session.run({ type: "selectGrain", grainId: 3 });
    session.run({ type: "pullOut", offsetUm: [10, 0, 0] });
    return session;
  }

  it("puts the Selected Grain back in Pick, once, however long it is held", () => {
    // pose-little-finger.json: open palm to 400 ms, little finger held to 1000 ms, open palm after.
    const session = sessionWithPulledOutGrain("pick");

    const steps = replayFixture("pose-little-finger.json", session);

    const deselections = commandsOf(steps, "putBack");
    expect(deselections.map(({ command }) => command)).toEqual([{ type: "putBack" }]);
    // After the 150 ms dwell, plus a frame or two of smoothing.
    expect(deselections[0]?.timeMs).toBeGreaterThanOrEqual(550);
    expect(deselections[0]?.timeMs).toBeLessThan(700);
    expect(session.view.selectedGrainId).toBeNull();
    expect(session.view.pullOutOffsetUm).toEqual([0, 0, 0]);
  });

  it.each(["navigate", "slice"] as const)("does nothing in %s", (mode) => {
    const session = sessionWithPulledOutGrain(mode);

    const steps = replayFixture("pose-little-finger.json", session);

    expect(commandsOf(steps, "selectGrain")).toEqual([]);
    expect(session.view.selectedGrainId).toBe(3);
    expect(session.view.pullOutOffsetUm).toEqual([10, 0, 0]);
  });

  it("does nothing while the view is frozen", () => {
    const session = sessionWithPulledOutGrain("pick");
    session.run({ type: "freeze" });

    const steps = replayFixture("pose-little-finger.json", session);

    expect(commandsOf(steps, "selectGrain")).toEqual([]);
    expect(session.view.selectedGrainId).toBe(3);
  });

  it("does nothing when made during the Mode cooldown, even once it is over", () => {
    // mode-v-sign-then-little-finger.json: a V-sign sliding to Pick from 400 ms, straight into a
    // little finger from 1300 to 1900 ms; the switch comes once the V is dropped, at about
    // 1400 ms, so the little finger counts inside the cooldown.
    const session = sessionWithPulledOutGrain("navigate");

    const steps = replayFixture("mode-v-sign-then-little-finger.json", session);

    expect(steps.flatMap(({ commands }) => commands.map(({ type }) => type))).toEqual(["setMode"]);
    expect(session.view.mode).toBe("pick");
    expect(session.view.selectedGrainId).toBe(3);
  });
});
