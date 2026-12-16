// @vitest-environment node
/// <reference types="node" />
// Session seam: recorded hand frames with V-signs are replayed; the Mode and Commands come out.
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
