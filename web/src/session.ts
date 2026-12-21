/**
 * Session: turns input into Commands and keeps the view state. Pure logic, with no DOM or
 * three.js, so it can be tested by replaying input. It knows the page shown: on the Import page
 * the arrow keys and swipes of an open hand move the carousel, Enter and a palm push (see
 * palm-push.ts) open its centred Microstructure; nothing else acts. On the Visualize page Esc
 * goes back, as the Back button and a thumb swipe left do (see thumb-swipe.ts); it handles mouse
 * orbit and zoom, the colour-mode key, keeps the Presenter hands
 * of each hand frame from the tracker and the Pose each of them holds, freezes the view
 * while a fist is held, resets the camera on a double fist, does a Full reset when both fists
 * are held for FULL_RESET_HOLD_MS (or on the R key), takes a snapshot on the S key or the Shutter (see shutter.ts),
 * switches Mode on the Mode carousel (see mode-carousel.ts) or the V key, in Navigate Mode orbits, spins
 * and zooms the camera with open hands, in Pick Mode highlights the Grain under a pointing
 * finger or the mouse, selects it with a pinch or a click (or adds it to the Selected Grains with
 * a pinch beside a still open palm, or a Shift-click) and puts the last one back with a held
 * little finger, pulls the last Selected Grain out with a pinch-and-drag (or a Shift-drag) and
 * Explodes the Grains with two open hands, neither a still palm, and in Slice Mode moves and tilts the Slice plane with an open palm. Keys trigger
 * the same Commands as the Gestures (see commands.ts), and so does touch, Mode by Mode (see handleTouch). It eases Explode and Pull-out, as it damps the camera, for the viewer to draw.
 */
import type { ColourMode } from "./bundle";
import {
  GESTURE_COMMANDS,
  IMPORT_KEY_COMMANDS,
  KEY_COMMANDS,
  MAX_SLICE_OFFSET_REL,
  horizontalSlicePlane,
  type Command,
  type CommandContext,
  type DiscreteGesture,
  type Mode,
  type Page,
  type SlicePlane,
  type ViewPoint,
} from "./commands";
import { INDEX_TIP, THUMB_TIP, presenterHands, type HandFrame, type Hands, type TrackedHand } from "./hands";
import { createExploder, MAX_EXPLODE_AMOUNT } from "./explode";
import { imagePoint } from "./hand-motion";
import { createModeCarouselTracker, type ModeCarousel } from "./mode-carousel";
import { createNavigator, type NavigatingHand } from "./navigate";
import { createPalmPushDetector } from "./palm-push";
import { createPoseTracker, type Pose, type PoseUpdate } from "./poses";
import { createSlicer, samePlaneOrNone, slicePlaneTilted } from "./slice";
import { createShutter } from "./shutter";
import { createStillPalms } from "./still-palm";
import { createThumbSwipeDetector } from "./thumb-swipe";
import { createTouchRecognizer, type TouchGesture, type TouchInput } from "./touch";

export type { Command, Mode, Page, SlicePlane, ViewPoint } from "./commands";
export type { ModeCarousel } from "./mode-carousel";
export type { TouchInput } from "./touch";

/**
 * Mouse input in screen pixels (x to the right, y down), as the page reports it; a move also
 * says where on the view the pointer now is.
 */
export type MouseInput =
  /** shift: the Shift key is held, so a press on a Grain in Pick adds it to the Selected Grains. */
  | { kind: "pointerDown"; xPx: number; yPx: number; shift?: boolean }
  | { kind: "pointerMove"; xPx: number; yPx: number; at: ViewPoint }
  | { kind: "pointerUp" }
  | { kind: "wheel"; deltaYPx: number };

/** A key press, named as KeyboardEvent.key names it. */
export interface KeyInput {
  key: string;
}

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

/** A Selected Grain other than the last one, and where it was let go. */
export interface SelectedGrain {
  grainId: number;
  /** The Pull-out the Commands set, in µm in the sample frame. */
  pullOutOffsetUm: [number, number, number];
  /** The Pull-out as shown now, eased towards pullOutOffsetUm. */
  easedPullOutOffsetUm: [number, number, number];
}

export interface ViewState {
  /** The page shown: the hands and keys act on it alone. */
  page: Page;
  mode: Mode;
  /** The camera as shown now, damped towards where the Commands sent it. */
  camera: CameraState;
  /** How the Grains are coloured. */
  colourMode: ColourMode;
  /** Where the pointing cursor is in Pick Mode, under a pointing finger or the mouse; null for none. */
  cursor: ViewPoint | null;
  highlightedGrainId: number | null;
  /**
   * The last Selected Grain, the one a pinch drags and whose full info card shows; selecting
   * another one alone puts the Pull-outs back.
   */
  selectedGrainId: number | null;
  /** The Selected Grains before the last one, in the order they were added. */
  earlierSelectedGrains: SelectedGrain[];
  /** Grains no longer selected that are still easing back into their places, by Grain ID. */
  grainsPuttingBack: { grainId: number; easedPullOutOffsetUm: [number, number, number] }[];
  /** The Explode amount the Commands set: 0 is assembled. */
  explodeAmount: number;
  /** The last Selected Grain's Pull-out the Commands set, in µm in the sample frame. */
  pullOutOffsetUm: [number, number, number];
  /** The Explode amount as shown now, eased towards explodeAmount. */
  easedExplodeAmount: number;
  /** The last Selected Grain's Pull-out as shown now, eased towards pullOutOffsetUm. */
  easedPullOutOffsetUm: [number, number, number];
  slicePlane: SlicePlane | null;
  /** The hands of the latest hand frame: Presenter hands, and ignored ones to mark. */
  hands: Hands;
  /** The held Pose of each Presenter hand, in the order of hands.presenter; null for none. */
  poses: (Pose | null)[];
  /** True while a fist is held: hands then change nothing else. */
  frozen: boolean;
  /** The Mode carousel while a held V-sign has it open; null otherwise. */
  modeCarousel: ModeCarousel | null;
  /** How far both fists have been held towards a Full reset, from 0 (not held) to 1 (done). */
  fullResetProgress: number;
}

