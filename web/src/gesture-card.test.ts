/// <reference types="node" />
// The printed gesture card (public/gesture-card.html) as a reader sees it: a section per place
// a Gesture works, each with a row per Gesture.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// vitest runs from web/.
const card = new DOMParser().parseFromString(readFileSync(resolve("public/gesture-card.html"), "utf8"), "text/html");

/** The Gestures named in the card's section headed heading. */
function gesturesUnder(heading: string): string[] {
  const section = [...card.querySelectorAll("section")].find(
    (candidate) => candidate.querySelector("h2")?.textContent === heading,
  );
  return [...(section?.querySelectorAll("th") ?? [])].map((cell) => cell.textContent ?? "");
}

describe("the gesture card", () => {
  // The plan's Gesture table, by where each Gesture works.
  it.each([
    ["Import page", ["Swipe left or right", "Palm push toward the camera"]],
    [
      "Visualize page, in every Mode",
      [
        "V-sign, held",
        "Fist, held",
        "Fist, made twice quickly",
        "Both fists, held",
        "Shutter: beside a still open palm, a C or L of thumb and index, the index snapped down onto the thumb",
        "Thumbs left, moved slowly to your left",
      ],
    ],
    ["Navigate", ["One open palm, moved", "One open palm, turned about the wrist", "Two open palms, apart / together"]],
    [
      "Pick",
      [
        "Point",
        "Pinch",
        "Pinch and drag",
        "One open palm held still, pinch and drag with the other hand",
        "Little finger only, held",
        "Two open palms, apart / together (neither held still)",
      ],
    ],
    ["Slice", ["One open palm, raised / lowered", "One open palm, tilted"]],
  ])("lists the Gestures of %s", (heading, gestures) => {
    expect(gesturesUnder(heading)).toEqual(gestures);
  });

  it("no longer cycles the Mode with a V-sign, swipes in the viewer, snaps with a thumbs-up or changes page with a thumb held still", () => {
    const text = card.body.textContent ?? "";
    // A thumbs left goes back only as a thumb swipe; a thumbs right does nothing.
    expect(text.match(/thumbs (left|right)/gi)).toEqual(["Thumbs left"]);
    expect(text).toContain("Thumbs left, moved slowly to your left");
    expect(text).not.toContain("Both pages");
    expect(text).not.toContain("Next Mode: Navigate → Pick");
    expect(text).not.toMatch(/sweep of an open palm/i);
    expect(text).not.toMatch(/thumbs.up/i);
  });

  it("chooses the Mode on the Mode carousel, not a wheel", () => {
    const text = card.body.textContent ?? "";
    expect(text).toContain("Open the Mode carousel");
    expect(text).not.toMatch(/wheel/i);
  });

  it("lists the keys for Full reset and rehearsal recording", () => {
    const keys = [...card.querySelectorAll(".keys tr")].map((row) => row.textContent?.replace(/\s+/g, " ").trim());
    expect(keys).toContain("R Full reset");
    expect(keys).toContain("K / M Rehearsal: record your hands / mark a misfire");
  });
});
