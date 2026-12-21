// @vitest-environment node
/// <reference types="node" />
// Session seam: keys and recorded hands go in on the Import page or the Visualize page; the
// Commands and the view come out.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseRecording, replay, type ReplayStep } from "./rehearsal";
import { createSession, type Session } from "./session";

function replayFixture(name: string, session: Session): ReplayStep[] {
  const path = fileURLToPath(new URL(`../../tests/fixtures/hands/${name}`, import.meta.url));
  return replay(parseRecording(readFileSync(path, "utf8")), session);
}

const commandTypes = (steps: ReplayStep[]): string[] =>
  steps.flatMap(({ commands }) => commands).map(({ type }) => type);

describe("a Session on the Import page", () => {
  it("moves the carousel with the arrow keys and opens the centred Microstructure with Enter", () => {
    const session = createSession({ grainAt: () => null, page: "import" });

    expect(session.view.page).toBe("import");
    expect(session.handleKey({ key: "ArrowRight" })).toEqual([{ type: "nextMicrostructure" }]);
    expect(session.handleKey({ key: "ArrowLeft" })).toEqual([{ type: "previousMicrostructure" }]);
    expect(session.handleKey({ key: "Enter" })).toEqual([{ type: "openMicrostructure" }]);
    expect(session.view.page).toBe("visualize");
  });

  it("opens nothing, and leaves the last Microstructure's view as it was, while the centred card cannot be opened", () => {
    let centredCanOpen = true;
    const session = createSession({ grainAt: () => null, page: "import", canOpen: () => centredCanOpen });
    session.handleKey({ key: "Enter" });
    session.run({ type: "selectGrain", grainId: 7 });
    session.handleKey({ key: "Escape" });
    centredCanOpen = false;

    const enter = session.handleKey({ key: "Enter" });
    session.run({ type: "openMicrostructure" });
    const push = replayFixture("import-palm-push.json", session);

    expect([...enter, ...commandTypes(push)]).toEqual([]);
    expect(session.view.page).toBe("import");
    expect(session.view.selectedGrainId).toBe(7);
  });

  it("stays on the Import page for a thumbs right, though a Microstructure has been opened", () => {
    // pose-thumbs-right.json: an open palm from 100 ms, a thumbs right from 400 to 1000 ms.
    const session = createSession();
    session.handleKey({ key: "Escape" });

    const steps = replayFixture("pose-thumbs-right.json", session);

    expect(commandTypes(steps)).toEqual([]);
    expect(session.view.page).toBe("import");
  });

  it("does nothing for a thumbs left, with no page before it", () => {
    const session = createSession();
    session.handleKey({ key: "Escape" });

    expect(commandTypes(replayFixture("pose-thumbs-left.json", session))).toEqual([]);
  });

  it("ignores the Visualize page's keys, so they cannot change a view nobody sees", () => {
    const session = createSession({ grainAt: () => null, page: "import" });

    for (const key of ["c", "v", "f", "e", "i", "r", "t", "ArrowUp", "Escape"]) {
      expect(session.handleKey({ key })).toEqual([]);
    }
    expect(session.view).toMatchObject({ page: "import", mode: "navigate", colourMode: "ipfZ", frozen: false });
  });

  it("moves the carousel with swipes of an open hand", () => {
    // navigate-swipes.json: a swipe to the presenter's right from 600 ms, one to their left from 2867 ms.
    const steps = replayFixture("navigate-swipes.json", createSession({ grainAt: () => null, page: "import" }));

    expect(commandTypes(steps)).toEqual(["nextMicrostructure", "previousMicrostructure"]);
  });

  it("opens the centred Microstructure with a palm push, once", () => {
    // import-palm-push.json: an open palm from 100 ms, pushed toward the camera from 600 to 833 ms.
    const steps = replayFixture("import-palm-push.json", createSession({ grainAt: () => null, page: "import" }));

    const opened = steps.filter(({ commands }) => commands.some(({ type }) => type === "openMicrostructure"));
    // The palm held on toward the camera does not then move the view it opened.
    expect(commandTypes(steps)).toEqual(["openMicrostructure"]);
    expect(opened[0]?.timeMs).toBeGreaterThanOrEqual(600);
    expect(opened[0]?.timeMs).toBeLessThan(900);
    expect(steps.at(-1)?.view.page).toBe("visualize");
  });

  it("does not move the view it opened with the pushing palm as it withdraws, but a new open palm does", () => {
    // import-palm-push-then-withdraw.json: a push from 600 to 833 ms; the palm then shrinks back
    // and drifts away until it leaves at 1967 ms; a new open palm comes in at 2300 ms and moves
    // from 2800 ms.
    const steps = replayFixture(
      "import-palm-push-then-withdraw.json",
      createSession({ grainAt: () => null, page: "import" }),
    );

    const typesBetween = (fromMs: number, toMs: number) =>
      commandTypes(steps.filter(({ timeMs }) => timeMs >= fromMs && timeMs < toMs));
    expect(typesBetween(0, 2000)).toEqual(["openMicrostructure"]);
    expect(typesBetween(2000, Infinity)).toContain("orbit");
  });

  it.each([
    // An open palm drifting toward the camera over 1.5 s, as much as a push but slowly.
    ["import-slow-approach.json", []],
    // A swipe, then the arm dropping out of the picture, looking larger as it swings nearer.
    ["import-swipe-then-lower-arm.json", ["nextMicrostructure"]],
  ])("does not open for a near-miss: %s", (name, expected) => {
    const steps = replayFixture(name, createSession({ grainAt: () => null, page: "import" }));

    expect(commandTypes(steps)).toEqual(expected);
  });

  it("opens no Mode carousel and changes no Mode for a held V-sign", () => {
    const steps = replayFixture("mode-carousel-choose.json", createSession({ grainAt: () => null, page: "import" }));

    expect(commandTypes(steps)).toEqual([]);
    expect(steps.every(({ view }) => view.modeCarousel === null && view.mode === "navigate")).toBe(true);
  });

  it("fills no Full reset ring for both fists held", () => {
    const steps = replayFixture(
      "full-reset-both-fists-hold.json",
      createSession({ grainAt: () => null, page: "import" }),
    );

    expect(commandTypes(steps)).toEqual([]);
    expect(steps.every(({ view }) => view.fullResetProgress === 0)).toBe(true);
  });

  it("drops a Mode carousel or Full reset ring left open on the Visualize page", () => {
    const session = createSession();
    const path = fileURLToPath(new URL("../../tests/fixtures/hands/full-reset-both-fists-hold.json", import.meta.url));
    const recording = parseRecording(readFileSync(path, "utf8"));
    const frames = recording.frames;
    replay({ ...recording, frames: frames.slice(0, Math.floor(frames.length / 2)) }, session);
    expect(session.view.fullResetProgress).toBeGreaterThan(0);

    session.handleKey({ key: "Escape" });

    expect(session.view.fullResetProgress).toBe(0);
    expect(session.view.modeCarousel).toBeNull();
  });

  it("does not let a Mode carousel left open on the Visualize page choose a Mode once reopened", () => {
    // mode-carousel-choose.json: a V-sign from 400 ms, slid from Navigate to Slice from 1000 to 1200 ms,
    // and dropped at 1300 ms.
    const session = createSession();
    const path = fileURLToPath(new URL("../../tests/fixtures/hands/mode-carousel-choose.json", import.meta.url));
    const recording = parseRecording(readFileSync(path, "utf8"));
    const before = replay({ ...recording, frames: recording.frames.filter(({ timeMs }) => timeMs < 1250) }, session);
    expect(before.at(-1)?.view.modeCarousel?.centred).toBe("slice");

    session.handleKey({ key: "Escape" });
    session.handleKey({ key: "Enter" });
    const after = replay({ ...recording, frames: recording.frames.filter(({ timeMs }) => timeMs >= 1250) }, session);

    expect(commandTypes(after)).not.toContain("setMode");
    expect(session.view.mode).toBe("navigate");
  });

  it("does not orbit the hidden camera with a moving open palm", () => {
    const session = createSession({ grainAt: () => null, page: "import" });
    const before = structuredClone(session.view.camera);

    const steps = replayFixture("navigate-orbit.json", session);

    expect(commandTypes(steps)).toEqual([]);
    expect(steps.at(-1)?.view.camera).toEqual(before);
  });
});

