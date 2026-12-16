/**
 * Commands: the viewer operations, and the one typed table that maps each discrete Gesture,
 * in each Mode, to its Command, with the keys that trigger the same Commands. Continuous
 * motions (orbit, spin, zoom, swipe, Explode, Pull-out drag and the Slice plane) make their
 * Commands in their own modules (navigate.ts, explode.ts, slice.ts and the Session). Pure data
 * and types, with no DOM or three.js.
 */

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

/** The discrete Gestures: a Pose made (held for the dwell time) or let go, or a double fist. */
export type DiscreteGesture = "fist" | "fistReleased" | "doubleFist" | "thumbsUp" | "vSign" | "pinch";

/** What a Command may take from the view state when it is made: the Highlighted Grain. */
export interface CommandContext {
  highlightedGrainId: number | null;
}

/** Makes a Command from the view state as it is. */
export type CommandOf = (context: CommandContext) => Command;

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
  thumbsUp: inEveryMode({ type: "snapshot" }),
  vSign: inEveryMode({ type: "nextMode" }),
  // A pinch makes the Highlighted Grain, or none over the background, the Selected Grain.
  pinch: { pick: ({ highlightedGrainId }) => ({ type: "selectGrain", grainId: highlightedGrainId }) },
};

/** Keys that trigger a Command; the arrow keys trigger the same Commands as swipes. */
export const KEY_COMMANDS: Readonly<Partial<Record<string, CommandOf>>> = {
  c: always({ type: "nextColourMode" }),
  ArrowRight: always({ type: "nextMicrostructure" }),
  ArrowLeft: always({ type: "previousMicrostructure" }),
  s: always({ type: "snapshot" }),
  // Lets the mouse reach Pick Mode without a webcam.
  v: always({ type: "nextMode" }),
};
