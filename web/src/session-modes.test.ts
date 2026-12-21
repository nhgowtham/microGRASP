// @vitest-environment node
/// <reference types="node" />
// Session seam: recorded hand frames with V-signs on the Mode carousel are replayed; the Mode and
// Commands come out. session-mode-carousel.test.ts covers the carousel itself.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseRecording, replay, type Recording, type ReplayStep } from "./rehearsal";
import { createSession, type Session } from "./session";

function recording(name: string): Recording {
  const path = fileURLToPath(new URL(`../../tests/fixtures/hands/${name}`, import.meta.url));
  return parseRecording(readFileSync(path, "utf8"));
}

function replayFixture(name: string, session: Session = createSession()): ReplayStep[] {
  return replay(recording(name), session);
}

/** The Commands of all steps, with the time of the step that triggered each. */
function timedCommands(steps: ReplayStep[]): { timeMs: number; type: string }[] {
  return steps.flatMap(({ timeMs, commands }) => commands.map(({ type }) => ({ timeMs, type })));
}

describe("V-signs on the Mode carousel", () => {
  // mode-v-sign-cycle.json: V-signs made at 400, 1800 and 3200 ms, each held still for 600 ms,
  // slid to Pick, Slice and Navigate in turn, and dropped 900 ms after it was made, with
  // open palms between.
  const steps = replayFixture("mode-v-sign-cycle.json");

  it("switch to each Mode slid to: Pick, Slice and back to Navigate", () => {
    const modes = steps.map(({ view }) => view.mode);
    const changes = modes.filter((mode, i) => i === 0 || mode !== modes[i - 1]);

    expect(changes).toEqual(["navigate", "pick", "slice", "navigate"]);
  });

  it("switch once per V-sign, when it is dropped", () => {
    const switches = timedCommands(steps);

    // Each once the V is dropped and its 100 ms release dwell is over.
    expect(switches.map(({ type }) => type)).toEqual(["setMode", "setMode", "setMode"]);
    expect(switches.map(({ timeMs }) => timeMs)).toEqual([
      expect.toSatisfy((t: number) => t >= 1300 && t < 1500),
      expect.toSatisfy((t: number) => t >= 2700 && t < 2900),
      expect.toSatisfy((t: number) => t >= 4100 && t < 4300),
    ]);
  });
});

/** A Session already in Slice Mode, so a V-sign sliding to Navigate switches. */
function sessionInSlice(): Session {
  const session = createSession();
  session.run({ type: "nextMode" });
  session.run({ type: "nextMode" });
  return session;
}

describe("the Mode cooldown after a switch on the Mode carousel", () => {
  it("lets no Command but the switch fire for a thumbs-up made during it, even once it is over", () => {
    // mode-v-sign-then-thumbs-up.json: a V-sign sliding to Pick from 400 ms, straight into a
    // thumbs-up from 1300 to 1900 ms; the switch comes once the V is dropped, at about 1400 ms,
    // so the thumbs-up counts inside the cooldown.
    const steps = replayFixture("mode-v-sign-then-thumbs-up.json");

    expect(timedCommands(steps).map(({ type }) => type)).toEqual(["setMode"]);
  });

  it("keeps a thumbs-up made during it dead when the tracker loses the hand for a moment", () => {
    // mode-v-sign-then-thumbs-up-with-dropout.json: as above, with no hand at 1700 and 1733 ms.
    const steps = replayFixture("mode-v-sign-then-thumbs-up-with-dropout.json");

    expect(timedCommands(steps).map(({ type }) => type)).toEqual(["setMode"]);
  });

  it("keeps an open palm made during it from moving the camera until the hand is opened afresh", () => {
    // mode-v-sign-then-orbit.json: from Slice, a V-sign sliding to Navigate from 400 ms, straight
    // into an open palm at 1300 ms that moves from 1600 to 2100 ms; the hand relaxes at 2400 ms,
    // opens again at 2700 ms and moves from 3000 to 3500 ms.
    const steps = replayFixture("mode-v-sign-then-orbit.json", sessionInSlice());

    const commands = timedCommands(steps);
    expect(commands[0]?.type).toBe("setMode");
    expect(steps.at(-1)?.view.mode).toBe("navigate");
    const orbits = commands.filter(({ type }) => type === "orbit");
    expect(orbits.length).toBeGreaterThan(0);
    expect(orbits.every(({ timeMs }) => timeMs >= 3000)).toBe(true);
    expect(commands.every(({ type }) => type === "setMode" || type === "orbit")).toBe(true);
  });

  it("still lets a fist freeze the view, and releasing it unfreezes", () => {
    // mode-v-sign-then-fist.json: a V-sign sliding to Pick from 400 ms, straight into a fist from
    // 1300 to 1700 ms.
    const steps = replayFixture("mode-v-sign-then-fist.json");

    expect(timedCommands(steps).map(({ type }) => type)).toEqual(["setMode", "freeze", "unfreeze"]);
  });
});

