// @vitest-environment node
/// <reference types="node" />
// Session seam: multi-Pick. Recorded hand frames, or mouse input, are replayed in Pick Mode; the
// Selected Grains, their Pull-outs and the Commands come out. Ray-casting into the scene is the
// GPU boundary, so the Session is given a fake that finds a Grain at the right of the view, a
// different one every twentieth of the view's height.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseRecording, replay, type ReplayStep } from "./rehearsal";
import { createSession, type Command, type Session, type ViewPoint, type ViewState } from "./session";

/** The radius of the fake Microstructure's bounding sphere. */
const RADIUS_UM = 50;

function grainAt({ xRel, yRel }: ViewPoint): number | null {
  return xRel >= 0.7 ? Math.round(yRel * 20) : null;
}

function sessionInPick(): Session {
  const session = createSession({ grainAt, radiusUm: () => RADIUS_UM });
  session.run({ type: "nextMode" });
  return session;
}

function replayFixture(name: string, session: Session = sessionInPick()): ReplayStep[] {
  const path = fileURLToPath(new URL(`../../tests/fixtures/hands/${name}`, import.meta.url));
  return replay(parseRecording(readFileSync(path, "utf8")), session);
}

function typesOf(steps: ReplayStep[]): Set<Command["type"]> {
  return new Set(steps.flatMap(({ commands }) => commands.map(({ type }) => type)));
}

/** The Selected Grains of view in the order they were added, the last one last. */
function selection(view: ViewState): { grainId: number; pullOutOffsetUm: [number, number, number] }[] {
  const last =
    view.selectedGrainId === null ? [] : [{ grainId: view.selectedGrainId, pullOutOffsetUm: view.pullOutOffsetUm }];
  return [...view.earlierSelectedGrains.map(({ grainId, pullOutOffsetUm }) => ({ grainId, pullOutOffsetUm })), ...last];
}

function length(v: readonly number[]): number {
  return Math.hypot(...v);
}

describe("a pinch-and-drag while the other hand holds a still open palm", () => {
  // pick-multi-pick.json: the second hand holds a still open palm throughout; the first points
  // at a Grain, pinches it at 1300 ms, drags it up, opens and moves down, three times, each pick
  // a tenth of the view higher than the last.
  const steps = replayFixture("pick-multi-pick.json");
  const last = steps.at(-1)?.view;

  it("adds each Grain dragged to the Selected Grains, three in all", () => {
    const grains = last === undefined ? [] : selection(last);

    expect(grains.map(({ grainId }) => grainId)).toHaveLength(3);
    expect(new Set(grains.map(({ grainId }) => grainId)).size).toBe(3);
  });

  it("leaves each where it was let go", () => {
    const grains = last === undefined ? [] : selection(last);

    for (const { grainId, pullOutOffsetUm } of grains) {
      // Each was dragged up by a fifth of the image height: a good part of the radius.
      expect(length(pullOutOffsetUm)).toBeGreaterThan(0.3 * RADIUS_UM);
      // Where it was when its pinch was let go, the frame the hand opened.
      const letGo = steps.filter(({ view }) => view.selectedGrainId === grainId).at(-1);
      expect(letGo?.view.pullOutOffsetUm).toEqual(pullOutOffsetUm);
    }
  });

  it("never Explodes, though the open hand moves beside the still palm", () => {
    expect(typesOf(steps).has("explode")).toBe(false);
  });
});

/** A Session in Pick with Grains 3, 4 and 5 selected in turn, pulled out to x = 10, 20 and 30 µm. */
function threePulledOut(): Session {
  const session = sessionInPick();
  for (const grainId of [3, 4, 5]) {
    session.run({ type: "addGrain", grainId });
    session.run({ type: "pullOut", offsetUm: [grainId * 10 - 20, 0, 0] });
  }
  session.tick(2);
  return session;
}

describe("a plain pinch-and-drag, with no still palm", () => {
  it("replaces the Selected Grains with the Grain pinched, and the group eases back", () => {
    const session = threePulledOut();
    // pick-pinch-and-drag.json: one hand points at the Grain at the right of the view, pinches it
    // at 1300 ms, drags it up and lets go.
    const steps = replayFixture("pick-pinch-and-drag.json", session);
    const pinched = steps.find(({ commands }) => commands.some(({ type }) => type === "selectGrain"));

    expect(selection(session.view).map(({ grainId }) => grainId)).toEqual([pinched?.view.selectedGrainId]);
    expect(pinched?.view.grainsPuttingBack.map(({ grainId }) => grainId).sort()).toEqual([3, 4, 5]);
    // Eased back, not snapped: shown where they were when the pinch came.
    expect(pinched?.view.grainsPuttingBack.find(({ grainId }) => grainId === 5)?.easedPullOutOffsetUm[0]).toBeGreaterThan(5);
    session.tick(2);
    expect(session.view.grainsPuttingBack).toEqual([]);
  });

  it("is a plain pinch when the other hand's open palm is moving: the near-miss", () => {
    const session = threePulledOut();
    // pick-pinch-drag-moving-palm.json: as pick-pinch-and-drag.json, while the other hand is an
    // open palm waving up and down.
    replayFixture("pick-pinch-drag-moving-palm.json", session);

    expect(selection(session.view)).toHaveLength(1);
    expect(length(session.view.pullOutOffsetUm)).toBeGreaterThan(0.3 * RADIUS_UM);
  });
});

