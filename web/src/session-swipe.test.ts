// @vitest-environment node
/// <reference types="node" />
// Session seam: recorded swipes in Navigate Mode are replayed; the Gallery Commands and the view
// come out.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseRecording, replay, type ReplayStep } from "./rehearsal";
import { createSession, type Session } from "./session";

const DEG = Math.PI / 180;

function replayFixture(name: string, session: Session = createSession()): ReplayStep[] {
  const path = fileURLToPath(new URL(`../../tests/fixtures/hands/${name}`, import.meta.url));
  return replay(parseRecording(readFileSync(path, "utf8")), session);
}

/** The Gallery Commands of a replay, in order. */
function galleryCommands(steps: ReplayStep[]): string[] {
  return steps
    .flatMap(({ commands }) => commands)
    .map(({ type }) => type)
    .filter((type) => type === "nextMicrostructure" || type === "previousMicrostructure");
}

describe("swiping an open hand in Navigate", () => {
  // navigate-swipes.json: an open palm from 100 ms; swiped to the presenter's right by half the
  // image height in about 167 ms from 600 ms, held, brought back slowly over a second from
  // 1467 ms, held, and swiped to the presenter's left from 2867 ms, then held to 3700 ms.
  const steps = replayFixture("navigate-swipes.json");

  it("moves to the next Microstructure on a swipe to the presenter's right, and back on one to their left", () => {
    expect(galleryCommands(steps)).toEqual(["nextMicrostructure", "previousMicrostructure"]);
  });

  it("keeps the camera where it was: the swipe does not orbit it", () => {
    /** The camera as shown at the first step at or after timeMs, once it has settled. */
    const cameraAt = (timeMs: number) => steps.find((s) => s.timeMs >= timeMs)?.view.camera;
    const before = cameraAt(590);
    const after = cameraAt(1450);

    expect(Math.abs((after?.azimuthRad ?? NaN) - (before?.azimuthRad ?? NaN))).toBeLessThan(1 * DEG);
    expect(Math.abs((after?.polarRad ?? NaN) - (before?.polarRad ?? NaN))).toBeLessThan(1 * DEG);
  });
});

describe("a swipe to another Microstructure", () => {
  it("clears what was picked, Exploded, pulled out and sliced, but keeps the Mode, camera and colours", () => {
    const session = createSession();
    session.run({ type: "nextColourMode" });
    session.run({ type: "orbit", deltaAzimuthRad: 0.5, deltaPolarRad: -0.2 });
    session.run({ type: "zoom", factor: 1.5 });
    session.run({ type: "highlightGrain", grainId: 4 });
    session.run({ type: "selectGrain", grainId: 7 });
    session.run({ type: "explode", amount: 0.6 });
    session.run({ type: "pullOut", offsetUm: [1, 2, 3] });
    session.run({ type: "setSlicePlane", plane: { normal: [0, 0, 1], offsetRel: 0.2 } });

    const steps = replayFixture("navigate-swipes.json", session);
    const swiped = steps.find(({ commands }) => commands.some(({ type }) => type === "nextMicrostructure"));
    const before = steps.find(({ timeMs }) => timeMs >= 590)?.view;

    expect(swiped?.view).toMatchObject({
      mode: "navigate",
      colourMode: before?.colourMode,
      highlightedGrainId: null,
      selectedGrainId: null,
      explodeAmount: 0,
      pullOutOffsetUm: [0, 0, 0],
      slicePlane: null,
    });
    expect(before?.colourMode).toBe("phase");
    expect(before?.camera.distanceRel).toBeGreaterThan(4);
    expect(swiped?.view.camera.distanceRel).toBeCloseTo(before?.camera.distanceRel ?? NaN, 1);
    expect(swiped?.view.camera.azimuthRad).toBeCloseTo(before?.camera.azimuthRad ?? NaN, 1);
  });
});

describe("sweeping an open hand slowly in Navigate", () => {
  // navigate-slow-sweeps.json: the sweeps of navigate-swipes.json, each made over a second.
  const steps = replayFixture("navigate-slow-sweeps.json");

  it("does not change the Microstructure", () => {
    expect(galleryCommands(steps)).toEqual([]);
  });

  it("orbits the camera instead", () => {
    const orbitedRad = steps
      .flatMap(({ commands }) => commands)
      .reduce((sum, c) => (c.type === "orbit" ? sum + Math.abs(c.deltaAzimuthRad) : sum), 0);
    expect(orbitedRad).toBeGreaterThan(90 * DEG);
  });
});

describe("a fast return stroke straight after a swipe", () => {
  // navigate-swipe-and-back.json: a swipe to the presenter's right from 600 ms, held for 200 ms,
  // and a swipe straight back to their left from 967 ms.
  it("does not swipe back", () => {
    expect(galleryCommands(replayFixture("navigate-swipe-and-back.json"))).toEqual(["nextMicrostructure"]);
  });
});

describe("a brisk move up of an open hand in Navigate", () => {
  // navigate-brisk-move-up.json: moved up by half the image height in about 167 ms from 600 ms.
  const steps = replayFixture("navigate-brisk-move-up.json");

  it("is not a swipe", () => {
    expect(galleryCommands(steps)).toEqual([]);
  });

  it("still orbits the camera all the way, once the hand slows down", () => {
    const polarRad = steps
      .flatMap(({ commands }) => commands)
      .reduce((sum, c) => (c.type === "orbit" ? sum + c.deltaPolarRad : sum), 0);
    // Half the image height at π per image height, less a little dead zone.
    expect(polarRad).toBeGreaterThan(70 * DEG);
    expect(polarRad).toBeLessThan(90 * DEG);
  });
});

describe("recordings without a swipe", () => {
  const swipeRecordings = new Set(["navigate-swipes.json", "navigate-swipe-and-back.json"]);
  const names = readdirSync(fileURLToPath(new URL("../../tests/fixtures/hands/", import.meta.url))).filter(
    (name) => name.endsWith(".json") && !swipeRecordings.has(name),
  );

  it.each(names)("%s does not change the Microstructure", (name) => {
    expect(galleryCommands(replayFixture(name))).toEqual([]);
  });
});
