/**
 * Session: turns input into Commands and keeps the view state. Pure logic, with no DOM or
 * three.js, so it can be tested by replaying input. This slice handles mouse orbit and zoom,
 * the colour-mode key, and keeps the Presenter hands of each hand frame from the tracker.
 */
import type { ColourMode } from "./bundle";
import { presenterHands, type HandFrame, type Hands } from "./hands";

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

export type Command =
  | { type: "orbit"; deltaAzimuthRad: number; deltaPolarRad: number }
  /** Multiply the camera distance by factor (> 1 moves away). */
  | { type: "zoom"; factor: number }
  | { type: "nextColourMode" };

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
  /** The camera as shown now, damped towards where the Commands sent it. */
  camera: CameraState;
  /** How the Grains are coloured. */
  colourMode: ColourMode;
  /** The hands of the latest hand frame: Presenter hands, and ignored ones to mark. */
  hands: Hands;
}

export interface Session {
  readonly view: ViewState;
  /** Handle one mouse input and return the Commands it triggered (already applied). */
  handleMouse(input: MouseInput): Command[];
  /** Handle one key press and return the Commands it triggered (already applied). */
  handleKey(input: KeyInput): Command[];
  /** Take one hand frame from the tracker, keeping only its Presenter hands. */
  handleHands(frame: HandFrame): void;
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
const COLOUR_MODES: readonly ColourMode[] = ["ipfX", "ipfY", "ipfZ", "phase", "random"];
const NEXT_COLOUR_MODE_KEY = "c";

function isometricCamera(): CameraState {
  return { azimuthRad: Math.PI / 4, polarRad: Math.acos(1 / Math.sqrt(3)), distanceRel: 3 };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function createSession(): Session {
  const goal = isometricCamera();
  const view: ViewState = {
    camera: isometricCamera(),
    colourMode: "ipfZ",
    hands: { presenter: [], ignored: [] },
  };
  let dragFromPx: { xPx: number; yPx: number } | null = null;

  function apply(command: Command): void {
    switch (command.type) {
      case "orbit":
        goal.azimuthRad += command.deltaAzimuthRad;
        goal.polarRad = clamp(
          goal.polarRad + command.deltaPolarRad,
          POLAR_MARGIN_RAD,
          Math.PI - POLAR_MARGIN_RAD,
        );
        break;
      case "zoom":
        goal.distanceRel = clamp(goal.distanceRel * command.factor, MIN_DISTANCE_REL, MAX_DISTANCE_REL);
        break;
      case "nextColourMode": {
        const next = (COLOUR_MODES.indexOf(view.colourMode) + 1) % COLOUR_MODES.length;
        view.colourMode = COLOUR_MODES[next] ?? view.colourMode;
        break;
      }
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
      const commands: Command[] = input.key === NEXT_COLOUR_MODE_KEY ? [{ type: "nextColourMode" }] : [];
      commands.forEach(apply);
      return commands;
    },
    handleHands(frame) {
      view.hands = presenterHands(frame);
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
