// Only the tracker adapter touches the webcam and MediaPipe; everything else sees hand frames.
import { describe, expect, it } from "vitest";

/** The text of every app source file (not tests), by path. */
const sources = import.meta.glob<string>(["./**/*.ts", "!./**/*.test.ts"], {
  query: "?raw",
  import: "default",
  eager: true,
});
const WEBCAM_OR_MEDIAPIPE = /@mediapipe\/|getUserMedia|mediaDevices/;

describe("the tracker adapter", () => {
  it("is the only source file that imports MediaPipe or opens the webcam", () => {
    const touching = Object.entries(sources)
      .filter(([, text]) => WEBCAM_OR_MEDIAPIPE.test(text))
      .map(([path]) => path);

    expect(touching).toEqual(["./tracker.ts"]);
  });
});

describe("the hand model", () => {
  it("ships with the app, so hands are tracked offline in the desktop app", () => {
    const fromTheInternet = Object.entries(sources)
      .filter(([, text]) => /https?:\/\/[^"'`\s]*\.task\b/.test(text))
      .map(([path]) => path);

    expect(fromTheInternet).toEqual([]);
    expect(sources["./tracker.ts"]).toMatch(/from "\.\.\/models\/hand_landmarker\.task\?url"/);
  });
});
