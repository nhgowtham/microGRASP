/**
 * Session: turns input into Commands and keeps the view state. Pure logic, with no DOM or
 * three.js, so it can be tested by replaying input. It handles mouse orbit and zoom, the
 * colour-mode key and the arrow keys that step through the Gallery, keeps the Presenter hands
 * of each hand frame from the tracker and the Pose each of them holds, freezes the view
 * while a fist is held, resets the camera on a double fist, takes a snapshot on a thumbs-up or
 * the S key, moves to the next Mode on a V-sign, in Navigate Mode orbits, spins and zooms the
 * camera with open hands, and in Slice Mode moves and tilts the Slice plane with an open palm.
 */
import type { ColourMode } from "./bundle";
import { presenterHands, type HandFrame, type Hands } from "./hands";
import { createNavigator } from "./navigate";
import { createPoseTracker, type Pose } from "./poses";
import { createSlicer } from "./slice";

/** Mouse input in screen pixels (x to the right, y down), as the page reports it. */
export type MouseInput =
  | { kind: "pointerDown"; xPx: number; yPx: number }
  | { kind: "pointerMove"; xPx: number; yPx: number }
  | { kind: "pointerUp" }
  | { kind: "wheel"; deltaYPx: number };

/** A key press, named as KeyboardEvent.key names it. */
export interface KeyInput {
  key: string;
}

/** A Slice plane: points p with dot(normal, p - centre) = offsetRel × bounding-sphere radius. */
export interface SlicePlane {
  /** Unit normal in the sample frame (x, y, z). */
  normal: [number, number, number];
  offsetRel: number;
}

export type Command =
  | { type: "orbit"; deltaAzimuthRad: number; deltaPolarRad: number }
  /** Multiply the camera distance by factor (> 1 moves away). */
  | { type: "zoom"; factor: number }
  /** Ease the camera back to the isometric view, the short way round. */
  | { type: "resetCamera" }
  | { type: "nextColourMode" }
  /** Move to the next or previous Microstructure in the Gallery. */
  | { type: "nextMicrostructure" }
  | { type: "previousMicrostructure" }
  | { type: "highlightGrain"; grainId: number | null }
  | { type: "selectGrain"; grainId: number | null }
  /** 0 is assembled; larger amounts move Grains further out. */
  | { type: "explode"; amount: number }
  /** Offset of the Selected Grain from its place, in µm in the sample frame (x, y, z). */
  | { type: "pullOut"; offsetUm: [number, number, number] }
  | { type: "setSlicePlane"; plane: SlicePlane | null }
  /** Hold the view as it is while a fist is held, and let it go again. */
  | { type: "freeze" }
  | { type: "unfreeze" }
  /** Save a picture of the view as it is; changes no view state. */
  | { type: "snapshot" }
  /** Move to the next Mode: Navigate, Pick, Slice, then Navigate again; keeps the view. */
  | { type: "nextMode" };

/** What the presenter's hands do: a V-sign cycles Navigate, Pick and Slice. */
export type Mode = "navigate" | "pick" | "slice";

/**
 * An orbit camera around the Microstructure's centre, with the sample z axis up: the azimuth is
 * measured in the x-y plane from x, the polar angle from z, and the distance in multiples of
 * the radius of the Microstructure's bounding sphere.
 */
export interface CameraState {
  azimuthRad: number;
  polarRad: number;
  distanceRel: number;
}

export interface ViewState {
  mode: Mode;
  /** The camera as shown now, damped towards where the Commands sent it. */
  camera: CameraState;
  /** How the Grains are coloured. */
  colourMode: ColourMode;
  highlightedGrainId: number | null;
  selectedGrainId: number | null;
  explodeAmount: number;
  pullOutOffsetUm: [number, number, number];
  slicePlane: SlicePlane | null;
  /** The hands of the latest hand frame: Presenter hands, and ignored ones to mark. */
  hands: Hands;
  /** The held Pose of each Presenter hand, in the order of hands.presenter; null for none. */
  poses: (Pose | null)[];
  /** True while a fist is held: hands then change nothing else. */
  frozen: boolean;
}

