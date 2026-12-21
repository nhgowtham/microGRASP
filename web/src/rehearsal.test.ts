// @vitest-environment node
/// <reference types="node" />
// Rehearsal recordings: hand frames are recorded to a file, and a file is read back for replay.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { HandFrame, TrackedHand } from "./hands";
import { createRecorder, parseRecording, RecordingError, replay } from "./rehearsal";
import { createSession } from "./session";

/** A hand of 21 landmarks spread along a line, so each landmark is distinct. */
function hand(x: number): TrackedHand {
  return {
    landmarks: Array.from({ length: 21 }, (_, i) => ({ x, y: 0.3 + i * 0.01, z: -0.001 * i })),
  };
}

describe("a rehearsal recording", () => {
  it("reads back the frames it recorded, timed from the first frame, and the misfire marks", () => {
    const recorder = createRecorder();
    const frames: HandFrame[] = [
      { timeMs: 5000, imageAspect: 16 / 9, hands: [hand(0.4)] },
      { timeMs: 5016.5, imageAspect: 16 / 9, hands: [hand(0.41), hand(0.8)] },
      { timeMs: 5033, imageAspect: 16 / 9, hands: [] },
    ];

    recorder.record(frames[0] as HandFrame);
    recorder.record(frames[1] as HandFrame);
    recorder.markMisfire();
    recorder.record(frames[2] as HandFrame);
    const recording = parseRecording(recorder.toFile());

    expect(recording.frames.map((frame) => frame.timeMs)).toEqual([0, 16.5, 33]);
    expect(recording.frames[1]?.imageAspect).toBeCloseTo(16 / 9, 4);
    expect(recording.frames[1]?.hands).toHaveLength(2);
    expect(recording.frames[1]?.hands[1]?.landmarks[20]).toEqual({ x: 0.8, y: 0.5, z: -0.02 });
    expect(recording.frames[2]?.hands).toEqual([]);
    expect(recording.misfires).toEqual([{ timeMs: 16.5 }]);
  });

  it("counts frames and misfire marks as they come in", () => {
    const recorder = createRecorder();

    recorder.record({ timeMs: 0, imageAspect: 1, hands: [] });
    recorder.markMisfire();
    recorder.markMisfire();

    expect(recorder.frameCount).toBe(1);
    expect(recorder.misfireCount).toBe(2);
  });

  it("is refused with a clear message when a newer microGRASP wrote it", () => {
    const text = JSON.stringify({ format: "micrograsp-hand-recording", version: 2, frames: [] });

    expect(() => parseRecording(text)).toThrow(RecordingError);
    expect(() => parseRecording(text)).toThrow(/version 2.*up to version 1/);
  });

  it("is refused when a hand does not have 21 landmarks", () => {
    const text = JSON.stringify({
      format: "micrograsp-hand-recording",
      version: 1,
      frames: [{ timeMs: 0, imageAspect: 1, hands: [[[0.5, 0.5, 0]]] }],
      misfires: [],
    });

    expect(() => parseRecording(text)).toThrow(/21 landmarks/);
  });
});

describe("replaying a committed recording through the Session", () => {
  const fixture = fileURLToPath(
    new URL("../../tests/fixtures/hands/synthetic-presenter-and-bystanders.json", import.meta.url),
  );
  const recording = parseRecording(readFileSync(fixture, "utf8"));

  it("keeps the presenter's hands and ignores distant and extra hands, frame by frame", () => {
    const steps = replay(recording, createSession());

    const handsAt = (frame: number) => {
      const hands = steps[frame]?.view.hands;
      return {
        presenter: hands?.presenter.length,
        ignored: hands?.ignored.map(({ reason }) => reason),
      };
    };
    expect(steps).toHaveLength(16);
    expect(handsAt(0)).toEqual({ presenter: 1, ignored: [] });
    expect(handsAt(5)).toEqual({ presenter: 1, ignored: ["tooSmall"] });
    expect(handsAt(10)).toEqual({ presenter: 2, ignored: ["extraHand"] });
    expect(handsAt(14)).toEqual({ presenter: 0, ignored: [] });
    expect(steps.map(({ timeMs }) => timeMs).slice(0, 3)).toEqual([0, 33.33, 66.67]);
    expect(recording.misfires).toEqual([{ timeMs: 233.33 }]);
  });

  it("recognises the presenter's open hand as an open palm once held, which then only orbits", () => {
    const steps = replay(recording, createSession());

    // The open hand appears at 0 ms; the Pose counts only after the dwell of about 150 ms.
    expect(steps[2]?.view.poses).toEqual([null]);
    expect(steps[9]?.view.poses).toEqual(["openPalm"]);
    // It moves right in the camera image, the presenter's left: the camera orbits right.
    const commands = steps.flatMap(({ commands }) => commands);
    expect(commands.length).toBeGreaterThan(0);
    expect(commands.every((c) => c.type === "orbit" && c.deltaAzimuthRad > 0)).toBe(true);
    expect(steps.some(({ view }) => view.frozen)).toBe(false);
  });

  it("gives the same Commands and view state every time", () => {
    const first = replay(recording, createSession());
    const second = replay(recording, createSession());

    expect(second).toEqual(first);
  });
});
