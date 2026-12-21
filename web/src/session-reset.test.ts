// @vitest-environment node
/// <reference types="node" />
// Session seam: a Full reset from both fists held, the R key, or a Command, and the Camera reset
// it must not be confused with. Recorded hand frames are replayed; the Commands and the view come out.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseRecording, replay, type ReplayStep } from "./rehearsal";
import { createSession, type Session, type ViewState } from "./session";

function replayFixture(name: string, session: Session): ReplayStep[] {
  const path = fileURLToPath(new URL(`../../tests/fixtures/hands/${name}`, import.meta.url));
  return replay(parseRecording(readFileSync(path, "utf8")), session);
}

/** A Session whose view has moved away from how it opened in every way a Full reset undoes. */
function sessionAwayFromOpened(): Session {
  const session = createSession({ grainAt: () => 7, radiusUm: () => 10 });
  session.showNewMicrostructure();
  // Orbit and zoom the camera.
  session.handleMouse({ kind: "pointerDown", xPx: 0, yPx: 0 });
  session.handleMouse({ kind: "pointerMove", xPx: 150, yPx: 60, at: { xRel: 0.5, yRel: 0.5 } });
  session.handleMouse({ kind: "pointerUp" });
  session.handleMouse({ kind: "wheel", deltaYPx: 200 });
  // In Pick: select Grain 7, pull it out and Explode.
  session.handleKey({ key: "v" });
  session.handleMouse({ kind: "pointerMove", xPx: 10, yPx: 10, at: { xRel: 0.5, yRel: 0.5 } });
  session.handleMouse({ kind: "pointerDown", xPx: 10, yPx: 10 });
  session.handleMouse({ kind: "pointerUp" });
  session.handleKey({ key: "p" });
  session.handleKey({ key: "e" });
  // In Slice: move the Slice plane.
  session.handleKey({ key: "v" });
  session.handleKey({ key: "ArrowUp" });
  session.tick(10);
  return session;
}

/** The parts of a view a Full reset puts back. */
function resettable(view: ViewState) {
  const round = (value: number) => Math.round(value * 1e6) / 1e6;
  return {
    mode: view.mode,
    camera: {
      azimuthRad: round(view.camera.azimuthRad),
      polarRad: round(view.camera.polarRad),
      distanceRel: round(view.camera.distanceRel),
    },
    cursor: view.cursor,
    highlightedGrainId: view.highlightedGrainId,
    selectedGrainId: view.selectedGrainId,
    explodeAmount: view.explodeAmount,
    pullOutOffsetUm: view.pullOutOffsetUm,
    easedExplodeAmount: round(view.easedExplodeAmount),
    easedPullOutOffsetUm: view.easedPullOutOffsetUm.map(round),
    slicePlane: view.slicePlane,
  };
}

function freshlyOpenedView(): ReturnType<typeof resettable> {
  const session = createSession();
  session.showNewMicrostructure();
  return resettable(session.view);
}

describe("both fists held", () => {
  it("do a Full reset after about 1 s: the view is as freshly opened", () => {
    const session = sessionAwayFromOpened();
    expect(resettable(session.view)).not.toEqual(freshlyOpenedView());

    // full-reset-both-fists-hold.json: both hands make a fist at 500 ms and hold it to 2000 ms.
    const steps = replayFixture("full-reset-both-fists-hold.json", session);
    const resets = steps.filter(({ commands }) => commands.some(({ type }) => type === "fullReset"));

    expect(resets).toHaveLength(1);
    expect(resets[0]?.timeMs).toBeGreaterThanOrEqual(1400);
    expect(resets[0]?.timeMs).toBeLessThan(1900);
    session.tick(10);
    expect(resettable(session.view)).toEqual(freshlyOpenedView());
  });

  it("fill a progress from 0 to 1 while held, and empty it once let go", () => {
    const steps = replayFixture("full-reset-both-fists-hold.json", createSession());
    const progressAt = (timeMs: number) => steps.find((step) => step.timeMs >= timeMs)?.view.fullResetProgress;
    const resetMs = steps.find(({ commands }) => commands.some(({ type }) => type === "fullReset"))?.timeMs ?? 0;

    expect(progressAt(0)).toBe(0);
    const filling = steps.filter(({ timeMs }) => timeMs <= resetMs).map(({ view }) => view.fullResetProgress);
    expect(filling).toEqual([...filling].sort((a, b) => a - b));
    expect(progressAt(resetMs - 500)).toBeGreaterThan(0.3);
    expect(progressAt(resetMs - 500)).toBeLessThan(0.7);
    expect(progressAt(resetMs)).toBe(1);
    expect(steps.at(-1)?.view.fullResetProgress).toBe(0);
  });

  it("are cancelled by opening a hand before the ring fills: nothing resets", () => {
    const session = sessionAwayFromOpened();
    const before = resettable(session.view);

    // full-reset-cancelled.json: both fists from 500 ms; the first hand opens at 1100 ms.
    const steps = replayFixture("full-reset-cancelled.json", session);

    expect(steps.flatMap(({ commands }) => commands).map(({ type }) => type)).not.toContain("fullReset");
    expect(Math.max(...steps.map(({ view }) => view.fullResetProgress))).toBeGreaterThan(0);
    expect(steps.filter(({ timeMs }) => timeMs >= 1300).map(({ view }) => view.fullResetProgress)).toEqual(
      steps.filter(({ timeMs }) => timeMs >= 1300).map(() => 0),
    );
    session.tick(10);
    expect(resettable(session.view)).toEqual(before);
  });

  it("are not a fist and a thumbs-up held together", () => {
    // full-reset-fist-and-thumbs-up.json: one hand holds a fist, the other a thumbs-up, 500 to 2000 ms.
    const steps = replayFixture("full-reset-fist-and-thumbs-up.json", createSession());

    expect(steps.flatMap(({ commands }) => commands).map(({ type }) => type)).not.toContain("fullReset");
    expect(steps.every(({ view }) => view.fullResetProgress === 0)).toBe(true);
  });
});

describe("a double fist from one hand", () => {
  it("still resets only the camera", () => {
    const session = sessionAwayFromOpened();
    // To Pick, where the open palm before the fists moves nothing.
    session.handleKey({ key: "v" });
    session.handleKey({ key: "v" });
    session.handleKey({ key: "e" });
    session.tick(10);
    const before = resettable(session.view);

    // navigate-double-fist.json: one hand makes a fist twice within 700 ms.
    const steps = replayFixture("navigate-double-fist.json", session);
    const types = steps.flatMap(({ commands }) => commands).map(({ type }) => type);

    expect(types).toContain("resetCamera");
    expect(types).not.toContain("fullReset");
    expect({ ...resettable(session.view), camera: null }).toEqual({ ...before, camera: null });
  });
});

describe("the R key", () => {
  it("does a Full reset", () => {
    const session = sessionAwayFromOpened();

    const commands = session.handleKey({ key: "r" });
    session.tick(10);

    expect(commands).toEqual([{ type: "fullReset" }]);
    expect(resettable(session.view)).toEqual(freshlyOpenedView());
  });

  it("lifts a freeze, as opening a Microstructure does", () => {
    const session = sessionAwayFromOpened();
    session.handleKey({ key: "f" });
    expect(session.view.frozen).toBe(true);

    session.handleKey({ key: "r" });

    expect(session.view.frozen).toBe(false);
  });

  it("keeps the colour mode", () => {
    const session = sessionAwayFromOpened();
    session.handleKey({ key: "c" });
    const colourMode = session.view.colourMode;

    session.handleKey({ key: "r" });

    expect(session.view.colourMode).toBe(colourMode);
  });
});
