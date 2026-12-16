/**
 * Session: turns input into Commands and keeps the view state. Pure logic, with no DOM or
 * three.js, so it can be tested by replaying input. It handles mouse orbit and zoom, the
 * colour-mode key and the arrow keys that step through the Gallery, keeps the Presenter hands
 * of each hand frame from the tracker and the Pose each of them holds, freezes the view
 * while a fist is held, resets the camera on a double fist, takes a snapshot on a thumbs-up or
 * the S key, moves to the next Mode on a V-sign or the V key, in Navigate Mode orbits, spins
 * and zooms the camera with open hands, in Pick Mode highlights the Grain under a pointing
 * finger or the mouse and selects it with a pinch or a click, pulls the Selected Grain out with a
 * pinch-and-drag and Explodes the Grains with two open hands, and in Slice Mode moves and tilts
 * the Slice plane with an open palm. It eases Explode and Pull-out, as it damps the camera, for
 * the viewer to draw.
 */
import type { ColourMode } from "./bundle";
import { presenterHands, type HandFrame, type Hands, type TrackedHand } from "./hands";
import { createExploder } from "./explode";
import { imagePoint } from "./hand-motion";
import { createNavigator, type NavigatingHand } from "./navigate";
import { createPoseTracker, type Pose, type PoseUpdate } from "./poses";
import { createSlicer } from "./slice";

/** A point on the view, as fractions of its width from the left and its height from the top. */
export interface ViewPoint {
  xRel: number;
  yRel: number;
}

/**
 * Mouse input in screen pixels (x to the right, y down), as the page reports it; a move also
 * says where on the view the pointer now is.
 */
export type MouseInput =
  | { kind: "pointerDown"; xPx: number; yPx: number }
  | { kind: "pointerMove"; xPx: number; yPx: number; at: ViewPoint }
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
  /** Where the pointing cursor is in Pick Mode, under a pointing finger or the mouse; null for none. */
  cursor: ViewPoint | null;
  highlightedGrainId: number | null;
  /** The Selected Grain; selecting another one puts the Pull-out back. */
  selectedGrainId: number | null;
  /** The Explode amount the Commands set: 0 is assembled. */
  explodeAmount: number;
  /** The Pull-out the Commands set, in µm in the sample frame. */
  pullOutOffsetUm: [number, number, number];
  /** The Explode amount as shown now, eased towards explodeAmount. */
  easedExplodeAmount: number;
  /** The Pull-out as shown now, eased towards pullOutOffsetUm. */
  easedPullOutOffsetUm: [number, number, number];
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
   * Start on a Microstructure just shown, however it was opened: reset everything but the
   * camera, as a step through the Gallery does.
   */
  showNewMicrostructure(): void;
  /**
   * Take one hand frame from the tracker, keeping only its Presenter hands, and return the
   * Commands it triggered (already applied): freeze when a fist has been held for the dwell
   * time, and reset the camera too when the same hand makes its second fist within
   * DOUBLE_FIST_WINDOW_MS;
   * unfreeze when the last held fist is released; snapshot once when a thumbs-up has been held
   * for the dwell time (in any Mode; holding it longer takes no more); move to the next Mode
   * once when a V-sign has been held for the dwell time; and, in Navigate while not frozen,
   * orbit, spin and zoom as the open hands move and swipe through the Gallery (see
   * navigate.ts). In Pick while not frozen, a pointing finger moves the cursor and highlights
   * the Grain under it, and a pinch while the cursor is shown makes the Highlighted Grain (or
   * none, over the background) the Selected Grain;
   * the cursor and the Highlighted Grain go once the hands hold another Pose or leave. In
   * Slice while not frozen, the open palm moves and tilts the Slice plane as it rises, falls
   * and tilts (see slice.ts). For MODE_COOLDOWN_MS after a Mode switch only a fist acts, and a
   * Pose made in that time acts only once released and made again; while frozen, likewise. A
   * pinch in Pick whose hand goes straight into a V-sign has its Pull-out put back to where it
   * was when the pinch began. In Pick, a
   * pinch held with a Selected Grain drags it: once the pinch has moved past a small slop, the
   * Pull-out follows it on the view. Two open palms Explode the Grains as they spread apart and
   * reassemble them as they come together (see explode.ts).
   */
  handleHands(frame: HandFrame): Command[];
  /** Advance the damped camera, Explode and Pull-out by dtS seconds; call once per frame. */
  tick(dtS: number): void;
}

