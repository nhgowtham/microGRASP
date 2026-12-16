// @vitest-environment node
/// <reference types="node" />
// Session seam: recorded hand frames with V-signs are replayed; the Mode and Commands come out.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseRecording, replay, type Recording, type ReplayStep } from "./rehearsal";
import { createSession, type Command, type Session } from "./session";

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

describe("a V-sign", () => {
  // mode-v-sign-cycle.json: V-signs made at 400, 1300 and 2200 ms, each held for 400 ms, with
  // open palms between.
  const steps = replayFixture("mode-v-sign-cycle.json");

  it("moves to the next Mode each time: Navigate, Pick, Slice and back to Navigate", () => {
    const modes = steps.map(({ view }) => view.mode);
    const changes = modes.filter((mode, i) => i === 0 || mode !== modes[i - 1]);

    expect(changes).toEqual(["navigate", "pick", "slice", "navigate"]);
  });

  it("switches once per V-sign, after the dwell, however long it is held", () => {
    const switches = timedCommands(steps).filter(({ type }) => type === "nextMode");

    // Each counts after the 150 ms dwell (plus a frame or two of smoothing).
    expect(switches.map(({ timeMs }) => timeMs)).toEqual([
      expect.toSatisfy((t: number) => t >= 550 && t < 700),
      expect.toSatisfy((t: number) => t >= 1450 && t < 1600),
      expect.toSatisfy((t: number) => t >= 2350 && t < 2500),
    ]);
  });
});

/** A Session already in Slice Mode, so the next V-sign brings it back to Navigate. */
function sessionInSlice(): Session {
  const session = createSession();
  session.run({ type: "nextMode" });
  session.run({ type: "nextMode" });
  return session;
}

describe("the Mode cooldown after a V-sign", () => {
  it("lets no Command but the switch fire for a thumbs-up made during it, even once it is over", () => {
    // mode-v-sign-then-thumbs-up.json: a V-sign at 400 ms, straight into a thumbs-up from 700 to
    // 1300 ms; the switch comes at about 600 ms, so the thumbs-up counts inside the cooldown.
    const steps = replayFixture("mode-v-sign-then-thumbs-up.json");

    expect(timedCommands(steps).map(({ type }) => type)).toEqual(["nextMode"]);
  });

  it("keeps a thumbs-up made during it dead when the tracker loses the hand for a moment", () => {
    // mode-v-sign-then-thumbs-up-with-dropout.json: as above, with no hand at 1100 and 1133 ms.
    const steps = replayFixture("mode-v-sign-then-thumbs-up-with-dropout.json");

    expect(timedCommands(steps).map(({ type }) => type)).toEqual(["nextMode"]);
  });

  it("keeps an open palm made during it from moving the camera until the hand is opened afresh", () => {
    // mode-v-sign-then-orbit.json: from Slice, a V-sign at 400 ms, straight into an open palm
    // that moves from 1000 to 1500 ms; the hand relaxes at 1800 ms, opens again at 2100 ms and
    // moves from 2400 to 2900 ms.
    const steps = replayFixture("mode-v-sign-then-orbit.json", sessionInSlice());

    const commands = timedCommands(steps);
    expect(commands[0]?.type).toBe("nextMode");
    const orbits = commands.filter(({ type }) => type === "orbit");
    expect(orbits.length).toBeGreaterThan(0);
    expect(orbits.every(({ timeMs }) => timeMs >= 2400)).toBe(true);
    expect(commands.every(({ type }) => type === "nextMode" || type === "orbit")).toBe(true);
  });

  it("still lets a fist freeze the view, and releasing it unfreezes", () => {
    // mode-v-sign-then-fist.json: a V-sign at 400 ms, straight into a fist from 700 to 1100 ms.
    const steps = replayFixture("mode-v-sign-then-fist.json");

    expect(timedCommands(steps).map(({ type }) => type)).toEqual(["nextMode", "freeze", "unfreeze"]);
  });
});

describe("switching Mode", () => {
  it("keeps the Selected Grain, Pull-out, Explode and Slice plane", () => {
    const session = createSession();
    session.run({ type: "selectGrain", grainId: 7 });
    session.run({ type: "pullOut", offsetUm: [3, -2, 5] });
    session.run({ type: "explode", amount: 0.6 });
    session.run({ type: "setSlicePlane", plane: { normal: [0, 0, 1], offsetRel: 0.25 } });

    const steps = replayFixture("mode-v-sign-cycle.json", session);

    expect(new Set(steps.map(({ view }) => view.mode))).toEqual(new Set(["navigate", "pick", "slice"]));
    for (const { view } of steps) {
      expect(view.selectedGrainId).toBe(7);
      expect(view.pullOutOffsetUm).toEqual([3, -2, 5]);
      expect(view.explodeAmount).toBe(0.6);
      expect(view.slicePlane).toEqual({ normal: [0, 0, 1], offsetRel: 0.25 });
    }
  });
});

describe("a V-sign made straight out of a pinch in Pick", () => {
  /**
   * Replay a recording from Pick Mode with Grain 7 selected and pulled out by [3, -2, 5] µm,
   * dragging it to [40, 0, 0] µm once the pinch is held. The drag is run directly here, as a
   * pullOut Command; session-explode.test.ts replays a real pinch-and-drag into a V-sign.
   */
  function pinchAndDrag(name: string): { session: Session; commands: Command[] } {
    const session = createSession();
    session.run({ type: "nextMode" });
    session.run({ type: "selectGrain", grainId: 7 });
    session.run({ type: "pullOut", offsetUm: [3, -2, 5] });
    let dragged = false;
    const commands = recording(name).frames.flatMap((frame) => {
      const triggered = session.handleHands(frame);
      if (!dragged && session.view.poses[0] === "pinch") {
        session.run({ type: "pullOut", offsetUm: [40, 0, 0] });
        dragged = true;
      }
      return triggered;
    });
    expect(dragged).toBe(true);
    return { session, commands };
  }

  it("switches the Mode, undoes that drag's Pull-out and keeps the Selected Grain", () => {
    // mode-v-sign-mid-pinch.json: a pinch from 400 to 1000 ms, then straight into a V-sign.
    const { session, commands } = pinchAndDrag("mode-v-sign-mid-pinch.json");

    expect(session.view.mode).toBe("slice");
    expect(session.view.selectedGrainId).toBe(7);
    expect(session.view.pullOutOffsetUm).toEqual([3, -2, 5]);
    expect(commands).toContainEqual({ type: "pullOut", offsetUm: [3, -2, 5] });
  });

  it("but a pinch released into an open palm keeps that drag's Pull-out", () => {
    // pose-pinch.json: a pinch from 400 to 1000 ms, then an open palm.
    const { session } = pinchAndDrag("pose-pinch.json");

    expect(session.view.mode).toBe("pick");
    expect(session.view.pullOutOffsetUm).toEqual([40, 0, 0]);
  });
});