export interface Session {
  readonly view: ViewState;
  /** Handle one mouse input and return the Commands it triggered (already applied). */
  handleMouse(input: MouseInput): Command[];
  /** Handle one key press and return the Commands it triggered (already applied). */
  handleKey(input: KeyInput): Command[];
  /** Apply one Command, whatever input it came from. */
  run(command: Command): void;
  /**
   * Take one hand frame from the tracker, keeping only its Presenter hands, and return the
   * Commands it triggered (already applied): freeze when a fist has been held for the dwell
   * time, and reset the camera too if it is the second fist within DOUBLE_FIST_WINDOW_MS;
   * unfreeze when the last held fist is released; snapshot once when a thumbs-up has been held
   * for the dwell time (in any Mode; holding it longer takes no more); move to the next Mode
   * once when a V-sign has been held for the dwell time; and, in Navigate while not frozen,
   * orbit, spin and zoom as the open hands move and swipe through the Gallery (see
   * navigate.ts); in Slice while not frozen, move and tilt the Slice plane as the open palm rises,
   * falls and tilts (see slice.ts). For MODE_COOLDOWN_MS after a Mode switch only a fist acts, and a Pose made
   * in that time acts only once released and made again. A pinch in Pick that goes straight
   * into a V-sign has its Pull-out put back to where it was when the pinch began.
   */
  handleHands(frame: HandFrame): Command[];
  /** Advance the damped camera by dtS seconds; call once per frame. */
  tick(dtS: number): void;
}

const ORBIT_RAD_PER_PX = Math.PI / 400;
const ZOOM_FACTOR_PER_100_PX = 1.25;
// Keep the camera off the poles, where the azimuth is undefined and the view would flip.
const POLAR_MARGIN_RAD = 0.01;
const MIN_DISTANCE_REL = 1.2;
const MAX_DISTANCE_REL = 20;
// Time constant of the exponential easing towards the camera goal.
const DAMPING_TIME_S = 0.1;
/** A fist made within this time of the last fist made is a double fist: it resets the camera. */
const DOUBLE_FIST_WINDOW_MS = 700;
/**
 * After a V-sign switches the Mode, only a fist acts for this long, so the hand leaving the
 * V-sign does nothing in the new Mode; a Pose made in that time acts only once made again.
 */
const MODE_COOLDOWN_MS = 400;
const COLOUR_MODES: readonly ColourMode[] = ["ipfX", "ipfY", "ipfZ", "phase", "random"];
const MODES: readonly Mode[] = ["navigate", "pick", "slice"];

function isometricCamera(): CameraState {
  return { azimuthRad: Math.PI / 4, polarRad: Math.acos(1 / Math.sqrt(3)), distanceRel: 3 };
}

/** Keys that trigger a Command; the arrow keys trigger the same Commands as swipes. */
const KEY_COMMANDS: Partial<Record<string, Command>> = {
  c: { type: "nextColourMode" },
  ArrowRight: { type: "nextMicrostructure" },
  ArrowLeft: { type: "previousMicrostructure" },
  s: { type: "snapshot" },
};

/**
 * The view state a Microstructure starts with: nothing picked, assembled, no Slice plane. The
 * Mode, camera, colour mode, tracked hands, their Poses and the frozen flag carry over.
 */
function grainViewOfNewMicrostructure(): Omit<
  ViewState,
  "mode" | "camera" | "colourMode" | "hands" | "poses" | "frozen"