/** What the Session needs from outside: the GPU boundary. */
export interface SessionDependencies {
  /** The ID of the Grain drawn at point on the view (ray-cast into the scene), or null for none. */
  grainAt(point: ViewPoint): number | null;
  /** The radius of the shown Microstructure's bounding sphere, in µm; scales a Pull-out drag. */
  radiusUm?(): number;
}

const ORBIT_RAD_PER_PX = Math.PI / 400;
const ZOOM_FACTOR_PER_100_PX = 1.25;
// Keep the camera off the poles, where the azimuth is undefined and the view would flip.
const POLAR_MARGIN_RAD = 0.01;
const MIN_DISTANCE_REL = 1.2;
const MAX_DISTANCE_REL = 20;
// Time constant of the exponential easing towards the camera goal.
const DAMPING_TIME_S = 0.1;
/** Time constant of the easing of Explode and Pull-out, slower than the camera's so it reads on a big screen. */
const GRAIN_EASING_TIME_S = 0.15;
/** A pinch must move this far, in image heights, before it drags, so a still pinch does not. */
const DRAG_SLOP_IMAGE_HEIGHTS = 0.03;
/**
 * A drag of one image height moves the Selected Grain by this many camera distances. The view
 * at the Microstructure's centre is about 0.63 camera distances high (35° field of view), so the
 * Grain moves about twice as far as the pinch does on the view, and a short drag pulls it clear.
 */
const PULL_OUT_PER_IMAGE_HEIGHT = 1.25;
/** A press and release of the mouse that moved it less than this is a click, not a drag. */
const CLICK_SLOP_PX = 4;
/** A fist made within this time of the last fist made is a double fist: it resets the camera. */
const DOUBLE_FIST_WINDOW_MS = 700;
/**
 * After a V-sign switches the Mode, only a fist acts for this long, so the hand leaving the
 * V-sign does nothing in the new Mode; a Pose made in that time acts only once made again.
 */
const MODE_COOLDOWN_MS = 400;
const COLOUR_MODES: readonly ColourMode[] = ["ipfX", "ipfY", "ipfZ", "phase", "random"];
const MODES: readonly Mode[] = ["navigate", "pick", "slice"];
// Landmark indices in MediaPipe's hand model.
const THUMB_TIP = 4;
const INDEX_TIP = 8;

function isometricCamera(): CameraState {
  return { azimuthRad: Math.PI / 4, polarRad: Math.acos(1 / Math.sqrt(3)), distanceRel: 3 };
}

/** Keys that trigger a Command; the arrow keys trigger the same Commands as swipes. */
const KEY_COMMANDS: Partial<Record<string, Command>> = {
  c: { type: "nextColourMode" },
  ArrowRight: { type: "nextMicrostructure" },
  ArrowLeft: { type: "previousMicrostructure" },
  s: { type: "snapshot" },
  // Lets the mouse reach Pick Mode without a webcam.
  v: { type: "nextMode" },
};

/**
 * The view state a Microstructure starts with: nothing picked, assembled, no Slice plane. The
 * Mode, camera, colour mode, cursor, tracked hands, their Poses and the frozen flag carry over.
 */
function grainViewOfNewMicrostructure(): Omit<
  ViewState,
  "mode" | "camera" | "colourMode" | "cursor" | "hands" | "poses" | "frozen"
