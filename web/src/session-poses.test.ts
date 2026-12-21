// @vitest-environment node
/// <reference types="node" />
// Session seam: recorded hand frames are replayed; the held Poses and Commands come out.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseRecording, replay, type ReplayStep } from "./rehearsal";
import { createSession } from "./session";

function replayFixture(name: string): ReplayStep[] {
  const path = fileURLToPath(new URL(`../../tests/fixtures/hands/${name}`, import.meta.url));
  return replay(parseRecording(readFileSync(path, "utf8")), createSession());
}

/** The first time a step satisfies test, in ms. */
function firstTimeMs(steps: ReplayStep[], test: (step: ReplayStep) => boolean): number | undefined {
  return steps.find(test)?.timeMs;
}

describe("a held fist", () => {
  // pose-fist.json: no hand to 100 ms, open palm to 400 ms, fist to 1000 ms, open palm after.
  const steps = replayFixture("pose-fist.json");

  it("freezes the view once it has been held, and releasing it unfreezes", () => {
    const commands = steps.flatMap(({ timeMs, commands }) => commands.map(({ type }) => ({ timeMs, type })));

    expect(commands.map(({ type }) => type)).toEqual(["freeze", "unfreeze"]);
    const [freeze, unfreeze] = commands;
    // The fist starts at 400 ms; it counts after the 150 ms dwell (plus a frame or two of smoothing).
    expect(freeze?.timeMs).toBeGreaterThanOrEqual(550);
    expect(freeze?.timeMs).toBeLessThan(700);
    // The hand opens at 1000 ms; the fist ends after the 100 ms release dwell.
    expect(unfreeze?.timeMs).toBeGreaterThanOrEqual(1100);
    expect(unfreeze?.timeMs).toBeLessThan(1250);
  });

  it("keeps the view frozen for as long as the fist is held", () => {
    const frozenAt = (timeMs: number) => steps.find((step) => step.timeMs >= timeMs)?.view.frozen;

    expect(frozenAt(500)).toBe(false);
    expect(frozenAt(800)).toBe(true);
    expect(frozenAt(1300)).toBe(false);
  });
});

describe("a Pose that is held", () => {
  it.each([
    ["pose-fist.json", "fist"],
    ["pose-point.json", "point"],
    ["pose-pinch.json", "pinch"],
    ["pose-v-sign.json", "vSign"],
    ["pose-thumbs-up.json", "thumbsUp"],
    ["pose-little-finger.json", "littleFinger"],
    ["pose-thumbs-left.json", "thumbsLeft"],
    ["pose-thumbs-right.json", "thumbsRight"],
    // A thumb out 35° above sideways is neither a thumbs-up nor a thumbs left.
    ["pose-loose-thumb.json", "fist"],
  ])("is recognised: %s as %s, between open palms", (name, pose) => {
    const steps = replayFixture(name);

    // The Pose is made at 400 ms, after an open palm, and held for 600 ms.
    const held = steps.map(({ view }) => view.poses[0] ?? null);
    const changes = held.filter((p, i) => p !== null && p !== held[i - 1]);
    expect(changes).toEqual(["openPalm", pose, "openPalm"]);
    expect(firstTimeMs(steps, ({ view }) => view.poses[0] === pose)).toBeGreaterThanOrEqual(550);
  });

  it("is recognised: pose-open-palm.json as openPalm", () => {
    const steps = replayFixture("pose-open-palm.json");

    const held = new Set(steps.map(({ view }) => view.poses[0] ?? null));
    expect(held).toEqual(new Set([null, "openPalm"]));
    // The hand appears at 100 ms.
    expect(firstTimeMs(steps, ({ view }) => view.poses[0] === "openPalm")).toBeGreaterThanOrEqual(250);
  });
});

describe("a held thumbs-up", () => {
  it("is recognised but triggers nothing: the Shutter, not a thumbs-up, takes the snapshot", () => {
    // pose-thumbs-up.json: open palm to 400 ms, thumbs-up held to 1000 ms, open palm after.
    const steps = replayFixture("pose-thumbs-up.json");

    expect(steps.some(({ view }) => view.poses.includes("thumbsUp"))).toBe(true);
    expect(steps.flatMap(({ commands }) => commands).some(({ type }) => type === "snapshot")).toBe(false);
    // Not read as a fist either: the view never freezes.
    expect(steps.some(({ view }) => view.frozen)).toBe(false);
  });
});

describe("a hand passing briefly through a Pose", () => {
  it("does not trigger it: no Pose is ever held", () => {
    // passing-through-poses.json: a relaxed hand, which shows no Pose, passes through six of
    // the seven Poses (not the little finger) for about 100 ms, with 400 ms of relaxed hand in between.
    const steps = replayFixture("passing-through-poses.json");

    expect(steps.every(({ view }) => view.poses.every((pose) => pose === null))).toBe(true);
    expect(steps.flatMap(({ commands }) => commands)).toEqual([]);
    expect(steps.some(({ view }) => view.frozen)).toBe(false);
  });
});

describe("a fist held with one hand while the other makes Poses", () => {
  it("lets only the fist act: a V-sign and a thumbs-up made while frozen do nothing", () => {
    // frozen-v-sign-and-thumbs-up.json: a fist from 400 to 2100 ms; the other hand makes a
    // V-sign from 600 to 1000 ms and a thumbs-up from 1300 to 1700 ms.
    const steps = replayFixture("frozen-v-sign-and-thumbs-up.json");
    const types = steps.flatMap(({ commands }) => commands.map(({ type }) => type));

    expect(types.filter((type) => type !== "orbit" && type !== "zoom")).toEqual(["freeze", "unfreeze"]);
    expect(steps.every(({ view }) => view.mode === "navigate")).toBe(true);
  });
});

describe("a held fist that the tracker loses for a moment", () => {
  it("stays frozen through the dropout and unfreezes only when the hand opens", () => {
    // fist-with-dropout.json: fist from 400 ms to about 1267 ms; no hand at 800 and 833 ms.
    const steps = replayFixture("fist-with-dropout.json");

    const commands = steps.flatMap(({ timeMs, commands }) => commands.map(({ type }) => ({ timeMs, type })));
    expect(commands.map(({ type }) => type)).toEqual(["freeze", "unfreeze"]);
    expect(commands[1]?.timeMs).toBeGreaterThanOrEqual(1367);
  });
});
