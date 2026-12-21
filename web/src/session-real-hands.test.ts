// @vitest-environment node
/// <reference types="node" />
// Session seam: real hands. Clips cut from the owner's rehearsal recording, made live with a
// webcam, are replayed through a fresh Session in the Mode they were made in; the Commands come
// out. Ray-casting into the scene is the GPU boundary, so the Session is given a fake that finds
// a Grain wherever it looks: a different one in each tenth of the view, across and down.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseRecording, replay, type ReplayStep } from "./rehearsal";
import { createSession, type Command, type Mode } from "./session";

function replayClip(name: string, mode: Mode): ReplayStep[] {
  const session = createSession({
    grainAt: ({ xRel, yRel }) => 1 + Math.floor(xRel * 10) + 10 * Math.floor(yRel * 10),
    radiusUm: () => 50,
  });
  session.run({ type: "setMode", mode });
  const path = fileURLToPath(new URL(`../../tests/fixtures/hands/${name}`, import.meta.url));
  return replay(parseRecording(readFileSync(path, "utf8")), session);
}

/** When each Command of type came, in ms. */
function timesOf(steps: ReplayStep[], type: Command["type"]): number[] {
  return steps.flatMap(({ timeMs, commands }) => commands.filter((command) => command.type === type).map(() => timeMs));
}

/** The types of every Command the replay gave, but the camera, Slice plane and highlight ones. */
function actions(steps: ReplayStep[]): string[] {
  const following = new Set(["orbit", "zoom", "setSlicePlane", "highlightGrain", "explode", "pullOut"]);
  return steps.flatMap(({ commands }) => commands.map(({ type }) => type).filter((type) => !following.has(type)));
}

describe("the Shutter, by real hands", () => {
  it("takes one Snapshot for an L of thumb and index snapped shut beside a still palm, and freezes nothing", () => {
    // real-shutter-l-snap.json: the palm is up from about 600 ms; the other hand, about 2.5 palm
    // sizes to its side, points with its thumb held out (an L), half closes and opens again at
    // about 2400 ms (a near-miss: the tips stay half a palm size apart), then snaps its index down
    // onto its thumb at about 4800 ms and holds it shut, as a fist, for 300 ms.
    const steps = replayClip("real-shutter-l-snap.json", "navigate");
    const snapshots = timesOf(steps, "snapshot");

    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]).toBeGreaterThan(4600);
    expect(snapshots[0]).toBeLessThan(5000);
    expect(actions(steps)).toEqual(["snapshot"]);
  });

  it.each(["navigate", "pick", "slice"] as const)("takes a Snapshot for each of four L snaps in %s, and nothing else", (mode) => {
    // real-shutter-l-snaps.json: an L snapped shut beside the still palm at about 1100, 3300, 8300
    // and 9400 ms, opened again between, the last two 1.1 s apart.
    const steps = replayClip("real-shutter-l-snaps.json", mode);

    expect(actions(steps)).toEqual(["snapshot", "snapshot", "snapshot", "snapshot"]);
  });

  it("takes a Snapshot for each of two Cs closed in about 330 ms", () => {
    // real-shutter-slow-c.json, in Pick: a C (index curved, thumb out, tips 0.75 palm sizes apart)
    // beside the still palm closes in about 330 ms at about 1300 ms, opens, and closes again in
    // about 330 ms at about 5100 ms, its index curling past 75° only 120 ms after the tips meet.
    const steps = replayClip("real-shutter-slow-c.json", "pick");
    const snapshots = timesOf(steps, "snapshot");

    expect(actions(steps)).toEqual(["snapshot", "snapshot"]);
    expect(snapshots[0]).toBeLessThan(1500);
    expect(snapshots[1]).toBeGreaterThan(4900);
  });

  it("takes no Snapshot for an open palm closed to a fist beside the still palm: that is a freeze", () => {
    // real-near-miss-palm-to-fist.json: beside the still palm, the other hand goes from an open
    // palm to a fist at about 1100 ms and again at about 2100 ms.
    const steps = replayClip("real-near-miss-palm-to-fist.json", "navigate");

    expect(timesOf(steps, "snapshot")).toEqual([]);
    expect(timesOf(steps, "freeze")).toHaveLength(2);
  });
});

describe("multi-Pick, by real hands", () => {
  it("adds a Grain for each pinch beside a still palm, the hand's other fingers curled", () => {
    // real-multi-pick.json: one palm held still; the other hand, 2.5 palm sizes beside it, points
    // and pinches at about 1000, 4100 and 6800 ms (the last pinch hovers at the threshold and
    // comes back at about 7300 ms, adding the same Grain again).
    const steps = replayClip("real-multi-pick.json", "pick");
    const adds = timesOf(steps, "addGrain");

    expect(adds.length).toBeGreaterThanOrEqual(3);
    expect(adds[0]).toBeGreaterThan(900);
    expect(adds[0]).toBeLessThan(1300);
    expect(adds[1]).toBeGreaterThan(4000);
    expect(adds[1]).toBeLessThan(4400);
    expect(adds[2]).toBeGreaterThan(6700);
    expect(adds[2]).toBeLessThan(7100);
    expect(timesOf(steps, "snapshot")).toEqual([]);
    expect(timesOf(steps, "selectGrain")).toEqual([]);
  });

  it("adds, and takes no Snapshot, for a point with its thumb held out wide that pinches", () => {
    // real-multi-pick-thumb-out.json: beside the still palm, a point with the thumb out 0.9 to 1.0
    // palm sizes (as wide as an L) closes to a brief pinch at about 2600 ms, too brief to hold,
    // then points and pinches at about 4300 ms.
    const steps = replayClip("real-multi-pick-thumb-out.json", "pick");

    expect(actions(steps)).toEqual(["addGrain"]);
    expect(timesOf(steps, "addGrain")[0]).toBeGreaterThan(4200);
  });

  it.each(["real-pick-curled-pinch.json", "real-pick-curled-pinch-2.json"])(
    "takes no Snapshot for a tight pinch beside a still palm, its index bent as far as a snapped C's (%s)",
    (name) => {
      // Beside the still palm, the other hand pinches hard, its index bent 65° to 80°, as far as a
      // snapped C's, and opens to between 0.3 and 0.6 palm sizes between pinches: never a C.
      expect(timesOf(replayClip(name, "pick"), "snapshot")).toEqual([]);
    },
  );

  it("adds nothing for a pinch made without pointing first", () => {
    // real-pick-pinch-without-point.json: beside the still palm, the other hand comes up already
    // pinching at about 1300 ms and again at about 3900 ms, never pointing: there is no cursor.
    expect(actions(replayClip("real-pick-pinch-without-point.json", "pick"))).toEqual([]);
  });
});
