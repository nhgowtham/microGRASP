/**
 * HUD: everything drawn over the viewer. The layout is variant A of the HUD prototype (#19),
 * floating corners over a full-screen viewer: the Mode badge large at top centre with the camera
 * message under it, the tutorial (tutorial.ts) top left below the title, the legend and IPF key
 * top right, the Grain info card bottom right with the rehearsal line under it, and the hand
 * overlay (skeletons, ignored-hand dots and their reason tags) over the whole view. Each corner
 * stacks its pieces, so they cannot overlap one another; where the corners sit and how big the
 * pieces are is in the `.hud` rules of style.css, so another layout means changing this module
 * and those rules only.
 */
import type { Bundle, ColourMode, Grain } from "./bundle";
import type { Hands } from "./hands";
import { ipfKeyPoint, ipfKeyUrl, type SampleAxis } from "./ipf";
import { createHandOverlay } from "./overlay";
import type { Mode } from "./commands";
import { strings } from "./strings";

/** A corner of the viewer that holds HUD pieces, stacked in the order they are placed. */
export type HudCorner = "top-left" | "top-centre" | "top-right" | "bottom-right";

export interface Hud {
  readonly element: HTMLElement;
  /** Add piece to corner, below (at the top) or above (at the bottom) what is already there. */
  place(corner: HudCorner, piece: HTMLElement): void;
  /** Show mode in the Mode badge. */
  showMode(mode: Mode): void;
  /** Replace the hands drawn over the viewer with hands. */
  drawHands(hands: Hands): void;
  /**
   * Show the info card of the Grain grainId of bundle, with its IPF key for the sample axis
   * colourMode colours by (Z when it is not an IPF colouring); no card for no Grain, or one
   * bundle does not have.
   */
  showGrain(bundle: Bundle | null, grainId: number | null, colourMode: ColourMode): void;
}

/** The sample axis of each IPF colouring; other colourings show the key for Z. */
const SAMPLE_AXES: Partial<Record<ColourMode, SampleAxis>> = { ipfX: "x", ipfY: "y", ipfZ: "z" };

/** Make the HUD, placing legend (the legend and IPF key) in its corner. */
export function createHud(legend: HTMLElement): Hud {
  const element = document.createElement("div");
  element.className = "hud";

  const badge = document.createElement("div");
  badge.className = "mode-badge";
  badge.setAttribute("role", "status");
  const modeName = document.createElement("span");
  modeName.className = "mode-name";
  const hint = document.createElement("span");
  hint.className = "mode-hint";
  hint.textContent = strings.modeBadgeHint;
  badge.append(modeName, hint);

  // Where the Selected Grain's info card goes; empty until there is a card to show.
  const grainCard = document.createElement("section");
  grainCard.className = "grain-card";

  const overlay = createHandOverlay();
  const corners: Record<HudCorner, HTMLElement> = {
    "top-left": hudCorner("top-left"),
    "top-centre": hudCorner("top-centre", badge),
    "top-right": hudCorner("top-right", legend),
    "bottom-right": hudCorner("bottom-right", grainCard),
  };
  element.append(overlay.element, ...Object.values(corners));

  let shownMode: Mode | null = null;
  let shownGrain: { bundle: Bundle | null; grainId: number | null; axis: SampleAxis } | null = null;
  return {
    element,
    place(corner, piece) {
      corners[corner].append(piece);
    },
    showMode(mode) {
      // Called every frame; touch the page only when the Mode changes.
      if (mode === shownMode) {
        return;
      }
      shownMode = mode;
      badge.dataset.mode = mode;
      modeName.textContent = strings.modeNames[mode];
    },
    drawHands: (hands) => overlay.draw(hands),
    showGrain(bundle, grainId, colourMode) {
      const axis = SAMPLE_AXES[colourMode] ?? "z";
      // Called every frame; touch the page only when the card changes.
      if (shownGrain?.bundle === bundle && shownGrain.grainId === grainId && shownGrain.axis === axis) {
        return;
      }
      shownGrain = { bundle, grainId, axis };
      const grain = grainId === null ? undefined : bundle?.grains.find(({ id }) => id === grainId);
      const content = bundle === null || grain === undefined ? [] : cardContent(bundle, grain, axis);
      grainCard.replaceChildren(...content);
    },
  };
}

/** The container of corner, holding pieces. */
function hudCorner(corner: HudCorner, ...pieces: HTMLElement[]): HTMLElement {
  const element = document.createElement("div");
  element.className = "hud-corner";
  element.dataset.corner = corner;
  element.append(...pieces);
  return element;
}

/** The card of grain: its title, its values from the grain table, and its IPF key. */
function cardContent(bundle: Bundle, grain: Grain, axis: SampleAxis): HTMLElement[] {
  const laueGroup = bundle.phases.find(({ id }) => id === grain.phase)?.laueGroup ?? "";
  const title = document.createElement("h2");
  title.textContent = strings.grainCardTitle(grain.id);
  const [phi1, bigPhi, phi2] = grain.eulerBungeDeg.map((angleDeg) => angleDeg.toFixed(1));
  const rows: [string, string][] = [
    [strings.grainCardPhase, strings.grainCardPhaseValue(grain.phase, laueGroup)],
    [strings.grainCardEuler, strings.grainCardEulerValue(phi1 ?? "", bigPhi ?? "", phi2 ?? "")],
    [strings.grainCardVolume, strings.grainCardVolumeValue(grain.volumeUm3.toFixed(1))],
    [strings.grainCardDiameter, strings.grainCardDiameterValue(grain.equivalentDiameterUm.toFixed(1))],
    [strings.grainCardNeighbours, String(grain.neighbours.length)],
  ];
  const values = document.createElement("dl");
  for (const [label, value] of rows) {
    const term = document.createElement("dt");
    term.textContent = label;
    const description = document.createElement("dd");
    description.textContent = value;
    values.append(term, description);
  }
  const key = ipfTriangle(grain, laueGroup, axis);
  return key === null ? [title, values] : [title, values, key];
}

/** The IPF key of laueGroup with grain marked where its crystal direction along axis falls. */
function ipfTriangle(grain: Grain, laueGroup: string, axis: SampleAxis): HTMLElement | null {
  const url = ipfKeyUrl(laueGroup);
  const point = ipfKeyPoint(grain.quaternion, laueGroup, axis);
  if (url === undefined || point === null) {
    return null;
  }
  const figure = document.createElement("figure");
  figure.className = "ipf-triangle";
  const frame = document.createElement("div");
  frame.className = "ipf-frame";
  const image = document.createElement("img");
  image.src = url;
  const caption = strings.grainCardIpfCaption(axis.toUpperCase());
  image.alt = caption;
  const marker = document.createElement("span");
  marker.className = "ipf-marker";
  marker.style.left = `${(point.xRel * 100).toFixed(2)}%`;
  marker.style.top = `${(point.yRel * 100).toFixed(2)}%`;
  frame.append(image, marker);
  const figcaption = document.createElement("figcaption");
  figcaption.textContent = caption;
  figure.append(frame, figcaption);
  return figure;
}
