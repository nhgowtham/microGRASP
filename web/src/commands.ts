/**
 * Commands: the viewer operations, and the one typed table that maps each discrete Gesture,
 * in each Mode, to its Command, with the keys that trigger the same Commands. Continuous
 * motions (orbit, spin, zoom, swipe, Explode, Pull-out drag and the Slice plane) make their
 * Commands in their own modules (navigate.ts, explode.ts, slice.ts and the Session). Pure data
 * and types, with no DOM or three.js.
 */

/** A point on the view, as fractions of its width from the left and its height from the top. */
export interface ViewPoint {
  xRel: number;
  yRel: number;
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
  /**
   * Put the view back as the Microstructure opened: the camera eased to isometric, nothing
   * Selected or Highlighted, assembled with no Pull-out, no Slice plane, not frozen, in Navigate Mode.
   */
  | { type: "fullReset" }
  | { type: "nextColourMode" }
  /** Move the Import page's carousel to the next or previous Microstructure in the Gallery. */
  | { type: "nextMicrostructure" }
  | { type: "previousMicrostructure" }
  /** Open the centred Microstructure on the Visualize page, in Navigate Mode with nothing picked. */
  | { type: "openMicrostructure" }
  /** Go back from the Visualize page to the Import page. */
  | { type: "pageBack" }
  | { type: "highlightGrain"; grainId: number | null }
  /** Make grainId the only Selected Grain (none for null); the Grains selected before ease back. */
  | { type: "selectGrain"; grainId: number | null }
  /** 0 is assembled; larger amounts move Grains further out. */
  | { type: "explode"; amount: number }
  /** Offset of the last Selected Grain from its place, in µm in the sample frame (x, y, z). */
  | { type: "pullOut"; offsetUm: [number, number, number] }
  | { type: "setSlicePlane"; plane: SlicePlane | null }
  /** Hold the view as it is while a fist is held, and let it go again. */
  | { type: "freeze" }
  | { type: "unfreeze" }
  /** Save a picture of the view as it is; changes no view state. */
  | { type: "snapshot" }
  /**
   * Move to the next Mode: Navigate, Pick, Slice, then Navigate again. Clears the cursor and the
   * Highlighted Grain and puts Explode back to zero; keeps the rest of the view, Pull-outs too.
   */
  | { type: "nextMode" }
  /** Switch to mode, chosen on the Mode carousel, as nextMode switches. */
  | { type: "setMode"; mode: Mode }
  /**
   * Add grainId to the Selected Grains as the last one, keeping the others where they were let
   * go; a Grain already selected becomes the last one, keeping its Pull-out.
   */
  | { type: "addGrain"; grainId: number }
  /** Ease the last Selected Grain back into its place and deselect it; the one before is last again. */
  | { type: "putBack" };

/** The two pages of the app: choosing a Microstructure, and showing the chosen one. */
export type Page = "import" | "visualize";

/** The interaction context that decides what a Gesture means: chosen on the Mode carousel, or stepped through with the V key. */
export type Mode = "navigate" | "pick" | "slice";

/** The discrete Gestures of the Visualize page: a Pose made (held for the dwell time) or let go, or a double fist. */
export type DiscreteGesture =
  | "fist"
  | "fistReleased"
  | "doubleFist"
  | "pinch"
  /** A pinch made while the other Presenter hand holds a still open palm. */
  | "pinchBesideStillPalm"
  | "littleFinger"
  /** A C or L of thumb and index snapped shut beside the other Presenter hand's still open palm. */
  | "shutter"
  /** A held thumbs left moved to the presenter's left (see thumb-swipe.ts). */
  | "thumbSwipeLeft";

/** What a Command may take from the view state when it is made. */
export interface CommandContext {
  highlightedGrainId: number | null;
  selectedGrainId: number | null;
  frozen: boolean;
  explodeAmount: number;
  pullOutOffsetUm: [number, number, number];
  slicePlane: SlicePlane | null;
  /** The radius of the shown Microstructure's bounding sphere, in µm. */
  radiusUm: number;
}

/** Makes a Command from the view state as it is; none where it would do nothing. */
export type CommandOf = (context: CommandContext) => Command | undefined;

const always =
  (command: Command): CommandOf =>
  () =>
    command;

function inEveryMode(command: Command): Record<Mode, CommandOf> {
  return { navigate: always(command), pick: always(command), slice: always(command) };
}

/** Each discrete Gesture's Command in each Mode; a Mode it has no Command in is left out. */
export const GESTURE_COMMANDS: Readonly<Record<DiscreteGesture, Partial<Record<Mode, CommandOf>>>> = {
  fist: inEveryMode({ type: "freeze" }),
  fistReleased: inEveryMode({ type: "unfreeze" }),
  doubleFist: inEveryMode({ type: "resetCamera" }),
  // A pinch makes the Highlighted Grain the Selected Grain; over the background it does nothing.
  pinch: {
    pick: ({ highlightedGrainId }) =>
      highlightedGrainId === null ? undefined : { type: "selectGrain", grainId: highlightedGrainId },
  },
  // Beside a still open palm, a pinch adds the Highlighted Grain to the Selected Grains.
  pinchBesideStillPalm: {
    pick: ({ highlightedGrainId }) =>
      highlightedGrainId === null ? undefined : { type: "addGrain", grainId: highlightedGrainId },
  },
  shutter: inEveryMode({ type: "snapshot" }),
  // As the Back button and Esc.
  thumbSwipeLeft: inEveryMode({ type: "pageBack" }),
  // The little finger alone puts the last Selected Grain back.
  littleFinger: {
    pick: ({ selectedGrainId }) => (selectedGrainId === null ? undefined : { type: "putBack" }),
  },
};

/** How far one press of ↑ or ↓ moves the Slice plane, in bounding-sphere radii. */
const SLICE_KEY_STEP_REL = 0.1;
/** The Slice plane stays within the Microstructure's bounding sphere, whatever moves it. */
export const MAX_SLICE_OFFSET_REL = 1;
/** The sample axes a turning Slice plane's normal passes through, in turn: z, x, y. */
export const SLICE_AXIS_PATH = [2, 0, 1] as const;

/** The Slice plane a Microstructure without one starts from: horizontal, through its centre. */
export function horizontalSlicePlane(): SlicePlane {
  return { normal: [0, 0, 1], offsetRel: 0 };
}

/** The Slice plane moved along its normal by stepRel, starting from a horizontal one through the centre. */
function slicePlaneMoved({ slicePlane }: CommandContext, stepRel: number): Command {
  const plane = slicePlane ?? horizontalSlicePlane();
  const offsetRel = Math.min(MAX_SLICE_OFFSET_REL, Math.max(-MAX_SLICE_OFFSET_REL, plane.offsetRel + stepRel));
  return { type: "setSlicePlane", plane: { normal: plane.normal, offsetRel } };
}

/** The Slice plane turned to the next sample axis along SLICE_AXIS_PATH; its offset is kept. */
function slicePlaneTurned({ slicePlane }: CommandContext): Command {
  const plane = slicePlane ?? horizontalSlicePlane();
  const magnitudes = plane.normal.map(Math.abs);
  const nearestAxis = magnitudes.indexOf(Math.max(...magnitudes));
  const pathIndex = SLICE_AXIS_PATH.findIndex((axis) => axis === nearestAxis);
  const next = SLICE_AXIS_PATH[(pathIndex + 1) % SLICE_AXIS_PATH.length] ?? 2;
  const normal: [number, number, number] = [next === 0 ? 1 : 0, next === 1 ? 1 : 0, next === 2 ? 1 : 0];
  return { type: "setSlicePlane", plane: { normal, offsetRel: plane.offsetRel } };
}

/** The keys of the Import page, named as KeyboardEvent.key names them. */
export const IMPORT_KEY_COMMANDS: Readonly<Partial<Record<string, CommandOf>>> = {
  // As a swipe.
  ArrowRight: always({ type: "nextMicrostructure" }),
  ArrowLeft: always({ type: "previousMicrostructure" }),
  Enter: always({ type: "openMicrostructure" }),
};

/**
 * Keys of the Visualize page that trigger the same Commands as the Gestures, so the viewer can be
 * driven without a webcam. Letters are lower case; the arrow keys are named as KeyboardEvent.key
 * names them.
 */
export const KEY_COMMANDS: Readonly<Partial<Record<string, CommandOf>>> = {
  c: always({ type: "nextColourMode" }),
  // As the Back button and a thumb swipe left.
  Escape: always({ type: "pageBack" }),
  // As the Shutter.
  s: always({ type: "snapshot" }),
  // Steps through the Modes, as the Mode carousel chooses them; lets the mouse reach Pick Mode without a webcam.
  v: always({ type: "nextMode" }),
  // As a held fist, and opening it.
  f: ({ frozen }) => ({ type: frozen ? "unfreeze" : "freeze" }),
  // As a double fist.
  i: always({ type: "resetCamera" }),
  // As both fists held.
  r: always({ type: "fullReset" }),
  // As two open palms spreading apart in Pick, or coming back together.
  e: ({ explodeAmount }) => ({ type: "explode", amount: explodeAmount > 0 ? 0 : 1 }),
  // As a pinch-and-drag: the Selected Grain up by one bounding radius, or back into its place.
  p: ({ selectedGrainId, pullOutOffsetUm, radiusUm }) =>
    selectedGrainId === null
      ? undefined
      : {
          type: "pullOut",
          offsetUm: pullOutOffsetUm.some((value) => value !== 0) ? [0, 0, 0] : [0, 0, radiusUm],
        },
  // As an open palm raised or lowered, and tilted, in Slice.
  ArrowUp: (context) => slicePlaneMoved(context, SLICE_KEY_STEP_REL),
  ArrowDown: (context) => slicePlaneMoved(context, -SLICE_KEY_STEP_REL),
  t: slicePlaneTurned,
};
