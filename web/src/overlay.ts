/**
 * Hand overlay: draws the Presenter hands as skeletons over the viewer, mirrored so they move
 * like the presenter's reflection, and a small marker where a hand is being ignored. It is an
 * SVG whose view box is the unit square of normalised image coordinates stretched over the
 * viewer, so it needs no knowledge of the camera or viewer size.
 */
import type { Hands, IgnoredReason, Landmark } from "./hands";
import { strings } from "./strings";

const SVG_NS = "http://www.w3.org/2000/svg";

/** Pairs of MediaPipe hand landmarks joined by a bone: thumb, fingers and palm. */
const BONES: readonly (readonly [number, number])[] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];
const MIDDLE_FINGER_BASE = 9;

const IGNORED_LABEL: Record<IgnoredReason, string> = {
  tooSmall: strings.handIgnoredTooSmall,
  extraHand: strings.handIgnoredExtra,
};

export interface HandOverlay {
  readonly element: SVGSVGElement;
  /** Replace what is drawn with hands. */
  draw(hands: Hands): void;
}

/** A point of the overlay's view box: the landmark mirrored left to right. */
function overlayPoint(landmark: Landmark): string {
  return `${1 - landmark.x} ${landmark.y}`;
}

function path(className: string, d: string): SVGPathElement {
  const element = document.createElementNS(SVG_NS, "path");
  element.setAttribute("class", className);
  element.setAttribute("d", d);
  return element;
}

export function createHandOverlay(): HandOverlay {
  const element = document.createElementNS(SVG_NS, "svg");
  element.setAttribute("class", "hand-overlay");
  element.setAttribute("viewBox", "0 0 1 1");
  element.setAttribute("preserveAspectRatio", "none");
  element.setAttribute("aria-hidden", "true");

  function presenterHand(landmarks: Landmark[]): SVGGElement {
    const group = document.createElementNS(SVG_NS, "g");
    group.setAttribute("class", "presenter-hand");
    const bones = BONES.flatMap(([from, to]) => {
      const a = landmarks[from];
      const b = landmarks[to];
      return a === undefined || b === undefined ? [] : [`M${overlayPoint(a)}L${overlayPoint(b)}`];
    });
    // A zero-length segment with a round cap draws a dot that stays round in the stretched box.
    const joints = landmarks.map((landmark) => `M${overlayPoint(landmark)}l0 0`);
    group.append(path("bones", bones.join("")), path("joints", joints.join("")));
    return group;
  }

  function ignoredMarker(landmarks: Landmark[], reason: IgnoredReason): SVGGElement[] {
    const palm = landmarks[MIDDLE_FINGER_BASE];
    if (palm === undefined) {
      return [];
    }
    const group = document.createElementNS(SVG_NS, "g");
    group.setAttribute("class", "ignored-hand");
    group.dataset.reason = reason;
    const title = document.createElementNS(SVG_NS, "title");
    title.textContent = IGNORED_LABEL[reason];
    group.append(title, path("marker", `M${overlayPoint(palm)}l0 0`));
    return [group];
  }

  return {
    element,
    draw(hands) {
      element.replaceChildren(
        ...hands.presenter.map((hand) => presenterHand(hand.landmarks)),
        ...hands.ignored.flatMap(({ hand, reason }) => ignoredMarker(hand.landmarks, reason)),
      );
    },
  };
}
