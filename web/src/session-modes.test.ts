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
