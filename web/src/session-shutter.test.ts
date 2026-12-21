// @vitest-environment node
/// <reference types="node" />
// Session seam: the Shutter. Recorded hand frames are replayed in each Mode; the Commands and the
// view state come out. Ray-casting into the scene is the GPU boundary, so the Session is given a
// fake that finds Grain 7 wherever it looks.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseRecording, replay, type ReplayStep } from "./rehearsal";
import { createSession, type Command, type Mode, type Session } from "./session";

function sessionIn(mode: Mode): Session {
  const session = createSession({ grainAt: () => 7, radiusUm: () => 50 });
  session.run({ type: "setMode", mode });
  return session;
}

function replayFixture(name: string, session: Session = sessionIn("navigate")): ReplayStep[] {
  const path = fileURLToPath(new URL(`../../tests/fixtures/hands/${name}`, import.meta.url));
  return replay(parseRecording(readFileSync(path, "utf8")), session);
}

/** When each Command of type came, in ms. */
function timesOf(steps: ReplayStep[], type: Command["type"]): number[] {
  return steps.flatMap(({ timeMs, commands }) => commands.filter((command) => command.type === type).map(() => timeMs));
}

describe("a C snapping shut beside a still open palm", () => {
  // shutter-beside-palm.json: the palm, at the right of the image, is still from about 400 ms; the
  // other hand points to 700 ms, then makes a C about one palm width to its left, which snaps shut
  // at 1200 ms and again at 2100 ms.
  it("takes one Snapshot per click", () => {
    const snapshots = timesOf(replayFixture("shutter-beside-palm.json"), "snapshot");

    expect(snapshots).toHaveLength(2);
    expect(snapshots[0]).toBeGreaterThanOrEqual(1200);
    expect(snapshots[0]).toBeLessThan(1400);
    expect(snapshots[1]).toBeGreaterThanOrEqual(2100);
    expect(snapshots[1]).toBeLessThan(2300);
  });
});

describe("the Shutter", () => {
  it("works on the palm's other side too", () => {
    // shutter-other-side.json: as shutter-beside-palm.json, mirrored, the C to the palm's right.
    expect(timesOf(replayFixture("shutter-other-side.json"), "snapshot")).toHaveLength(2);
  });

  it.each(["navigate", "pick", "slice"] as const)("takes one Snapshot per click in %s", (mode) => {
    expect(timesOf(replayFixture("shutter-beside-palm.json", sessionIn(mode)), "snapshot")).toHaveLength(2);
  });

  it("adds no Grain in Pick, though the C hand pointed at one before it closed", () => {
    const steps = replayFixture("shutter-beside-palm.json", sessionIn("pick"));
    const types = new Set(steps.flatMap(({ commands }) => commands.map(({ type }) => type)));

    // The pointing finger highlighted Grain 7, so a pinch that picked would have selected it.
    expect(types.has("highlightGrain")).toBe(true);
    expect(types.has("addGrain")).toBe(false);
    expect(types.has("selectGrain")).toBe(false);
    expect(types.has("pullOut")).toBe(false);
  });

  it("moves no camera while formed, though the still palm turns about its wrist", () => {
    // The palm turns by 40° from 1400 to 2100 ms, fast enough to spin the camera.
    const steps = replayFixture("shutter-beside-palm.json");

    expect(timesOf(steps, "orbit")).toEqual([]);
  });

  // Orbit, spin and the Slice plane follow one open palm that is the only Presenter hand, and
  // Explode no still palm, so a C beside a still palm moves nothing.
  it("moves no Slice plane while formed", () => {
    const steps = replayFixture("shutter-beside-palm.json", sessionIn("slice"));

    expect(timesOf(steps, "setSlicePlane")).toEqual([]);
  });

  it("Explodes nothing in Pick while formed", () => {
    const steps = replayFixture("shutter-beside-palm.json", sessionIn("pick"));

    expect(timesOf(steps, "explode")).toEqual([]);
  });
});

describe("near-misses of the Shutter", () => {
  it("takes no Snapshot when the C closes far from the palm", () => {
    // shutter-far-from-palm.json: as shutter-beside-palm.json, the C at the other side of the image.
    expect(timesOf(replayFixture("shutter-far-from-palm.json"), "snapshot")).toEqual([]);
  });

  it("takes no Snapshot when the C closes slowly", () => {
    // shutter-slow-close.json: as shutter-beside-palm.json, the C half shut for 500 ms on its way, once.
    expect(timesOf(replayFixture("shutter-slow-close.json"), "snapshot")).toEqual([]);
  });

  it("takes no Snapshot while frozen", () => {
    const session = sessionIn("navigate");
    session.run({ type: "freeze" });

    expect(timesOf(replayFixture("shutter-beside-palm.json", session), "snapshot")).toEqual([]);
  });

  it("takes no Snapshot during the Mode cooldown, and does once it is over", () => {
    // shutter-in-cooldown.json: the C hand chooses Pick on the Mode carousel, dropping the V-sign at
    // 1300 ms, snaps a C shut at 1400 ms, in the cooldown, and again at 2300 ms.
    const steps = replayFixture("shutter-in-cooldown.json");
    const [setMode] = timesOf(steps, "setMode");
    const snapshots = timesOf(steps, "snapshot");

    expect(setMode).toBeGreaterThan(1300);
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]).toBeGreaterThanOrEqual(2300);
  });

  it("is not a pinch away from the palm: multi-Pick takes no Snapshot", () => {
    // pick-multi-pick.json: three pinches far from the still palm, each adding a Grain.
    const steps = replayFixture("pick-multi-pick.json", sessionIn("pick"));

    expect(timesOf(steps, "snapshot")).toEqual([]);
    expect(timesOf(steps, "addGrain").length).toBeGreaterThan(0);
  });
});