describe("a held little finger", () => {
  it("puts back only the last Selected Grain, one per hold", () => {
    const session = threePulledOut();
    // pose-little-finger.json: open palm to 400 ms, little finger held to 1000 ms, open palm after.
    replayFixture("pose-little-finger.json", session);

    expect(selection(session.view)).toEqual([
      { grainId: 3, pullOutOffsetUm: [10, 0, 0] },
      { grainId: 4, pullOutOffsetUm: [20, 0, 0] },
    ]);
    expect(session.view.grainsPuttingBack.map(({ grainId }) => grainId)).toEqual([5]);
  });
});

describe("a Mode switch to Slice and back", () => {
  it("keeps the Selected Grains and where each was let go", () => {
    const session = threePulledOut();
    const before = selection(session.view);

    session.handleKey({ key: "v" });
    expect(session.view.mode).toBe("slice");
    session.handleKey({ key: "v" });
    session.handleKey({ key: "v" });
    session.tick(2);

    expect(session.view.mode).toBe("pick");
    expect(selection(session.view)).toEqual(before);
    expect(session.view.earlierSelectedGrains.map(({ easedPullOutOffsetUm }) => easedPullOutOffsetUm[0])).toEqual([
      expect.closeTo(10, 2),
      expect.closeTo(20, 2),
    ]);
  });
});

describe("two open hands, one of them a still palm", () => {
  it("never Explode, though the other moves away and back", () => {
    // pick-still-palm-and-moving-palm.json: one hand holds a still open palm; the other, open
    // too, moves away from it from 600 to 1100 ms and back from 1500 to 2000 ms.
    const steps = replayFixture("pick-still-palm-and-moving-palm.json");

    expect(typesOf(steps).has("explode")).toBe(false);
  });
});

describe("the mouse in Pick Mode", () => {
  /** Hover over the Grain at yRel, and press and release there, with Shift held or not. */
  function clickAt(session: Session, yRel: number, shift: boolean): Command[] {
    const yPx = yRel * 600;
    return [
      session.handleMouse({ kind: "pointerMove", xPx: 400, yPx, at: { xRel: 0.8, yRel } }),
      session.handleMouse({ kind: "pointerDown", xPx: 400, yPx, shift }),
      session.handleMouse({ kind: "pointerUp" }),
    ].flat();
  }

  it("adds the Grain under it to the Selected Grains with a Shift-click", () => {
    const session = sessionInPick();
    clickAt(session, 0.3, false);

    const added = clickAt(session, 0.5, true);

    expect(added).toContainEqual({ type: "addGrain", grainId: 10 });
    expect(selection(session.view).map(({ grainId }) => grainId)).toEqual([6, 10]);
  });

  it("replaces them with the Grain under it with a plain click", () => {
    const session = sessionInPick();
    clickAt(session, 0.3, false);
    clickAt(session, 0.5, true);

    const replaced = clickAt(session, 0.4, false);

    expect(replaced).toContainEqual({ type: "selectGrain", grainId: 8 });
    expect(selection(session.view).map(({ grainId }) => grainId)).toEqual([8]);
  });

  it("pulls the Grain added out with a drag that goes on from the Shift-press, without orbiting", () => {
    const session = sessionInPick();
    clickAt(session, 0.3, false);
    session.handleMouse({ kind: "pointerMove", xPx: 400, yPx: 300, at: { xRel: 0.8, yRel: 0.5 } });

    const drag = [
      session.handleMouse({ kind: "pointerDown", xPx: 400, yPx: 300, shift: true }),
      session.handleMouse({ kind: "pointerMove", xPx: 400, yPx: 200, at: { xRel: 0.8, yRel: 0.33 } }),
      session.handleMouse({ kind: "pointerUp" }),
    ].flat();

    expect(drag.map(({ type }) => type)).toEqual(["addGrain", "pullOut"]);
    // Up on the view: along the isometric camera's up direction, (-1, -1, 2) / √6.
    const [x, y, z] = session.view.pullOutOffsetUm;
    expect(z).toBeGreaterThan(0);
    expect(x).toBeCloseTo(y, 6);
    expect(x).toBeLessThan(0);
    expect(selection(session.view).map(({ grainId }) => grainId)).toEqual([6, 10]);
    expect(selection(session.view)[0]?.pullOutOffsetUm).toEqual([0, 0, 0]);
  });
});

describe("a Full reset", () => {
  it("deselects every Selected Grain and eases the whole group back into place", () => {
    const session = threePulledOut();

    session.run({ type: "fullReset" });

    expect(selection(session.view)).toEqual([]);
    expect(session.view.grainsPuttingBack.map(({ grainId }) => grainId).sort()).toEqual([3, 4, 5]);
    // Eased back, not snapped.
    expect(session.view.grainsPuttingBack.find(({ grainId }) => grainId === 5)?.easedPullOutOffsetUm[0]).toBeCloseTo(30, 2);
    session.tick(2);
    expect(session.view.grainsPuttingBack).toEqual([]);
  });
});
