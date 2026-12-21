// @vitest-environment node
/// <reference types="node" />
// Session seam: recorded hand frames with held V-signs are replayed; the Mode carousel in the
// view state, the Mode and the Commands come out.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseRecording, replay, type ReplayStep } from "./rehearsal";
import { createSession, type Mode, type Session } from "./session";

function replayFixture(name: string, session: Session = createSession()): ReplayStep[] {
  const path = fileURLToPath(new URL(`../../tests/fixtures/hands/${name}`, import.meta.url));
  return replay(parseRecording(readFileSync(path, "utf8")), session);
}

function commandsOf(steps: ReplayStep[]): { timeMs: number; type: string }[] {
  return steps.flatMap(({ timeMs, commands }) => commands.map(({ type }) => ({ timeMs, type })));
}

/** The Modes centred on the open carousel, in turn, each once however long it stays centred. */
function centredModes(steps: ReplayStep[]): Mode[] {
  const centred = steps.flatMap(({ view }) => (view.modeCarousel === null ? [] : [view.modeCarousel.centred]));
  return centred.filter((mode, i) => mode !== centred[i - 1]);
}

function sessionIn(mode: Mode): Session {
  const session = createSession();
  session.run({ type: "setMode", mode });
  return session;
}

describe("a V-sign held, slid two Modes to the presenter's right and dropped", () => {
  // mode-carousel-choose.json: a V-sign from 400 ms, held still to 1000 ms, moved a fifth of the
  // image height to the presenter's right to 1200 ms, held, and dropped into an open palm at 1300 ms.
  const steps = replayFixture("mode-carousel-choose.json");

  it("switches to Slice once, when the V is dropped", () => {
    const switches = commandsOf(steps);

    expect(steps.flatMap(({ commands }) => commands)).toEqual([{ type: "setMode", mode: "slice" }]);
    // The V-sign ends at 1300 ms and counts as dropped once its release dwell is over.
    expect(switches[0]?.timeMs).toBeGreaterThanOrEqual(1300);
    expect(switches[0]?.timeMs).toBeLessThan(1500);
    expect(steps.at(-1)?.view.mode).toBe("slice");
  });

  it("opens the carousel on Navigate about 0.4 s after the V-sign is made, then slides through Pick to Slice", () => {
    const openedAt = steps.find(({ view }) => view.modeCarousel !== null)?.timeMs ?? NaN;
    expect(openedAt).toBeGreaterThanOrEqual(700);
    expect(openedAt).toBeLessThan(950);

    expect(centredModes(steps)).toEqual(["navigate", "pick", "slice"]);
    const beforeDrop = steps.filter(({ timeMs }) => timeMs >= 1200 && timeMs < 1300);
    expect(beforeDrop.length).toBeGreaterThan(0);
    expect(beforeDrop.every(({ view }) => view.modeCarousel?.centred === "slice")).toBe(true);
    expect(steps.at(-1)?.view.modeCarousel).toBeNull();
  });

  it("in Slice already, stays on Slice at the end and switches nothing", () => {
    const fromSlice = replayFixture("mode-carousel-choose.json", sessionIn("slice"));

    expect(centredModes(fromSlice)).toEqual(["slice"]);
    expect(commandsOf(fromSlice)).toEqual([]);
    expect(fromSlice.at(-1)?.view.mode).toBe("slice");
  });
});

describe("a V-sign moved up, then one Mode to the right and back, and dropped", () => {
  it("ignores the move up, slides to Pick and back to Navigate, and switches nothing", () => {
    // mode-carousel-there-and-back.json: a V-sign from 400 ms, held still to 1000 ms, moved up a
    // seventh of the image height to 1200 ms, to the presenter's right by 0.12 of it to 1400
    // ms, held, back to the left to 1700 ms, held, and dropped into an open palm at 1800 ms.
    const steps = replayFixture("mode-carousel-there-and-back.json");

    expect(centredModes(steps)).toEqual(["navigate", "pick", "navigate"]);
    const movedUp = steps.filter(({ timeMs }) => timeMs >= 1150 && timeMs < 1200);
    expect(movedUp.every(({ view }) => view.modeCarousel?.centred === "navigate")).toBe(true);
    expect(commandsOf(steps)).toEqual([]);
    expect(steps.at(-1)?.view.mode).toBe("navigate");
    expect(steps.at(-1)?.view.modeCarousel).toBeNull();
  });
});

describe("a V-sign held still and dropped", () => {
  it("opens the carousel on the current Mode and closes it on dropping without switching", () => {
    // mode-carousel-cancel.json: a V-sign held still from 400 to 1600 ms, then an open palm.
    const steps = replayFixture("mode-carousel-cancel.json", sessionIn("pick"));

    expect(centredModes(steps)).toEqual(["pick"]);
    expect(commandsOf(steps)).toEqual([]);
    expect(steps.at(-1)?.view.mode).toBe("pick");
    expect(steps.at(-1)?.view.modeCarousel).toBeNull();
  });
});

describe("a brief V-sign, shorter than the hold time", () => {
  it("never opens the carousel and switches nothing, though it moves", () => {
    // mode-carousel-brief-v-sign.json: a V-sign made at 400 ms, moved from 550 ms and dropped at
    // 700 ms.
    const steps = replayFixture("mode-carousel-brief-v-sign.json");

    expect(steps.some(({ view }) => view.poses.includes("vSign"))).toBe(true);
    expect(steps.every(({ view }) => view.modeCarousel === null)).toBe(true);
    expect(commandsOf(steps)).toEqual([]);
  });
});

describe("the V key", () => {
  it("still steps through the Modes: Navigate, Pick, Slice and back to Navigate", () => {
    const session = createSession();

    const modes = ["v", "v", "v"].map((key) => {
      expect(session.handleKey({ key })).toEqual([{ type: "nextMode" }]);
      return session.view.mode;
    });

    expect(modes).toEqual(["pick", "slice", "navigate"]);
  });
});