/** The IDs of view's Selected Grains in the order they were added, the last one last. */
export function selectedGrainIds(view: Pick<ViewState, "earlierSelectedGrains" | "selectedGrainId">): number[] {
  const earlier = view.earlierSelectedGrains.map(({ grainId }) => grainId);
  return view.selectedGrainId === null ? earlier : [...earlier, view.selectedGrainId];
}

export interface Session {
  readonly view: ViewState;
  /** Handle one mouse input and return the Commands it triggered (already applied). */
  handleMouse(input: MouseInput): Command[];
  /** Handle one key press and return the Commands it triggered (already applied). */
  handleKey(input: KeyInput): Command[];
  /**
   * Handle one touch input and return the Commands it triggered (already applied), the Commands
   * of the matching Gestures (see touch.ts for the touch gestures). On the Import page a sideways
   * swipe moves the carousel and nothing else acts (a tap on a card is the page's click). In
   * Navigate a one-finger drag orbits as the mouse does, two fingers zoom as they spread and spin
   * as they twist, and a double tap resets the camera, as a double fist does. In Pick a tap
   * selects the Grain under it, as a pinch does, a long-press adds it to the Selected Grains, as a
   * pinch beside a still open palm does, a drag from a Selected Grain pulls it out, as a
   * Shift-drag does, and two fingers Explode the Grains as they spread. In Slice a vertical drag
   * moves the Slice plane and a two-finger twist tilts it, snapping to the axes.
   */
  handleTouch(input: TouchInput): Command[];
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
   * unfreeze when the last held fist is released; open the Mode carousel when a V-sign is held
   * and switch to the Mode centred on it when the V is dropped (see mode-carousel.ts); and, in
   * Navigate while not frozen, orbit, spin and zoom as the open hands move (see navigate.ts); a
   * swipe does nothing there. On the Import page, a swipe moves the carousel, a palm push opens
   * the centred Microstructure (the pushing palm then moves nothing until it leaves or makes
   * another Pose); nothing else acts. On the Visualize page a thumbs left moved to the presenter's
   * left (a thumb swipe, see thumb-swipe.ts) goes back to the Import page, in any Mode but not while
   * frozen, in the cooldown or beside a still open palm; held still it triggers nothing, nor
   * moves anything, and a thumbs right never does. In Pick while not frozen, a pointing finger moves the cursor and highlights
   * the Grain under it, and a pinch while the cursor is over a Grain makes it the Selected
   * Grain (over the background a pinch leaves the selection as it is), and a little finger held
   * alone for the dwell time puts the last Selected Grain back, once per hold; a pinch while the
   * other hand holds a still open palm adds the Grain to the Selected Grains instead;
   * the cursor and the Highlighted Grain go once the pointing hand holds another Pose or leaves. In
   * Slice while not frozen, the open palm moves and tilts the Slice plane as it rises, falls
   * and tilts (see slice.ts). For MODE_COOLDOWN_MS after a Mode switch only a fist acts, and a
   * Pose made in that time acts only once released and made again; while frozen, likewise. A
   * Mode switch puts Explode back to zero and keeps the Pull-outs. In Pick, a pinch held with a
   * Selected Grain drags the last one: once the pinch has moved past a small slop, its Pull-out
   * follows it on the view. Two open palms, neither held still (see still-palm.ts), Explode the
   * Grains as they spread apart and reassemble them as they come together (see explode.ts). Both
   * Presenter hands holding a fist fill fullResetProgress over FULL_RESET_HOLD_MS, in any Mode and
   * while frozen, and do one Full reset when it is full; opening either hand empties it. A C
   * snapped shut beside a still open palm (the Shutter, see shutter.ts) takes a Snapshot, in any
   * Mode but not while frozen or in the cooldown; until it opens again, the fist or pinch it
   * closed into is no Pose, so it neither freezes the view nor picks.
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
  /** The page the Session starts on; the Visualize page if not given. */
  page?: Page;
  /**
   * Whether the carousel's centred card can be opened: not an upload still being converted, or
   * one that failed. Always, if not given.
   */
  canOpen?(): boolean;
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
/** A Grain put back counts as in its place once shown this near it, in bounding radii. */
const PUT_BACK_DONE_REL = 1e-4;
/** A pinch must move this far, in image heights, before it drags, so a still pinch does not. */
const DRAG_SLOP_IMAGE_HEIGHTS = 0.03;
/**
 * A drag of one image height moves the Selected Grain by this many camera distances. The view
 * at the Microstructure's centre is about 0.63 camera distances high (35° field of view), so the
 * Grain moves about twice as far as the pinch does on the view, and a short drag pulls it clear.
 */
const PULL_OUT_PER_IMAGE_HEIGHT = 1.25;
/** A finger swept sideways this many pixels on the Import page is a swipe. */
const SWIPE_MIN_PX = 50;
/** A swipe moves at least this many times further sideways than up or down. */
const SWIPE_MIN_SIDEWAYS_RATIO = 2;
/** A one-finger drag of one view height in Slice moves the Slice plane by this many bounding-sphere radii. */
const SLICE_REL_PER_VIEW_HEIGHT = 2;
/** Twisting two fingers by one radian spins the camera by this many. */
const SPIN_RAD_PER_TWIST_RAD = 1;
/** Two fingers spreading to twice their span add this much to the Explode amount. */
const EXPLODE_PER_SPREAD_DOUBLING = 1.5;
/** A press and release of the mouse that moved it less than this is a click, not a drag. */
const CLICK_SLOP_PX = 4;
/**
 * A Shift-drag, or a one-finger drag from a Selected Grain, of this many pixels pulls a Grain out
 * as far as a pinch-and-drag of one image height.
 */
const MOUSE_PX_PER_VIEW_HEIGHT = 600;
/** A fist made within this time of the last fist made is a double fist: it resets the camera. */
const DOUBLE_FIST_WINDOW_MS = 700;
/** Both Presenter hands must hold a fist this long for a Full reset. */
const FULL_RESET_HOLD_MS = 1000;
/**
 * After the Mode carousel switches the Mode, only a fist acts for this long, so the hand leaving the
 * V-sign does nothing in the new Mode; a Pose made in that time acts only once made again.
 */
const MODE_COOLDOWN_MS = 400;
const COLOUR_MODES: readonly ColourMode[] = ["ipfX", "ipfY", "ipfZ", "phase", "random"];
const MODES: readonly Mode[] = ["navigate", "pick", "slice"];

function isometricCamera(): CameraState {
  return { azimuthRad: Math.PI / 4, polarRad: Math.acos(1 / Math.sqrt(3)), distanceRel: 3 };
}

/**
 * The view state a Microstructure starts with: nothing picked, assembled, no Slice plane. The
 * Mode, camera, colour mode, cursor, tracked hands, their Poses and the frozen flag carry over.
 */
function grainViewOfNewMicrostructure(): Omit<
  ViewState,
  | "page"
  | "mode"
  | "camera"
  | "colourMode"
  | "cursor"
  | "hands"
  | "poses"
  | "frozen"
  | "modeCarousel"
  | "fullResetProgress"
> {
  return {
    highlightedGrainId: null,
    selectedGrainId: null,
    earlierSelectedGrains: [],
    grainsPuttingBack: [],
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

/**
 * The Poses of update with those of the hands in snappedIds taken out: the fist, pinch or thumb a
 * Shutter's C closes into is the Shutter's, not a Pose that freezes the view or picks.
 */
function withoutSnappedPoses(update: PoseUpdate, snappedIds: Set<number>): PoseUpdate {
  const heldPoses = [...update.heldPoses];
  const presenterPoses = update.presenterPoses.map((pose, i) => {
    const id = update.presenterHands[i]?.id;
    if (pose === null || id === undefined || !snappedIds.has(id)) {
      return pose;
    }
    const held = heldPoses.indexOf(pose);
    if (held !== -1) {
      heldPoses.splice(held, 1);
    }
    return null;
  });
  return { ...update, presenterPoses, heldPoses };
}

export function createSession(
  { grainAt, radiusUm = () => 1, page = "visualize", canOpen = () => true }: SessionDependencies = {
    grainAt: () => null,
  },
): Session {
  const goal = isometricCamera();
  const view: ViewState = {
    page,
    mode: "navigate",
    camera: isometricCamera(),
    colourMode: "ipfZ",
    cursor: null,
    ...grainViewOfNewMicrostructure(),
    hands: { presenter: [], ignored: [] },
    poses: [],
    frozen: false,
    modeCarousel: null,
    fullResetProgress: 0,
  };
  const poseTracker = createPoseTracker();
  const navigator = createNavigator();
  const palmPush = createPalmPushDetector();
  const exploder = createExploder();
  const slicer = createSlicer();
  let thumbSwipe = createThumbSwipeDetector();
  let stillPalms = createStillPalms();
  let shutter = createShutter();
  let modeCarousel = createModeCarouselTracker();
  let dragFromPx: { xPx: number; yPx: number } | null = null;
  /** How far the mouse has moved since it was pressed, in pixels along x plus y. */
  let dragLengthPx = 0;
  /** The Pull-out of the Grain a Shift-press added, while the mouse that added it is held. */
  let mousePullFromUm: [number, number, number] | null = null;
  /** The Pull-out of the Grain a one-finger drag from a Selected Grain is pulling, while it drags. */
  let touchPullFromUm: [number, number, number] | null = null;
  /** The Explode amount when the two fingers now Exploding began. */
  let touchExplodeFrom = 0;
  /** The Slice plane when the fingers now moving it began. */
  let touchSliceFrom: SlicePlane = horizontalSlicePlane();
  /** The tracking id of the hand whose pointing finger put the cursor where it is; null for the mouse or none. */
  let cursorHandId: number | null = null;
  /** When each Presenter hand last made a fist that did not complete a double fist, by tracking id. */
  const lastFistMsById = new Map<number, number>();
  let fistWasHeld = false;
  let pinchWasHeld = false;
  let littleFingerWasHeld = false;
  let cooldownUntilMs = -Infinity;
  /** When both Presenter hands last began to hold a fist together, while they still do. */
  let bothFistsFromMs: number | null = null;
  /** The held Pose of each Presenter hand when last seen, by tracking id. */
  const heldById = new Map<number, Pose | null>();
  /**
   * Presenter hands whose held Pose was made during the Mode cooldown, or that pushed open the
   * Microstructure shown, by tracking id: they act again once they make another Pose.
   */
  const deadIds = new Set<number>();
  /** The Pull-out when the pinch now held in Pick began, while there is one. */
  let pinchFromUm: [number, number, number] | null = null;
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
      case "fullReset": {
        // Turn the camera by whole turns, which shows nothing, so it eases back the short way
        // round to exactly the camera the Microstructure opened with.
        const isometric = isometricCamera();
        const turns = Math.round((view.camera.azimuthRad - isometric.azimuthRad) / (2 * Math.PI));
        view.camera.azimuthRad -= turns * 2 * Math.PI;
        Object.assign(goal, isometric);
        // The Explode and every Pull-out ease back, as the camera does.
        apply({ type: "selectGrain", grainId: null });
        const opened = grainViewOfNewMicrostructure();
        Object.assign(view, opened, {
          mode: "navigate",
          cursor: null,
          frozen: false,
          easedExplodeAmount: view.easedExplodeAmount,
          grainsPuttingBack: view.grainsPuttingBack,
        });
        cursorHandId = null;
        pinchFromUm = null;
        drag = null;
        return;
      }
      case "nextColourMode": {
        const next = (COLOUR_MODES.indexOf(view.colourMode) + 1) % COLOUR_MODES.length;
        view.colourMode = COLOUR_MODES[next] ?? view.colourMode;
        return;
      }
      case "nextMicrostructure":
      case "previousMicrostructure":
        // They move the Import page's carousel, which the view state does not hold.
        return;
      case "openMicrostructure":
        if (!canOpen()) {
          return;
        }
        // A Microstructure opens clean, in Navigate from the isometric view (as a Full reset
        // returns to), in the same colour mode.
        Object.assign(goal, isometricCamera());
        Object.assign(view, grainViewOfNewMicrostructure(), {
          page: "visualize",
          mode: "navigate",
          camera: isometricCamera(),
          cursor: null,
          frozen: false,
        });
        return;
      case "pageBack":
        // The Mode carousel, the Full reset and a still palm belong to the Visualize page: one in progress is dropped.
        Object.assign(view, {
          page: "import",
          cursor: null,
          highlightedGrainId: null,
          modeCarousel: null,
          fullResetProgress: 0,
        });
        modeCarousel = createModeCarouselTracker();
        stillPalms = createStillPalms();
        shutter = createShutter();
        thumbSwipe = createThumbSwipeDetector();
        bothFistsFromMs = null;
        cursorHandId = null;
        pinchFromUm = null;
        drag = null;
        return;
      case "highlightGrain":
        view.highlightedGrainId = command.grainId;
        return;
      case "selectGrain":
        // A new selection sends the group back; the Pull-out belongs to the Grain it moved, so
        // the last Grain keeps it only if it stays selected.
        view.earlierSelectedGrains.forEach(({ grainId, easedPullOutOffsetUm }) => easeBack(grainId, easedPullOutOffsetUm));
        view.earlierSelectedGrains = [];
        if (command.grainId !== view.selectedGrainId) {
          if (view.selectedGrainId !== null) {
            easeBack(view.selectedGrainId, view.easedPullOutOffsetUm);
          }
          makeLast(command.grainId, [0, 0, 0]);
        }
        return;
      case "addGrain": {
        if (command.grainId === view.selectedGrainId) {
          return;
        }
        const earlier = view.earlierSelectedGrains.find(({ grainId }) => grainId === command.grainId);
        view.earlierSelectedGrains = view.earlierSelectedGrains.filter((grain) => grain !== earlier);
        if (view.selectedGrainId !== null) {
          view.earlierSelectedGrains.push({
            grainId: view.selectedGrainId,
            pullOutOffsetUm: view.pullOutOffsetUm,
            easedPullOutOffsetUm: view.easedPullOutOffsetUm,
          });
        }
        makeLast(command.grainId, earlier?.pullOutOffsetUm ?? [0, 0, 0], earlier?.easedPullOutOffsetUm);
        return;
      }
      case "putBack": {
        if (view.selectedGrainId === null) {
          return;
        }
        easeBack(view.selectedGrainId, view.easedPullOutOffsetUm);
        const previous = view.earlierSelectedGrains.pop();
        makeLast(previous?.grainId ?? null, previous?.pullOutOffsetUm ?? [0, 0, 0], previous?.easedPullOutOffsetUm);
        return;
      }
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
      case "setMode":
        view.mode =
          command.type === "setMode" ? command.mode : (MODES[(MODES.indexOf(view.mode) + 1) % MODES.length] ?? view.mode);
        // The cursor and the Highlighted Grain belong to pointing in Pick, and the new Mode starts
        // assembled (eased there); the Selected Grains stay where they were let go, and the Slice
        // plane, camera and colour mode are kept.
        view.cursor = null;
        view.highlightedGrainId = null;
        view.explodeAmount = 0;
        return;
    }
  }

  /** Ease grainId, no longer selected, back into its place from where it is shown now. */
  function easeBack(grainId: number, easedPullOutOffsetUm: [number, number, number]): void {
    view.grainsPuttingBack = [
      ...view.grainsPuttingBack.filter((grain) => grain.grainId !== grainId),
      { grainId, easedPullOutOffsetUm },
    ];
  }

  /**
   * Make grainId (none for null) the last Selected Grain with the Pull-out pullOutOffsetUm, shown
   * from easedPullOutOffsetUm, or from where it is easing back from, or from its place. A pinch
   * still dragging the Grain that was last drags nothing more.
   */
  function makeLast(
    grainId: number | null,
    pullOutOffsetUm: [number, number, number],
    easedPullOutOffsetUm?: [number, number, number],
  ): void {
    const puttingBack = view.grainsPuttingBack.find((grain) => grain.grainId === grainId);
    view.grainsPuttingBack = view.grainsPuttingBack.filter((grain) => grain !== puttingBack);
    view.selectedGrainId = grainId;
    view.pullOutOffsetUm = grainId === null ? [0, 0, 0] : pullOutOffsetUm;
    view.easedPullOutOffsetUm =
      grainId === null ? [0, 0, 0] : (easedPullOutOffsetUm ?? puttingBack?.easedPullOutOffsetUm ?? [0, 0, 0]);
    pinchFromUm = null;
    drag = null;
  }

  /** Move the cursor to point (null: remove it) and highlight the Grain under it. */
  function pointAt(point: ViewPoint | null): Command[] {
    view.cursor = point;
    const grainId = point === null ? null : grainAt(point);
    if (grainId === view.highlightedGrainId) {
      return [];
    }
    return applied([{ type: "highlightGrain", grainId }]);
  }

  /** Highlight the Grain under a finger that touched point; a finger does not point, so it leaves no cursor. */
  function touchAt(point: ViewPoint): Command[] {
    const commands = pointAt(point);
    view.cursor = null;
    return commands;
  }

  /** The view state as a Command made now may take it. */
  function commandContext(): CommandContext {
    return { ...view, radiusUm: radiusUm() };
  }

  /** The Command of a discrete Gesture in the current Mode, as GESTURE_COMMANDS maps it; none if it has none. */
  function gestureCommands(gesture: DiscreteGesture): Command[] {
    const command = GESTURE_COMMANDS[gesture][view.mode]?.(commandContext());
    return command === undefined ? [] : [command];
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
    return pullOutCommands(pinchFromUm, rightImageHeights, upImageHeights);
  }

  /**
   * Move the last Selected Grain from fromUm along the camera's right and up by a drag of that
   * many image (or view) heights.
   */
  function pullOutCommands(fromUm: [number, number, number], rightImageHeights: number, upImageHeights: number): Command[] {
    const { azimuthRad: a, polarRad: p, distanceRel } = view.camera;
    const right = [-Math.sin(a), Math.cos(a), 0];
    const up = [-Math.cos(p) * Math.cos(a), -Math.cos(p) * Math.sin(a), Math.sin(p)];
    const umPerImageHeight = PULL_OUT_PER_IMAGE_HEIGHT * distanceRel * radiusUm();
    const offsetUm = fromUm.map(
      (value, axis) =>
        value + ((right[axis] ?? 0) * rightImageHeights + (up[axis] ?? 0) * upImageHeights) * umPerImageHeight,
    ) as [number, number, number];
    if (offsetUm.every((value, axis) => value === view.pullOutOffsetUm[axis])) {
      return [];
    }
    return applied([{ type: "pullOut", offsetUm }]);
  }

  /** Orbit for a drag of a mouse or a finger by (rightPx, downPx) on the screen. */
  function orbitCommands([rightPx, downPx]: [number, number]): Command[] {
    // Dragging right turns the Microstructure right, so the camera goes left; dragging
    // down tips its top towards the viewer, so the camera goes up.
    return applied([{
      type: "orbit",
      deltaAzimuthRad: -rightPx * ORBIT_RAD_PER_PX,
      deltaPolarRad: -downPx * ORBIT_RAD_PER_PX,
    }]);
  }

  function mouseCommands(input: MouseInput): Command[] {
    switch (input.kind) {
      case "pointerDown": {
        dragFromPx = { xPx: input.xPx, yPx: input.yPx };
        dragLengthPx = 0;
        // A Shift-press on a Grain in Pick adds it at once, so the drag that follows pulls it out.
        const added = input.shift === true && view.mode === "pick" ? applied(gestureCommands("pinchBesideStillPalm")) : [];
        mousePullFromUm = added.length > 0 ? view.pullOutOffsetUm : null;
        return added;
      }
      case "pointerUp": {
        const clicked = dragFromPx !== null && dragLengthPx < CLICK_SLOP_PX && mousePullFromUm === null;
        dragFromPx = null;
        mousePullFromUm = null;
        return clicked && view.mode === "pick" ? applied(gestureCommands("pinch")) : [];
      }
      case "pointerMove": {
        if (dragFromPx !== null && mousePullFromUm !== null) {
          // Screen y runs down.
          return pullOutCommands(
            mousePullFromUm,
            (input.xPx - dragFromPx.xPx) / MOUSE_PX_PER_VIEW_HEIGHT,
            -(input.yPx - dragFromPx.yPx) / MOUSE_PX_PER_VIEW_HEIGHT,
          );
        }
        if (dragFromPx === null) {
          cursorHandId = null;
          return view.mode === "pick" ? pointAt(input.at) : [];
        }
        dragLengthPx += Math.abs(input.xPx - dragFromPx.xPx) + Math.abs(input.yPx - dragFromPx.yPx);
        const commands = orbitCommands([input.xPx - dragFromPx.xPx, input.yPx - dragFromPx.yPx]);
        dragFromPx = { xPx: input.xPx, yPx: input.yPx };
        return commands;
      }
      case "wheel": {
        return applied([{ type: "zoom", factor: ZOOM_FACTOR_PER_100_PX ** (input.deltaYPx / 100) }]);
      }
    }
  }

  /**
   * Move the cursor to the tip of a pointing finger and highlight the Grain under it. A hand that
   * has started to change shape leaves the cursor where it was, so a point turning into a pinch
   * selects the Grain it pointed at; the pointing hand holding another Pose, or leaving, removes
   * a cursor it put there, whatever the other hand does (it may hold a palm for multi-Pick).
   */
  function pickCommands(update: PoseUpdate): Command[] {
    const pointing = update.presenterHands.find(
      ({ id, shown }, i) => shown === "point" && update.presenterPoses[i] === "point" && !deadIds.has(id),
    );
    const tip = pointing?.smoothed.landmarks[INDEX_TIP];
    if (pointing !== undefined && tip !== undefined) {
      // The view is a mirror of the camera image, like the hand overlay.
      cursorHandId = pointing.id;
      return pointAt({ xRel: 1 - tip.x, yRel: tip.y });
    }
    // Hands take away only a cursor they put there, so the mouse still picks with the webcam on.
    if (cursorHandId === null) {
      return [];
    }
    const i = update.presenterHands.findIndex(({ id }) => id === cursorHandId);
    const pose = update.presenterPoses[i] ?? null;
    if (i !== -1 && (pose === null || pose === "point" || pose === "pinch")) {
      return [];
    }
    cursorHandId = null;
    return pointAt(null);
  }

  /** The Commands of one touch gesture on the page and in the Mode shown. */
  function touchCommands(gesture: TouchGesture): Command[] {
    if (view.page === "import") {
      return gesture.type === "dragEnd" ? swipeCommands(gesture.totalPx) : [];
    }
    switch (gesture.type) {
      case "tap":
        return view.mode === "pick" ? [...touchAt(gesture.at), ...applied(gestureCommands("pinch"))] : [];
      case "longPress":
        return view.mode === "pick" ? [...touchAt(gesture.at), ...applied(gestureCommands("pinchBesideStillPalm"))] : [];
      case "doubleTap":
        return view.mode === "navigate"
          ? applied(gestureCommands("doubleFist"))
          : touchCommands({ type: "tap", at: gesture.at });
      case "drag":
        return touchDragCommands(gesture);
      case "dragEnd":
        return [];
      case "twoFingers":
        return twoFingerCommands(gesture);
    }
  }

  /**
   * On the Import page, a finger swept sideways by [rightPx, downPx] moves the carousel, as the
   * arrow keys do: to the left for the next Microstructure, to the right for the previous.
   */
  function swipeCommands([rightPx, downPx]: [number, number]): Command[] {
    if (Math.abs(rightPx) < SWIPE_MIN_PX || Math.abs(rightPx) < SWIPE_MIN_SIDEWAYS_RATIO * Math.abs(downPx)) {
      return [];
    }
    return [{ type: rightPx < 0 ? "nextMicrostructure" : "previousMicrostructure" }];
  }

  /** Set the Slice plane to plane, unless it is that plane already (or none, and plane the horizontal one). */
  function slicePlaneCommands(plane: SlicePlane): Command[] {
    return samePlaneOrNone(plane, view.slicePlane ?? horizontalSlicePlane())
      ? []
      : applied([{ type: "setSlicePlane", plane }]);
  }

  /** commands, applied. */
  function applied(commands: Command[]): Command[] {
    commands.forEach(apply);
    return commands;
  }

  /**
   * Two fingers: in Navigate they zoom as they spread or close, as two open hands do, and spin
   * the camera as they twist; in Pick they Explode the Grains as they spread and reassemble them
   * as they close, as two open palms do; in Slice they tilt the Slice plane as they twist, as a
   * tilting palm does.
   */
  function twoFingerCommands(gesture: Extract<TouchGesture, { type: "twoFingers" }>): Command[] {
    switch (view.mode) {
      case "navigate": {
        const commands: Command[] = [];
        // Spreading the fingers brings the Microstructure closer: the camera distance shrinks.
        if (Math.abs(Math.log(gesture.stepSpreadRatio)) > 1e-9) {
          commands.push({ type: "zoom", factor: 1 / gesture.stepSpreadRatio });
        }
        // Twisting clockwise turns the Microstructure right, as dragging right does: the camera goes left.
        if (Math.abs(gesture.stepTwistRad) > 1e-9) {
          commands.push({ type: "orbit", deltaAzimuthRad: -gesture.stepTwistRad * SPIN_RAD_PER_TWIST_RAD, deltaPolarRad: 0 });
        }
        return applied(commands);
      }
      case "pick": {
        if (gesture.first) {
          touchExplodeFrom = view.explodeAmount;
        }
        const amount = clamp(
          touchExplodeFrom + EXPLODE_PER_SPREAD_DOUBLING * Math.log2(gesture.totalSpreadRatio),
          0,
          MAX_EXPLODE_AMOUNT,
        );
        return amount === view.explodeAmount ? [] : applied([{ type: "explode", amount }]);
      }
      case "slice": {
        if (gesture.first) {
          touchSliceFrom = view.slicePlane ?? horizontalSlicePlane();
        }
        return slicePlaneCommands(slicePlaneTilted(touchSliceFrom, gesture.totalTwistRad));
      }
    }
  }

  /**
   * A one-finger drag: in Navigate it orbits as a mouse drag does; in Pick, from a Selected Grain,
   * it makes that Grain the last one and pulls it out as a Shift-drag does, and elsewhere does
   * nothing.
   */
  function touchDragCommands(gesture: Extract<TouchGesture, { type: "drag" }>): Command[] {
    switch (view.mode) {
      case "navigate":
        return orbitCommands(gesture.stepPx);
      case "pick": {
        const commands: Command[] = [];
        if (gesture.first) {
          const grainId = grainAt(gesture.startAt);
          const selected = grainId !== null && selectedGrainIds(view).includes(grainId);
          if (selected && grainId !== view.selectedGrainId) {
            const command: Command = { type: "addGrain", grainId };
            apply(command);
            commands.push(command);
          }
          touchPullFromUm = selected ? view.pullOutOffsetUm : null;
        }
        if (touchPullFromUm === null) {
          return commands;
        }
        const [rightPx, downPx] = gesture.totalPx;
        return [
          ...commands,
          ...pullOutCommands(touchPullFromUm, rightPx / MOUSE_PX_PER_VIEW_HEIGHT, -downPx / MOUSE_PX_PER_VIEW_HEIGHT),
        ];
      }
      case "slice": {
        if (gesture.first) {
          touchSliceFrom = view.slicePlane ?? horizontalSlicePlane();
        }
        // Up the view moves the plane up along its normal; sideways does nothing.
        const offsetRel = clamp(
          touchSliceFrom.offsetRel - gesture.totalRel[1] * SLICE_REL_PER_VIEW_HEIGHT,
          -MAX_SLICE_OFFSET_REL,
          MAX_SLICE_OFFSET_REL,
        );
        return slicePlaneCommands({ normal: touchSliceFrom.normal, offsetRel });
      }
    }
  }

  /**
   * On the Import page, a swipe of an open hand moves the carousel and a palm push opens the
   * centred Microstructure.
   */
  function carouselCommands(update: PoseUpdate, frame: HandFrame): Command[] {
    const hands: NavigatingHand[] = update.presenterHands.map(({ id, smoothed, shown }, i) => {
      const pose = update.presenterPoses[i] ?? null;
      return { id, smoothed, pose: shown === pose ? pose : null };
    });
    const pushedId = palmPush.update(frame.timeMs, frame.imageAspect, hands);
    if (pushedId !== null && canOpen()) {
      const command: Command = { type: "openMicrostructure" };
      apply(command);
      // The pushing palm is withdrawn afterwards, however slowly: it moves nothing on the view it
      // opened until it leaves or makes another Pose, as a Pose made in the Mode cooldown.
      heldById.set(pushedId, "openPalm");
      deadIds.add(pushedId);
      return [command];
    }
    return navigator
      .update(frame.timeMs, frame.imageAspect, hands)
      .filter(({ type }) => type === "nextMicrostructure" || type === "previousMicrostructure");
  }

  const touchRecognizer = createTouchRecognizer();

  return {
    view,
    handleMouse: mouseCommands,
    handleTouch: (input) => touchRecognizer.update(input).flatMap(touchCommands),
    handleKey(input) {
      const keyCommands = view.page === "import" ? IMPORT_KEY_COMMANDS : KEY_COMMANDS;
      const command = keyCommands[input.key]?.(commandContext());
      if (command === undefined || (command.type === "openMicrostructure" && !canOpen())) {
        return [];
      }
      return applied([command]);
    },
    run: apply,
    showNewMicrostructure() {
      Object.assign(view, grainViewOfNewMicrostructure());
    },
    handleHands(frame) {
      view.hands = presenterHands(frame);
      const tracked = poseTracker.update(frame.timeMs, frame.imageAspect, view.hands.presenter);
      view.poses = tracked.presenterPoses;
      if (view.page === "import") {
        return carouselCommands(tracked, frame);
      }
      const stillPalmIds = stillPalms.update(
        frame.timeMs,
        frame.imageAspect,
        tracked.presenterHands.map(({ id, smoothed, shown }, i) => ({
          id,
          smoothed,
          pose: shown === tracked.presenterPoses[i] ? shown : null,
        })),
      );
      const shutterNow = shutter.update(
        frame.timeMs,
        frame.imageAspect,
        tracked.presenterHands.map(({ id, smoothed }, i) => ({ id, smoothed, held: tracked.presenterPoses[i] ?? null })),
        stillPalmIds,
      );
      const update = withoutSnappedPoses(tracked, shutterNow.snappedIds);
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
      // On the edges of a held fist only, so a freeze from the F key outlasts fist-less frames.
      if (fistHeld && !fistWasHeld && !view.frozen) {
        commands.push(...gestureCommands("fist"));
      } else if (!fistHeld && fistWasHeld && view.frozen) {
        commands.push(...gestureCommands("fistReleased"));
      }
      fistWasHeld = fistHeld;
      // A double fist is one hand making a fist twice, not a fist from each of two hands.
      for (const id of fistMadeBy) {
        const double = frame.timeMs - (lastFistMsById.get(id) ?? -Infinity) <= DOUBLE_FIST_WINDOW_MS;
        if (double) {
          commands.push(...gestureCommands("doubleFist"));
          lastFistMsById.delete(id);
        } else {
          lastFistMsById.set(id, frame.timeMs);
        }
      }
      // Both fists held together fill the Full reset's progress, which fires it once when full.
      const bothFists = update.presenterPoses.filter((pose) => pose === "fist").length >= 2;
      bothFistsFromMs = bothFists ? (bothFistsFromMs ?? frame.timeMs) : null;
      const fullResetProgress =
        bothFistsFromMs === null ? 0 : Math.min(1, (frame.timeMs - bothFistsFromMs) / FULL_RESET_HOLD_MS);
      if (fullResetProgress === 1 && view.fullResetProgress < 1) {
        commands.push({ type: "fullReset" });
      }
      view.fullResetProgress = fullResetProgress;
      // While frozen only the fist acts, and during the cooldown only the fist; a Pose first held
      // then is swallowed: holding it on does nothing more.
      const gated = inCooldown || fistHeld || view.frozen;
      // A thumb swipe left goes back to the Import page. Not beside a still open palm, which is
      // held for multi-Pick or the Shutter: the hand beside it may briefly read as a thumbs left.
      if (gated || stillPalmIds.size > 0) {
        thumbSwipe.reset();
      }
      const swipedBack =
        !gated &&
        stillPalmIds.size === 0 &&
        thumbSwipe.update(
          frame.timeMs,
          frame.imageAspect,
          update.presenterHands.map(({ id, smoothed, shown }, i) => ({
            id,
            smoothed,
            held: deadIds.has(id) ? null : (update.presenterPoses[i] ?? null),
            shown,
          })),
        );
      if (swipedBack) {
        commands.push(...gestureCommands("thumbSwipeLeft"));
        commands.forEach(apply);
        return commands;
      }
      const littleFingerHeld = update.heldPoses.includes("littleFinger");
      if (littleFingerHeld && !littleFingerWasHeld && !gated) {
        commands.push(...gestureCommands("littleFinger"));
      }
      littleFingerWasHeld = littleFingerHeld;
      // A click while gated is lost, not taken late.
      if (shutterNow.clicked && !gated) {
        commands.push(...gestureCommands("shutter"));
      }
      const pinchHeld = update.heldPoses.includes("pinch");
      const pinchStarts = pinchHeld && !pinchWasHeld && !gated;
      if (!pinchHeld && pinchFromUm !== null) {
        pinchFromUm = null;
        drag = null;
      }
      pinchWasHeld = pinchHeld;
      const carousel = modeCarousel.update(
        frame.timeMs,
        frame.imageAspect,
        update.presenterHands.map(({ id, smoothed, shown }, i) => ({
          id,
          smoothed,
          holdsVSign: update.presenterPoses[i] === "vSign" && !deadIds.has(id),
          showsVSign: shown === "vSign",
        })),
        { blocked: fistHeld || view.frozen, vSignHeld: update.heldPoses.includes("vSign"), mode: view.mode },
      );
      view.modeCarousel = carousel.carousel;
      if (carousel.chosen !== null && carousel.chosen !== view.mode) {
        commands.push({ type: "setMode", mode: carousel.chosen });
        cooldownUntilMs = frame.timeMs + MODE_COOLDOWN_MS;
      }
      commands.forEach(apply);
      const picking = view.mode === "pick" && !view.frozen && frame.timeMs >= cooldownUntilMs;
      if (picking) {
        commands.push(...pickCommands(update));
        // Without a cursor a pinch selects nothing new: it only drags the last Selected Grain. A
        // pinching hand is no open palm, so a still palm is the other hand's.
        if (pinchStarts && view.cursor !== null) {
          commands.push(...applied(gestureCommands(stillPalmIds.size > 0 ? "pinchBesideStillPalm" : "pinch")));
        }
      }
      if (pinchStarts && view.mode === "pick" && view.selectedGrainId !== null) {
        pinchFromUm = view.pullOutOffsetUm;
        const pinching = update.presenterHands.find(
          ({ shown }, i) => shown === "pinch" && update.presenterPoses[i] === "pinch",
        );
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
        // A still palm is held for multi-Pick, not to Explode.
        view.mode === "pick" && !hands.some(({ id }) => stillPalmIds.has(id)) ? hands : [],
        view.explodeAmount,
      );
      explodes.forEach(apply);
      const moves = [
        // A swipe moves the Import page's carousel only, so it cannot change the Microstructure here.
        ...navigator
          .update(frame.timeMs, frame.imageAspect, view.mode === "navigate" ? hands : [])
          .filter(({ type }) => type !== "nextMicrostructure" && type !== "previousMicrostructure"),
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
      const eased = (
        from: [number, number, number],
        to: readonly number[] = [0, 0, 0],
      ): [number, number, number] =>
        from.map((value, axis) => value + ((to[axis] ?? value) - value) * grainStep) as [number, number, number];
      view.easedPullOutOffsetUm = eased(view.easedPullOutOffsetUm, view.pullOutOffsetUm);
      for (const grain of view.earlierSelectedGrains) {
        grain.easedPullOutOffsetUm = eased(grain.easedPullOutOffsetUm, grain.pullOutOffsetUm);
      }
      // A Grain put back leaves the list once it is shown in its place.
      view.grainsPuttingBack = view.grainsPuttingBack
        .map(({ grainId, easedPullOutOffsetUm }) => ({ grainId, easedPullOutOffsetUm: eased(easedPullOutOffsetUm) }))
        .filter(({ easedPullOutOffsetUm }) => Math.hypot(...easedPullOutOffsetUm) > PUT_BACK_DONE_REL * radiusUm());
    },
  };
}
