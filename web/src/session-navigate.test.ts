// @vitest-environment node
/// <reference types="node" />
// Session seam: recorded hand frames in Navigate Mode are replayed; the Commands and the camera
// come out.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseRecording, replay, type ReplayStep } from "./rehearsal";
import { createSession, type Command } from "./session";

function replayFixture(name: string): ReplayStep[] {
  const path = fileURLToPath(new URL(`../../tests/fixtures/hands/${name}`, import.meta.url));
  return replay(parseRecording(readFileSync(path, "utf8")), createSession());
}

/** The camera as shown at the first step at or after timeMs. */
function cameraAt(steps: ReplayStep[], timeMs: number) {
  const step = steps.find((s) => s.timeMs >= timeMs) ?? steps[steps.length - 1];
  if (step === undefined) {
    throw new Error("empty replay");
  }
  return step.view.camera;
}

/** The orbit Commands of the steps from fromMs up to toMs, summed. */
function orbitBetween(steps: ReplayStep[], fromMs: number, toMs: number) {
  const orbits = steps
    .filter(({ timeMs }) => timeMs >= fromMs && timeMs < toMs)
    .flatMap(({ commands }) => commands)
    .filter((c): c is Extract<Command, { type: "orbit" }> => c.type === "orbit");
  return {
    azimuthRad: orbits.reduce((sum, c) => sum + c.deltaAzimuthRad, 0),
    polarRad: orbits.reduce((sum, c) => sum + c.deltaPolarRad, 0),
  };
}

const DEG = Math.PI / 180;

describe("moving an open hand in Navigate", () => {
  // navigate-orbit.json: open palm from 100 ms; moved to the presenter's right by a third of
  // the image height from 600 to 1100 ms, held, moved up by a fifth of it from 1400 to 1800 ms.
  const steps = replayFixture("navigate-orbit.json");

  it("orbits the camera left when the hand moves to the presenter's right, like dragging right", () => {
    const right = orbitBetween(steps, 600, 1400);

    // Like a mouse drag to the right: the Microstructure turns right, the camera goes left.
    expect(right.azimuthRad).toBeLessThan(-30 * DEG);
    expect(right.azimuthRad).toBeGreaterThan(-150 * DEG);
    expect(Math.abs(right.polarRad)).toBeLessThan(3 * DEG);
  });

  it("orbits the camera down when the hand moves up, like dragging up", () => {
    const up = orbitBetween(steps, 1400, 2200);

    expect(up.polarRad).toBeGreaterThan(20 * DEG);
    expect(up.polarRad).toBeLessThan(90 * DEG);
    expect(Math.abs(up.azimuthRad)).toBeLessThan(3 * DEG);
  });

  it("does not move the camera before the open palm is held or while it is held still", () => {
    expect(orbitBetween(steps, 0, 600)).toEqual({ azimuthRad: 0, polarRad: 0 });
  });

  it("eases the camera after the Commands: it lags during the move and catches up after", () => {
    const start = cameraAt(steps, 0).azimuthRad;
    const sentByMidway = orbitBetween(steps, 0, 850).azimuthRad;
    const sentByEnd = orbitBetween(steps, 0, 1400).azimuthRad;

    // The camera turns towards negative azimuths, so lagging behind means staying above.
    expect(cameraAt(steps, 850).azimuthRad - start).toBeGreaterThan(sentByMidway + 2 * DEG);
    expect(cameraAt(steps, 1400).azimuthRad - start).toBeCloseTo(sentByEnd, 1);
  });
});

describe("an open hand held still in Navigate, with tremor and sway", () => {
  // navigate-tremor.json: an open palm from 100 to 2600 ms, held still with four times the
  // usual tremor on top of a slow sway of about a hundredth of the image width.
  const steps = replayFixture("navigate-tremor.json");

  it("does not move the camera noticeably", () => {
    const start = cameraAt(steps, 0);
    const moved = steps.map(({ view }) => ({
      azimuthRad: Math.abs(view.camera.azimuthRad - start.azimuthRad),
      polarRad: Math.abs(view.camera.polarRad - start.polarRad),
      distanceRel: Math.abs(view.camera.distanceRel - start.distanceRel),
    }));

    expect(steps.some(({ view }) => view.poses[0] === "openPalm")).toBe(true);
    expect(Math.max(...moved.map((m) => m.azimuthRad))).toBeLessThan(0.5 * DEG);
    expect(Math.max(...moved.map((m) => m.polarRad))).toBeLessThan(0.5 * DEG);
    expect(Math.max(...moved.map((m) => m.distanceRel))).toBeLessThan(0.01);
  });
});

describe("twisting an open hand in Navigate", () => {
  // navigate-spin.json: an open palm from 100 ms, twisted about the wrist by 60° clockwise as
  // the presenter sees it from 600 to 1100 ms, held, and twisted back from 1500 to 2000 ms.
  const steps = replayFixture("navigate-spin.json");

  it("keeps the open palm held all through the twist", () => {
    const held = steps.filter(({ timeMs }) => timeMs >= 300).map(({ view }) => view.poses[0]);
    expect(new Set(held)).toEqual(new Set(["openPalm"]));
  });

  it("spins the camera about the vertical axis: clockwise turns the Microstructure right", () => {
    const twist = orbitBetween(steps, 600, 1500);

    // Clockwise turns it the way moving the hand right does: the camera goes left.
    expect(twist.azimuthRad).toBeLessThan(-45 * DEG);
    expect(twist.azimuthRad).toBeGreaterThan(-240 * DEG);
    expect(Math.abs(twist.polarRad)).toBeLessThan(2 * DEG);
  });

  it("spins back when the hand twists back", () => {
    const there = orbitBetween(steps, 600, 1500).azimuthRad;
    const back = orbitBetween(steps, 1500, 2400).azimuthRad;

    expect(back).toBeGreaterThan(0);
    expect(back).toBeCloseTo(-there, 1);
  });
});