> {
  return {
    highlightedGrainId: null,
    selectedGrainId: null,
    explodeAmount: 0,
    pullOutOffsetUm: [0, 0, 0],
    slicePlane: null,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function createSession(): Session {
  const goal = isometricCamera();
  const view: ViewState = {
    mode: "navigate",
    camera: isometricCamera(),
    colourMode: "ipfZ",
    ...grainViewOfNewMicrostructure(),
    hands: { presenter: [], ignored: [] },
    poses: [],
    frozen: false,
  };
  const poseTracker = createPoseTracker();
  const navigator = createNavigator();
  const slicer = createSlicer();
  let dragFromPx: { xPx: number; yPx: number } | null = null;
  /** When the last fist that did not complete a double fist was made. */
  let lastFistMs = -Infinity;
  let thumbsUpWasHeld = false;
  let vSignWasHeld = false;
  let pinchWasHeld = false;
  let cooldownUntilMs = -Infinity;
  /** The held Pose of each Presenter hand when last seen, by tracking id. */
  const heldById = new Map<number, Pose | null>();
  /** Presenter hands whose held Pose was made during the Mode cooldown, by tracking id. */
  const deadIds = new Set<number>();
  /** The Pull-out when the pinch now held in Pick began, while there is one. */
  let pinchFromUm: [number, number, number] | null = null;

  function apply(command: Command): void {
    switch (command.type) {
      case "orbit":
        goal.azimuthRad += command.deltaAzimuthRad;
        goal.polarRad = clamp(
          goal.polarRad + command.deltaPolarRad,
          POLAR_MARGIN_RAD,
          Math.PI - POLAR_MARGIN_RAD,
        );
        return;
      case "zoom":
        goal.distanceRel = clamp(goal.distanceRel * command.factor, MIN_DISTANCE_REL, MAX_DISTANCE_REL);
        return;
      case "resetCamera": {
        const isometric = isometricCamera();
        const turns = Math.round((goal.azimuthRad - isometric.azimuthRad) / (2 * Math.PI));
        Object.assign(goal, isometric, { azimuthRad: isometric.azimuthRad + turns * 2 * Math.PI });
        return;
      }
      case "nextColourMode": {
        const next = (COLOUR_MODES.indexOf(view.colourMode) + 1) % COLOUR_MODES.length;
        view.colourMode = COLOUR_MODES[next] ?? view.colourMode;
        return;
      }
      case "nextMicrostructure":
      case "previousMicrostructure":
        // A new Microstructure starts clean, but from the same camera angle and colour mode.
        Object.assign(view, grainViewOfNewMicrostructure());
        return;
      case "highlightGrain":
        view.highlightedGrainId = command.grainId;
        return;
      case "selectGrain":
        view.selectedGrainId = command.grainId;
        return;
      case "explode":
        view.explodeAmount = command.amount;
        return;
      case "pullOut":
        view.pullOutOffsetUm = command.offsetUm;
        return;
      case "setSlicePlane":
        view.slicePlane = command.plane;
        return;
      case "freeze":
        view.frozen = true;
        return;
      case "unfreeze":
        view.frozen = false;
        return;
      case "snapshot":
        return;
      case "nextMode":
        view.mode = MODES[(MODES.indexOf(view.mode) + 1) % MODES.length] ?? view.mode;
        return;
    }
  }

  function commandsFor(input: MouseInput): Command[] {
    switch (input.kind) {
      case "pointerDown":
        dragFromPx = { xPx: input.xPx, yPx: input.yPx };
        return [];
      case "pointerUp":
        dragFromPx = null;
        return [];
      case "pointerMove": {
        if (dragFromPx === null) {
          return [];
        }
        // Dragging right turns the Microstructure right, so the camera goes left; dragging
        // down tips its top towards the viewer, so the camera goes up.
        const command: Command = {
          type: "orbit",
          deltaAzimuthRad: -(input.xPx - dragFromPx.xPx) * ORBIT_RAD_PER_PX,
          deltaPolarRad: -(input.yPx - dragFromPx.yPx) * ORBIT_RAD_PER_PX,
        };
        dragFromPx = { xPx: input.xPx, yPx: input.yPx };
        return [command];
      }
      case "wheel":
        return [{ type: "zoom", factor: ZOOM_FACTOR_PER_100_PX ** (input.deltaYPx / 100) }];
    }
  }

  return {
    view,
    handleMouse(input) {
      const commands = commandsFor(input);
      commands.forEach(apply);
      return commands;
    },
    handleKey(input) {
      const command = KEY_COMMANDS[input.key];
      if (command === undefined) {
        return [];
      }
      apply(command);
      return [command];
    },
    run: apply,
    handleHands(frame) {
      view.hands = presenterHands(frame);
      const update = poseTracker.update(frame.timeMs, frame.imageAspect, view.hands.presenter);
      view.poses = update.presenterPoses;
      const inCooldown = frame.timeMs < cooldownUntilMs;
      update.presenterHands.forEach(({ id }, i) => {
        const pose = update.presenterPoses[i] ?? null;
        if (pose !== (heldById.get(id) ?? null)) {
          if (pose !== null && pose !== "fist" && inCooldown) {
            deadIds.add(id);
          } else {
            deadIds.delete(id);
          }
        }
        heldById.set(id, pose);
      });
      const commands: Command[] = [];
      const fistHeld = update.heldPoses.includes("fist");
      if (fistHeld && !view.frozen) {
        commands.push({ type: "freeze" });
        const double = frame.timeMs - lastFistMs <= DOUBLE_FIST_WINDOW_MS;
        if (double) {
          commands.push({ type: "resetCamera" });
        }
        lastFistMs = double ? -Infinity : frame.timeMs;
      } else if (!fistHeld && view.frozen) {
        commands.push({ type: "unfreeze" });
      }
      // A Pose first held during the cooldown is swallowed: holding it on does nothing more.
      const thumbsUpHeld = update.heldPoses.includes("thumbsUp");
      if (thumbsUpHeld && !thumbsUpWasHeld && !inCooldown) {
        commands.push({ type: "snapshot" });
      }
      thumbsUpWasHeld = thumbsUpHeld;
      const pinchHeld = update.heldPoses.includes("pinch");
      if (pinchHeld && !pinchWasHeld && !inCooldown && view.mode === "pick" && view.selectedGrainId !== null) {
        pinchFromUm = view.pullOutOffsetUm;
      } else if (!pinchHeld && pinchFromUm !== null) {
        // A pinch that goes straight into a V-sign was not meant to drag: undo its Pull-out.
        if (update.presenterHands.some(({ shown }) => shown === "vSign")) {
          commands.push({ type: "pullOut", offsetUm: pinchFromUm });
        }
        pinchFromUm = null;
      }
      pinchWasHeld = pinchHeld;
      const vSignHeld = update.heldPoses.includes("vSign");
      if (vSignHeld && !vSignWasHeld && !inCooldown) {
        commands.push({ type: "nextMode" });
        cooldownUntilMs = frame.timeMs + MODE_COOLDOWN_MS;
      }
      vSignWasHeld = vSignHeld;
      commands.forEach(apply);
      const following = !view.frozen && frame.timeMs >= cooldownUntilMs;
      const hands = following
        ? update.presenterHands.map(({ id, smoothed, shown }, i) => {
            // A held Pose outlasts its shape by the release dwell; a hand that has started to
            // change shape (a thumbs-up turns the whole hand) must not move the camera.
            const pose = update.presenterPoses[i] ?? null;
            return { id, smoothed, pose: shown === pose && !deadIds.has(id) ? pose : null };
          })
        : [];
      const moves = [
        ...navigator.update(frame.timeMs, frame.imageAspect, view.mode === "navigate" ? hands : []),
        ...slicer.update(frame.imageAspect, view.mode === "slice" ? hands : [], view.slicePlane),
      ];
      moves.forEach(apply);
      return [...commands, ...moves];
    },
    tick(dtS) {
      const step = 1 - Math.exp(-dtS / DAMPING_TIME_S);
      const camera = view.camera;
      camera.azimuthRad += (goal.azimuthRad - camera.azimuthRad) * step;
      camera.polarRad += (goal.polarRad - camera.polarRad) * step;
      camera.distanceRel += (goal.distanceRel - camera.distanceRel) * step;
    },
  };
}