> {
  return {
    highlightedGrainId: null,
    selectedGrainId: null,
    explodeAmount: 0,
    pullOutOffsetUm: [0, 0, 0],
    easedExplodeAmount: 0,
    easedPullOutOffsetUm: [0, 0, 0],
    slicePlane: null,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function createSession(
  { grainAt, radiusUm = () => 1 }: SessionDependencies = { grainAt: () => null },
): Session {
  const goal = isometricCamera();
  const view: ViewState = {
    mode: "navigate",
    camera: isometricCamera(),
    colourMode: "ipfZ",
    cursor: null,
    ...grainViewOfNewMicrostructure(),
    hands: { presenter: [], ignored: [] },
    poses: [],
    frozen: false,
  };
  const poseTracker = createPoseTracker();
  const navigator = createNavigator();
  const exploder = createExploder();
  const slicer = createSlicer();
  let dragFromPx: { xPx: number; yPx: number } | null = null;
  /** How far the mouse has moved since it was pressed, in pixels along x plus y. */
  let dragLengthPx = 0;
  /** Whether a pointing finger, not the mouse, put the cursor where it is. */
  let cursorFromHand = false;
  /** When each Presenter hand last made a fist that did not complete a double fist, by tracking id. */
  const lastFistMsById = new Map<number, number>();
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
  /** The tracking id of the hand whose pinch set pinchFromUm, or null if it was not in view. */
  let pinchingId: number | null = null;
  /** The hand dragging the Selected Grain, where its pinch began, and whether it has moved off. */
  let drag: { id: number; from: [number, number]; moving: boolean } | null = null;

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
        // The Pull-out belongs to the Grain it moved; another Grain starts in its place.
        if (command.grainId !== view.selectedGrainId) {
          view.pullOutOffsetUm = [0, 0, 0];
          view.easedPullOutOffsetUm = [0, 0, 0];
        }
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
        // The cursor and the Highlighted Grain belong to pointing in Pick; the rest is kept.
        view.cursor = null;
        view.highlightedGrainId = null;
        return;
    }
  }

  /** Move the cursor to point (null: remove it) and highlight the Grain under it. */
  function pointAt(point: ViewPoint | null): Command[] {
    view.cursor = point;
    const grainId = point === null ? null : grainAt(point);
    if (grainId === view.highlightedGrainId) {
      return [];
    }
    const command: Command = { type: "highlightGrain", grainId };
    apply(command);
    return [command];
  }

  /** Make the Highlighted Grain, or none, the Selected Grain. */
  function selectHighlighted(): Command[] {
    const command: Command = { type: "selectGrain", grainId: view.highlightedGrainId };
    apply(command);
    return [command];
  }

  /** Where a pinch is: between the thumb and index fingertips, in image heights (x by the aspect). */
  function pinchPoint(hand: TrackedHand, imageAspect: number): [number, number] {
    const [tx, ty] = imagePoint(hand, THUMB_TIP, imageAspect);
    const [ix, iy] = imagePoint(hand, INDEX_TIP, imageAspect);
    return [(tx + ix) / 2, (ty + iy) / 2];
  }

  /**
   * Drag the Selected Grain with the pinch that began the drag: move it from where it was when
   * the pinch began, along the camera's right and up as the pinch moves on the (mirrored) view.
   */
  function dragCommands(update: PoseUpdate, imageAspect: number): Command[] {
    const hand = update.presenterHands.find(
      ({ id, shown }, i) => id === drag?.id && shown === "pinch" && update.presenterPoses[i] === "pinch",
    );
    if (drag === null || pinchFromUm === null || hand === undefined) {
      return [];
    }
    const [x, y] = pinchPoint(hand.smoothed, imageAspect);
    // The view mirrors the camera image, and image y runs down.
    const rightImageHeights = -(x - drag.from[0]);
    const upImageHeights = -(y - drag.from[1]);
    drag.moving ||= Math.hypot(rightImageHeights, upImageHeights) >= DRAG_SLOP_IMAGE_HEIGHTS;
    if (!drag.moving) {
      return [];
    }
    const { azimuthRad: a, polarRad: p, distanceRel } = view.camera;
    const right = [-Math.sin(a), Math.cos(a), 0];
    const up = [-Math.cos(p) * Math.cos(a), -Math.cos(p) * Math.sin(a), Math.sin(p)];
    const umPerImageHeight = PULL_OUT_PER_IMAGE_HEIGHT * distanceRel * radiusUm();
    const from = pinchFromUm;
    const offsetUm = from.map(
      (value, axis) =>
        value + ((right[axis] ?? 0) * rightImageHeights + (up[axis] ?? 0) * upImageHeights) * umPerImageHeight,
    ) as [number, number, number];
    if (offsetUm.every((value, axis) => value === view.pullOutOffsetUm[axis])) {
      return [];
    }
    const command: Command = { type: "pullOut", offsetUm };
    apply(command);
    return [command];
  }

  function mouseCommands(input: MouseInput): Command[] {
    switch (input.kind) {
      case "pointerDown":
        dragFromPx = { xPx: input.xPx, yPx: input.yPx };
        dragLengthPx = 0;
        return [];
      case "pointerUp": {
        const clicked = dragFromPx !== null && dragLengthPx < CLICK_SLOP_PX;
        dragFromPx = null;
        return clicked && view.mode === "pick" ? selectHighlighted() : [];
      }
      case "pointerMove": {
        if (dragFromPx === null) {
          cursorFromHand = false;
          return view.mode === "pick" ? pointAt(input.at) : [];
        }
        dragLengthPx += Math.abs(input.xPx - dragFromPx.xPx) + Math.abs(input.yPx - dragFromPx.yPx);
        // Dragging right turns the Microstructure right, so the camera goes left; dragging
        // down tips its top towards the viewer, so the camera goes up.
        const command: Command = {
          type: "orbit",
          deltaAzimuthRad: -(input.xPx - dragFromPx.xPx) * ORBIT_RAD_PER_PX,
          deltaPolarRad: -(input.yPx - dragFromPx.yPx) * ORBIT_RAD_PER_PX,
        };
        dragFromPx = { xPx: input.xPx, yPx: input.yPx };
        apply(command);
        return [command];
      }
      case "wheel": {
        const command: Command = { type: "zoom", factor: ZOOM_FACTOR_PER_100_PX ** (input.deltaYPx / 100) };
        apply(command);
        return [command];
      }
    }
  }

  /**
   * Move the cursor to the tip of a pointing finger and highlight the Grain under it. A hand that
   * has started to change shape leaves the cursor where it was, so a point turning into a pinch
   * selects the Grain it pointed at; another Pose, or no hands, removes a cursor a finger put
   * there.
   */
  function pickCommands(update: PoseUpdate): Command[] {
    const pointing = update.presenterHands.find(
      ({ id, shown }, i) => shown === "point" && update.presenterPoses[i] === "point" && !deadIds.has(id),
    );
    const tip = pointing?.smoothed.landmarks[INDEX_TIP];
    if (tip !== undefined) {
      // The view is a mirror of the camera image, like the hand overlay.
      cursorFromHand = true;
      return pointAt({ xRel: 1 - tip.x, yRel: tip.y });
    }
    const otherPose = update.presenterPoses.some((pose) => pose !== null && pose !== "point" && pose !== "pinch");
    // Hands take away only a cursor they put there, so the mouse still picks with the webcam on.
    return cursorFromHand && (update.presenterHands.length === 0 || otherPose) ? pointAt(null) : [];
  }

  return {
    view,
    handleMouse: mouseCommands,
    handleKey(input) {
      const command = KEY_COMMANDS[input.key];
      if (command === undefined) {
        return [];
      }
      apply(command);
      return [command];
    },
    run: apply,
    showNewMicrostructure() {
      Object.assign(view, grainViewOfNewMicrostructure());
    },
    handleHands(frame) {
      view.hands = presenterHands(frame);
      const update = poseTracker.update(frame.timeMs, frame.imageAspect, view.hands.presenter);
      view.poses = update.presenterPoses;
      const inCooldown = frame.timeMs < cooldownUntilMs;
      /** The hands that made a fist in this frame, by tracking id. */
      const fistMadeBy: number[] = [];
      update.presenterHands.forEach(({ id }, i) => {
        const pose = update.presenterPoses[i] ?? null;
        if (pose !== (heldById.get(id) ?? null)) {
          if (pose === "fist") {
            fistMadeBy.push(id);
          }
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
      } else if (!fistHeld && view.frozen) {
        commands.push({ type: "unfreeze" });
      }
      // A double fist is one hand making a fist twice, not a fist from each of two hands.
      for (const id of fistMadeBy) {
        const double = frame.timeMs - (lastFistMsById.get(id) ?? -Infinity) <= DOUBLE_FIST_WINDOW_MS;
        if (double) {
          commands.push({ type: "resetCamera" });
          lastFistMsById.delete(id);
        } else {
          lastFistMsById.set(id, frame.timeMs);
        }
      }
      // While frozen only the fist acts, and during the cooldown only the fist; a Pose first held
      // then is swallowed: holding it on does nothing more.
      const gated = inCooldown || fistHeld || view.frozen;
      const thumbsUpHeld = update.heldPoses.includes("thumbsUp");
      if (thumbsUpHeld && !thumbsUpWasHeld && !gated) {
        commands.push({ type: "snapshot" });
      }
      thumbsUpWasHeld = thumbsUpHeld;
      const pinchHeld = update.heldPoses.includes("pinch");
      const pinchStarts = pinchHeld && !pinchWasHeld && !gated;
      if (!pinchHeld && pinchFromUm !== null) {
        // A pinch that goes straight into a V-sign was not meant to drag: undo its Pull-out.
        if (update.presenterHands.some(({ id, shown }) => id === pinchingId && shown === "vSign")) {
          commands.push({ type: "pullOut", offsetUm: pinchFromUm });
        }
        pinchFromUm = null;
        pinchingId = null;
        drag = null;
      }
      pinchWasHeld = pinchHeld;
      const vSignHeld = update.heldPoses.includes("vSign");
      if (vSignHeld && !vSignWasHeld && !gated) {
        commands.push({ type: "nextMode" });
        cooldownUntilMs = frame.timeMs + MODE_COOLDOWN_MS;
      }
      vSignWasHeld = vSignHeld;
      commands.forEach(apply);
      const picking = view.mode === "pick" && !view.frozen && frame.timeMs >= cooldownUntilMs;
      if (picking) {
        commands.push(...pickCommands(update));
        // Without a cursor a pinch selects nothing new: it only drags the Selected Grain.
        if (pinchStarts && view.cursor !== null) {
          commands.push(...selectHighlighted());
        }
      }
      if (pinchStarts && view.mode === "pick" && view.selectedGrainId !== null) {
        pinchFromUm = view.pullOutOffsetUm;
        const pinching = update.presenterHands.find(
          ({ shown }, i) => shown === "pinch" && update.presenterPoses[i] === "pinch",
        );
        pinchingId = update.presenterHands.find((_, i) => update.presenterPoses[i] === "pinch")?.id ?? null;
        drag =
          pinching === undefined
            ? null
            : { id: pinching.id, from: pinchPoint(pinching.smoothed, frame.imageAspect), moving: false };
      }
      if (picking) {
        commands.push(...dragCommands(update, frame.imageAspect));
      }
      const following = !view.frozen && frame.timeMs >= cooldownUntilMs;
      const hands: NavigatingHand[] = following
        ? update.presenterHands.map(({ id, smoothed, shown }, i) => {
            // A held Pose outlasts its shape by the release dwell; a hand that has started to
            // change shape (a thumbs-up turns the whole hand) must not move anything.
            const pose = update.presenterPoses[i] ?? null;
            return { id, smoothed, pose: shown === pose && !deadIds.has(id) ? pose : null };
          })
        : [];
      const explodes = exploder.update(
        frame.timeMs,
        frame.imageAspect,
        view.mode === "pick" ? hands : [],
        view.explodeAmount,
      );
      explodes.forEach(apply);
      const moves = [
        ...navigator.update(frame.timeMs, frame.imageAspect, view.mode === "navigate" ? hands : []),
        ...slicer.update(frame.imageAspect, view.mode === "slice" ? hands : [], view.slicePlane),
      ];
      moves.forEach(apply);
      return [...commands, ...explodes, ...moves];
    },
    tick(dtS) {
      const step = 1 - Math.exp(-dtS / DAMPING_TIME_S);
      const camera = view.camera;
      camera.azimuthRad += (goal.azimuthRad - camera.azimuthRad) * step;
      camera.polarRad += (goal.polarRad - camera.polarRad) * step;
      camera.distanceRel += (goal.distanceRel - camera.distanceRel) * step;
      const grainStep = 1 - Math.exp(-dtS / GRAIN_EASING_TIME_S);
      view.easedExplodeAmount += (view.explodeAmount - view.easedExplodeAmount) * grainStep;
      view.easedPullOutOffsetUm = view.easedPullOutOffsetUm.map(
        (value, axis) => value + ((view.pullOutOffsetUm[axis] ?? value) - value) * grainStep,
      ) as [number, number, number];
    },
  };
}