describe("two open hands in Navigate", () => {
  // navigate-zoom.json: two open palms from 100 ms, a third of the image width apart; spread
  // apart by a quarter of the image height in all from 600 to 1100 ms, held, and brought back
  // together from 1500 to 2000 ms, then held to 2600 ms.
  const steps = replayFixture("navigate-zoom.json");

  /** The zoom Commands of the steps from fromMs up to toMs, multiplied together. */
  function zoomBetween(fromMs: number, toMs: number): number {
    return steps
      .filter(({ timeMs }) => timeMs >= fromMs && timeMs < toMs)
      .flatMap(({ commands }) => commands)
      .reduce((factor, c) => (c.type === "zoom" ? factor * c.factor : factor), 1);
  }

  it("holds an open palm in each hand", () => {
    expect(steps.find(({ timeMs }) => timeMs >= 500)?.view.poses).toEqual(["openPalm", "openPalm"]);
  });

  it("zooms in as they spread apart, moving the camera closer", () => {
    const spread = zoomBetween(600, 1500);

    expect(spread).toBeLessThan(0.8);
    expect(spread).toBeGreaterThan(0.3);
    expect(cameraAt(steps, 1500).distanceRel).toBeLessThan(cameraAt(steps, 600).distanceRel * 0.8);
  });

  it("zooms back out as they close again", () => {
    const close = zoomBetween(1500, 2700);

    expect(close).toBeCloseTo(1 / zoomBetween(600, 1500), 1);
    expect(cameraAt(steps, 2700).distanceRel).toBeCloseTo(cameraAt(steps, 600).distanceRel, 1);
  });

  it("does not zoom while both hands are held still, before they spread", () => {
    expect(zoomBetween(0, 600)).toBe(1);
  });

  it("does not orbit while zooming", () => {
    expect(steps.flatMap(({ commands }) => commands).some((c) => c.type === "orbit")).toBe(false);
  });
});

describe("a double fist", () => {
  const ISOMETRIC = { azimuthRad: Math.PI / 4, polarRad: Math.acos(1 / Math.sqrt(3)), distanceRel: 3 };

  it("resets the camera to isometric: one hand making a fist twice within 700 ms", () => {
    // navigate-double-fist.json: an open palm orbits the camera from 600 to 1100 ms; fists from
    // 1400 to 1700 ms and from 1950 to 2300 ms; open palm to 2900 ms.
    const steps = replayFixture("navigate-double-fist.json");
    const commands = steps.flatMap(({ timeMs, commands }) => commands.map(({ type }) => ({ timeMs, type })));

    expect(commands.filter(({ type }) => type !== "orbit").map(({ type }) => type)).toEqual([
      "freeze",
      "unfreeze",
      "freeze",
      "resetCamera",
      "unfreeze",
    ]);
    const reset = commands.find(({ type }) => type === "resetCamera");
    expect(reset?.timeMs).toBeGreaterThanOrEqual(2100);
    expect(reset?.timeMs).toBeLessThan(2250);
    // Before the reset the camera had been orbited away; after it, it eases back to isometric.
    expect(Math.abs(cameraAt(steps, 1900).azimuthRad - ISOMETRIC.azimuthRad)).toBeGreaterThan(20 * DEG);
    const end = cameraAt(steps, Infinity);
    expect(end.azimuthRad).toBeCloseTo(ISOMETRIC.azimuthRad, 2);
    expect(end.polarRad).toBeCloseTo(ISOMETRIC.polarRad, 2);
    expect(end.distanceRel).toBeCloseTo(ISOMETRIC.distanceRel, 2);
  });

  it("is not two fists more than 700 ms apart", () => {
    // navigate-two-slow-fists.json: as navigate-double-fist.json, with 600 ms of open palm
    // between the fists, so they start 900 ms apart.
    const steps = replayFixture("navigate-two-slow-fists.json");
    const types = steps.flatMap(({ commands }) => commands.map(({ type }) => type));

    expect(types.filter((type) => type !== "orbit")).toEqual(["freeze", "unfreeze", "freeze", "unfreeze"]);
  });

  it("is not a fist from each of two hands, however close together", () => {
    // fists-from-two-hands.json: one hand makes a fist from 600 to 900 ms, the other from 1250
    // to 1600 ms.
    const steps = replayFixture("fists-from-two-hands.json");
    const types = steps.flatMap(({ commands }) => commands.map(({ type }) => type));

    expect(types.filter((type) => type !== "orbit" && type !== "zoom")).toEqual([
      "freeze",
      "unfreeze",
      "freeze",
      "unfreeze",
    ]);
  });
});

describe("an open hand changing to another Pose in Navigate", () => {
  it.each(["pose-thumbs-up.json", "pose-fist.json", "pose-point.json", "pose-pinch.json", "pose-v-sign.json"])(
    "does not orbit, spin or zoom the camera as it changes: %s",
    (name) => {
      // An open palm held still, another Pose from 400 to 1000 ms, then an open palm again. A
      // thumbs-up turns the whole hand about the wrist, which must not read as a twist.
      const steps = replayFixture(name);

      const moves = steps.flatMap(({ commands }) => commands).filter((c) => c.type === "orbit" || c.type === "zoom");
      expect(moves).toEqual([]);
    },
  );
});