describe("a Session on the Visualize page", () => {
  it.each(["navigate", "pick", "slice"] as const)("stays on the Visualize page for a thumbs left in %s Mode", (mode) => {
    // pose-thumbs-left.json: an open palm from 100 ms, a thumbs left from 400 to 1000 ms.
    const session = createSession();
    session.run({ type: "setMode", mode });

    const steps = replayFixture("pose-thumbs-left.json", session);

    expect(commandTypes(steps)).toEqual([]);
    expect(session.view.page).toBe("visualize");
  });

  it.each(["navigate", "pick", "slice"] as const)(
    "goes back to the Import page for a thumb swipe left in %s Mode, and moves nothing",
    (mode) => {
      // thumb-swipe-back.json: an open palm from 100 ms, a thumbs left from 400 ms, held still to
      // 700 ms, moved 0.3 image heights to the presenter's left over 700 ms, held to 1700 ms.
      const session = createSession();
      session.run({ type: "setMode", mode });

      const steps = replayFixture("thumb-swipe-back.json", session);

      expect(commandTypes(steps)).toEqual(["pageBack"]);
      expect(session.view.page).toBe("import");
    },
  );

  it.each(["thumb-swipe-held-still.json", "thumb-swipe-right.json", "thumb-swipe-too-short.json"])(
    "stays on the Visualize page, moving nothing, for a thumbs left that does not swipe left far enough (%s)",
    (name) => {
      // As thumb-swipe-back.json, with the thumbs left held still, moved 0.3 image heights to the
      // presenter's right, or moved only 0.08 image heights to their left.
      const session = createSession();

      const steps = replayFixture(name, session);

      expect(steps.some(({ view }) => view.poses.includes("thumbsLeft"))).toBe(true);
      expect(commandTypes(steps)).toEqual([]);
      expect(session.view.page).toBe("visualize");
    },
  );

  it("goes back for a thumb swipe left during which the tracker loses the hand for two frames", () => {
    // thumb-swipe-with-dropout.json: as thumb-swipe-back.json, with no hand for two frames half-way.
    const session = createSession();

    const steps = replayFixture("thumb-swipe-with-dropout.json", session);

    expect(commandTypes(steps)).toEqual(["pageBack"]);
  });

  it("does not go back when the tracked wrist of a thumbs left held still jumps sideways in one frame", () => {
    // thumb-swipe-tracker-jump.json: a thumbs left from 400 ms, whose wrist jumps 0.18 image
    // heights to the presenter's left at 900 ms and stays there to 1733 ms.
    const session = createSession();

    const steps = replayFixture("thumb-swipe-tracker-jump.json", session);

    expect(steps.some(({ view }) => view.poses.includes("thumbsLeft"))).toBe(true);
    expect(commandTypes(steps)).not.toContain("pageBack");
  });

  it.each(["navigate", "pick"] as const)(
    "does not go back for a thumb swipe left beside a still open palm in %s Mode",
    (mode) => {
      // thumb-swipe-beside-still-palm.json: one hand holds a still open palm to 2100 ms; the
      // other makes the swipe of thumb-swipe-back.json.
      const session = createSession();
      session.run({ type: "setMode", mode });

      const steps = replayFixture("thumb-swipe-beside-still-palm.json", session);

      expect(steps.some(({ view }) => view.poses.includes("thumbsLeft"))).toBe(true);
      expect(commandTypes(steps)).not.toContain("pageBack");
    },
  );

  it("does not go back for a thumb swipe left whose thumbs left was made in the Mode cooldown", () => {
    // mode-v-sign-then-thumb-swipe.json: a V-sign chooses Pick at about 1300 ms, then straight into
    // a thumbs left, moved 0.3 image heights to the presenter's left from 1500 to 2200 ms.
    const session = createSession();

    const steps = replayFixture("mode-v-sign-then-thumb-swipe.json", session);

    expect(commandTypes(steps)).toContain("setMode");
    expect(commandTypes(steps)).not.toContain("pageBack");
  });

  it("does not go back for a thumb swipe left while frozen", () => {
    const session = createSession();
    session.handleKey({ key: "f" });

    const steps = replayFixture("thumb-swipe-back.json", session);

    expect(commandTypes(steps)).not.toContain("pageBack");
    expect(session.view.page).toBe("visualize");
  });

  it("neither goes back nor freezes in Pick Mode for a thumbs left beside a still open palm", () => {
    // pick-still-palm-and-thumbs-left.json: one hand holds a still open palm to 2000 ms; the
    // other, beside it, is an open palm, then a thumbs left from 600 to 1400 ms (as a pinching
    // hand can be misread), then an open palm again.
    const session = createSession();
    session.run({ type: "setMode", mode: "pick" });

    const steps = replayFixture("pick-still-palm-and-thumbs-left.json", session);

    expect(steps.some(({ view }) => view.poses.includes("thumbsLeft"))).toBe(true);
    expect(commandTypes(steps)).not.toContain("pageBack");
    expect(commandTypes(steps)).not.toContain("freeze");
    expect(steps.every(({ view }) => !view.frozen)).toBe(true);
    expect(session.view.page).toBe("visualize");
  });

  it("opens in Navigate Mode with nothing picked, whatever was left from the last Microstructure", () => {
    const session = createSession({ grainAt: () => null, page: "import" });
    session.handleKey({ key: "Enter" });
    session.handleKey({ key: "v" });
    session.run({ type: "selectGrain", grainId: 7 });
    session.run({ type: "explode", amount: 0.6 });
    session.run({ type: "setSlicePlane", plane: { normal: [0, 0, 1], offsetRel: 0.2 } });

    session.handleKey({ key: "Escape" });
    expect(session.view.page).toBe("import");
    session.handleKey({ key: "Enter" });

    expect(session.view).toMatchObject({
      page: "visualize",
      mode: "navigate",
      selectedGrainId: null,
      explodeAmount: 0,
      slicePlane: null,
    });
  });

  it("goes back to the Import page with Esc", () => {
    const session = createSession();

    expect(session.handleKey({ key: "Escape" })).toEqual([{ type: "pageBack" }]);
    expect(session.view.page).toBe("import");
  });

  it("does nothing for a thumbs right, with no page after it", () => {
    expect(commandTypes(replayFixture("pose-thumbs-right.json", createSession()))).toEqual([]);
  });

  it("goes neither back nor forward for a thumbs-up, on either page", () => {
    // pose-thumbs-up.json: an open palm from 100 ms, a thumbs-up from 400 to 1000 ms.
    expect(commandTypes(replayFixture("pose-thumbs-up.json", createSession()))).toEqual([]);
    const backOnImport = createSession();
    backOnImport.handleKey({ key: "Escape" });
    expect(commandTypes(replayFixture("pose-thumbs-up.json", backOnImport))).toEqual([]);
    expect(backOnImport.view.page).toBe("import");
  });

  it("does not change the Microstructure with the arrow keys", () => {
    const session = createSession();

    expect(session.handleKey({ key: "ArrowRight" })).toEqual([]);
    expect(session.handleKey({ key: "ArrowLeft" })).toEqual([]);
  });

  it("emits no Gallery Command for a swipe", () => {
    const steps = replayFixture("navigate-swipes.json", createSession());

    expect(commandTypes(steps).filter((type) => type.endsWith("Microstructure"))).toEqual([]);
  });
});
