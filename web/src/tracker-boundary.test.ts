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