describe("switching Mode", () => {
  /** A Session in Pick with Grain 7 selected and pulled out, the Grains Exploded and a Slice plane set. */
  function takenApart(): Session {
    const session = createSession({ grainAt: () => 7 });
    session.run({ type: "nextMode" });
    session.handleMouse({ kind: "pointerMove", xPx: 400, yPx: 50, at: { xRel: 0.8, yRel: 0.5 } });
    session.run({ type: "selectGrain", grainId: 7 });
    session.run({ type: "pullOut", offsetUm: [3, -2, 5] });
    session.run({ type: "explode", amount: 0.6 });
    session.run({ type: "setSlicePlane", plane: { normal: [0, 0, 1], offsetRel: 0.25 } });
    session.run({ type: "nextColourMode" });
    session.run({ type: "orbit", deltaAzimuthRad: 0.4, deltaPolarRad: 0 });
    session.tick(2);
    return session;
  }

  it("clears the cursor and the Highlighted Grain", () => {
    const session = takenApart();
    expect(session.view.highlightedGrainId).toBe(7);

    session.handleKey({ key: "v" });

    expect(session.view.cursor).toBeNull();
    expect(session.view.highlightedGrainId).toBeNull();
  });

  it("puts the Microstructure back together: Explode goes to zero, eased; the Pull-out stays", () => {
    const session = takenApart();

    session.handleKey({ key: "v" });

    expect(session.view.explodeAmount).toBe(0);
    expect(session.view.pullOutOffsetUm).toEqual([3, -2, 5]);
    // Eased back, not snapped.
    expect(session.view.easedExplodeAmount).toBeCloseTo(0.6, 3);
    session.tick(1 / 60);
    expect(session.view.easedExplodeAmount).toBeGreaterThan(0);
    expect(session.view.easedExplodeAmount).toBeLessThan(0.6);
    session.tick(2);
    expect(session.view.easedExplodeAmount).toBeCloseTo(0, 3);
    expect(session.view.easedPullOutOffsetUm).toEqual([
      expect.closeTo(3, 2),
      expect.closeTo(-2, 2),
      expect.closeTo(5, 2),
    ]);
  });

  it("keeps the Selected Grain, Slice plane, camera and colour mode", () => {
    const session = takenApart();
    const { camera, colourMode } = session.view;
    const before = { ...camera };

    session.handleKey({ key: "v" });
    session.tick(2);

    expect(session.view.mode).toBe("slice");
    expect(session.view.selectedGrainId).toBe(7);
    expect(session.view.slicePlane).toEqual({ normal: [0, 0, 1], offsetRel: 0.25 });
    expect(session.view.colourMode).toBe(colourMode);
    expect(session.view.camera.azimuthRad).toBeCloseTo(before.azimuthRad, 3);
    expect(session.view.camera.polarRad).toBeCloseTo(before.polarRad, 3);
    expect(session.view.camera.distanceRel).toBeCloseTo(before.distanceRel, 3);
  });

  it("on the Mode carousel does the same, at every switch", () => {
    const session = createSession();
    session.run({ type: "selectGrain", grainId: 7 });
    session.run({ type: "setSlicePlane", plane: { normal: [0, 0, 1], offsetRel: 0.25 } });
    session.run({ type: "pullOut", offsetUm: [3, -2, 5] });
    session.run({ type: "explode", amount: 0.6 });

    const steps = replayFixture("mode-v-sign-cycle.json", session);

    expect(new Set(steps.map(({ view }) => view.mode))).toEqual(new Set(["navigate", "pick", "slice"]));
    for (const { view } of steps) {
      expect(view.selectedGrainId).toBe(7);
      expect(view.slicePlane).toEqual({ normal: [0, 0, 1], offsetRel: 0.25 });
    }
    const afterFirstSwitch = steps.filter(({ view }) => view.mode === "pick");
    expect(afterFirstSwitch.every(({ view }) => view.explodeAmount === 0)).toBe(true);
    expect(afterFirstSwitch.every(({ view }) => view.pullOutOffsetUm.join() === "3,-2,5")).toBe(true);
  });
});

describe("a V-sign sliding to Slice made straight out of a pinch in Pick", () => {
  /**
   * Replay a recording from Pick Mode with Grain 7 selected and pulled out by [3, -2, 5] µm,
   * dragging it to [40, 0, 0] µm once the pinch is held. The drag is run directly here, as a
   * pullOut Command; session-explode.test.ts replays a real pinch-and-drag into a V-sign.
   */
  function pinchAndDrag(name: string): Session {
    const session = createSession();
    session.run({ type: "nextMode" });
    session.run({ type: "selectGrain", grainId: 7 });
    session.run({ type: "pullOut", offsetUm: [3, -2, 5] });
    let dragged = false;
    for (const frame of recording(name).frames) {
      session.handleHands(frame);
      if (!dragged && session.view.poses[0] === "pinch") {
        session.run({ type: "pullOut", offsetUm: [40, 0, 0] });
        dragged = true;
      }
    }
    expect(dragged).toBe(true);
    return session;
  }

  it("switches the Mode and keeps the Selected Grain selected, where it was let go", () => {
    // mode-v-sign-mid-pinch.json: a pinch from 400 to 1000 ms, then straight into a V-sign
    // slid to Slice and dropped.
    const session = pinchAndDrag("mode-v-sign-mid-pinch.json");

    expect(session.view.mode).toBe("slice");
    expect(session.view.selectedGrainId).toBe(7);
    expect(session.view.pullOutOffsetUm).toEqual([40, 0, 0]);
  });

  it("but a pinch released into an open palm keeps that drag's Pull-out", () => {
    // pose-pinch.json: a pinch from 400 to 1000 ms, then an open palm.
    const session = pinchAndDrag("pose-pinch.json");

    expect(session.view.mode).toBe("pick");
    expect(session.view.pullOutOffsetUm).toEqual([40, 0, 0]);
  });
});
