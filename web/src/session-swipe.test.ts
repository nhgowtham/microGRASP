// @vitest-environment node
/// <reference types="node" />
// Session seam: recorded swipes are replayed on the Import page, where they move the carousel,
// and in Navigate Mode; the Gallery Commands and the view come out.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseRecording, replay, type ReplayStep } from "./rehearsal";
import { createSession, type Session } from "./session";

const DEG = Math.PI / 180;

/** A Session on the Import page, where swipes move the carousel. */
const importPage = (): Session => createSession({ grainAt: () => null, page: "import" });

function replayFixture(name: string, session: Session = importPage()): ReplayStep[] {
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

describe("swiping an open hand on the Import page", () => {
  // navigate-swipes.json: an open palm from 100 ms; swiped to the presenter's right by half the
  // image height in about 167 ms from 600 ms, held, brought back slowly over a second from
  // 1467 ms, held, and swiped to the presenter's left from 2867 ms, then held to 3700 ms.
  const steps = replayFixture("navigate-swipes.json");

  it("moves to the next Microstructure on a swipe to the presenter's right, and back on one to their left", () => {
    expect(galleryCommands(steps)).toEqual(["nextMicrostructure", "previousMicrostructure"]);
  });

});

describe("swiping an open hand in Navigate", () => {
  it("keeps the camera where it was: the swipe does not orbit it", () => {
    const steps = replayFixture("navigate-swipes.json", createSession());
    /** The camera as shown at the first step at or after timeMs, once it has settled. */
    const cameraAt = (timeMs: number) => steps.find((s) => s.timeMs >= timeMs)?.view.camera;
    const before = cameraAt(590);
    const after = cameraAt(1450);

    expect(Math.abs((after?.azimuthRad ?? NaN) - (before?.azimuthRad ?? NaN))).toBeLessThan(1 * DEG);
    expect(Math.abs((after?.polarRad ?? NaN) - (before?.polarRad ?? NaN))).toBeLessThan(1 * DEG);
  });
});

describe("sweeping an open hand slowly", () => {
  // navigate-slow-sweeps.json: the sweeps of navigate-swipes.json, each made over a second.
  it("does not move the carousel", () => {
    expect(galleryCommands(replayFixture("navigate-slow-sweeps.json"))).toEqual([]);
  });

  it("orbits the camera instead in Navigate", () => {
    const orbitedRad = replayFixture("navigate-slow-sweeps.json", createSession())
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

describe("a brisk move up of an open hand", () => {
  // navigate-brisk-move-up.json: moved up by half the image height in about 167 ms from 600 ms.
  it("is not a swipe", () => {
    expect(galleryCommands(replayFixture("navigate-brisk-move-up.json"))).toEqual([]);
  });

  it("still orbits the camera all the way in Navigate, once the hand slows down", () => {
    const polarRad = replayFixture("navigate-brisk-move-up.json", createSession())
      .flatMap(({ commands }) => commands)
      .reduce((sum, c) => (c.type === "orbit" ? sum + c.deltaPolarRad : sum), 0);
    // Half the image height at π per image height, less a little dead zone.
    expect(polarRad).toBeGreaterThan(70 * DEG);
    expect(polarRad).toBeLessThan(90 * DEG);
  });
});

describe("recordings without a swipe", () => {
  const swipeRecordings = new Set([
    "navigate-swipes.json",
    "navigate-swipe-and-back.json",
    "import-swipe-then-lower-arm.json",
  ]);
  const names = readdirSync(fileURLToPath(new URL("../../tests/fixtures/hands/", import.meta.url))).filter(
    (name) => name.endsWith(".json") && !swipeRecordings.has(name),
  );

  it.each(names)("%s does not move the carousel", (name) => {
    expect(galleryCommands(replayFixture(name))).toEqual([]);
  });
});
