/**
 * HUD: everything drawn over the viewer. The layout is variant A of the HUD prototype (#19),
 * floating corners over a full-screen viewer: the Mode badge large at top centre with the camera
 * message under it, the tutorial (tutorial.ts) top left below the title, the legend and IPF key
 * top right, the Grain info card bottom right with the rehearsal line under it, and the hand
 * overlay (skeletons, ignored-hand dots and their reason tags) over the whole view, with the
 * Mode carousel near its bottom while a V-sign holds it open and the Full reset's progress ring
 * in its centre while both fists are held. Each corner stacks its pieces, so they cannot overlap one another; where the corners sit and how big the
 * pieces are is in the `.hud` rules of style.css, so another layout means changing this module
 * and those rules only.
 */
import type { Bundle, ColourMode, Grain } from "./bundle";
import type { Hands } from "./hands";
import { ipfKeyPoint, ipfKeyUrl, type SampleAxis } from "./ipf";
import { createHandOverlay } from "./overlay";
import type { Mode } from "./commands";
import type { ViewPoint } from "./session";
import { CAROUSEL_MODES, type ModeCarousel } from "./mode-carousel";
import { strings } from "./strings";

/** A corner of the viewer that holds HUD pieces, stacked in the order they are placed. */
export type HudCorner = "top-left" | "top-centre" | "top-right" | "bottom-right";

export interface Hud {
  readonly element: HTMLElement;
  /** Add piece to corner, below (at the top) or above (at the bottom) what is already there. */
  place(corner: HudCorner, piece: HTMLElement): void;
  /** Show mode in the Mode badge. */
  showMode(mode: Mode): void;
  /** Show carousel, the Mode carousel, with its centred Mode in the centre; hide it for null. */
  showModeCarousel(carousel: ModeCarousel | null): void;
  /** Replace the hands drawn over the viewer with hands. */
  drawHands(hands: Hands): void;
  /** Fill the Full reset's progress ring to progress (0 to 1); no ring at 0. */
  showFullResetProgress(progress: number): void;
  /**
   * Show the info card of the Grain grainId of bundle, with its IPF key for the sample axis
   * colourMode colours by (Z when it is not an IPF colouring); no card for no Grain, or one
   * bundle does not have.
   */
  showGrain(bundle: Bundle | null, grainId: number | null, colourMode: ColourMode): void;
  /**
   * Show a small card (Grain ID and IPF colour) beside each Grain of labels, at the point on the
   * view where it is drawn (null: hidden, as behind the camera); the IPF colour is the one for
   * the sample axis colourMode colours by (Z when it is not an IPF colouring).
   */
  showGrainLabels(
    bundle: Bundle | null,
    labels: readonly { grainId: number; at: ViewPoint | null }[],
    colourMode: ColourMode,
  ): void;
}

/** The sample axis of each IPF colouring; other colourings show the key for Z. */
const SAMPLE_AXES: Partial<Record<ColourMode, SampleAxis>> = { ipfX: "x", ipfY: "y", ipfZ: "z" };
/** The IPF colouring of each sample axis. */
const IPF_COLOUR_MODES: Record<SampleAxis, ColourMode> = { x: "ipfX", y: "ipfY", z: "ipfZ" };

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
  // The small cards beside the Selected Grains, over the whole viewer like the hand overlay.
  const grainLabels = document.createElement("ul");
  grainLabels.className = "grain-labels";

  const fullResetRing = document.createElement("div");
  fullResetRing.className = "full-reset-ring";
  fullResetRing.setAttribute("role", "progressbar");
  fullResetRing.setAttribute("aria-label", strings.fullResetRing);
  fullResetRing.setAttribute("aria-valuemin", "0");
  fullResetRing.setAttribute("aria-valuemax", "100");
  fullResetRing.hidden = true;

  const overlay = createHandOverlay();
  // Laid out like the Import page's carousel: each card sits at the centre and is moved sideways
  // by its offset from the centred one (the `.mode-carousel` rules of style.css).
  const modeCarousel = document.createElement("div");
  modeCarousel.className = "mode-carousel";
  modeCarousel.setAttribute("role", "list");
  modeCarousel.setAttribute("aria-label", strings.modeCarouselLabel);
  modeCarousel.hidden = true;
  const modeCards = CAROUSEL_MODES.map((mode) => {
    const card = document.createElement("div");
    card.className = "mode-carousel-card";
    card.setAttribute("role", "listitem");
    card.dataset.mode = mode;
    card.textContent = strings.modeNames[mode];
    return card;
  });
  modeCarousel.append(...modeCards);
  const corners: Record<HudCorner, HTMLElement> = {
    "top-left": hudCorner("top-left"),
    "top-centre": hudCorner("top-centre", badge),
    "top-right": hudCorner("top-right", legend),
    "bottom-right": hudCorner("bottom-right", grainCard),
  };
  element.append(grainLabels, overlay.element, modeCarousel, fullResetRing, ...Object.values(corners));

  let shownMode: Mode | null = null;
  let shownCarousel: ModeCarousel | null = null;
  let shownGrain: { bundle: Bundle | null; grainId: number | null; axis: SampleAxis } | null = null;
  let shownLabels: { bundle: Bundle | null; grainIds: string; axis: SampleAxis } | null = null;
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
    showModeCarousel(carousel) {
      // Called every frame; touch the page only when the carousel opens, slides or closes.
      if (carousel?.centred === shownCarousel?.centred) {
        return;
      }
      shownCarousel = carousel;
      modeCarousel.hidden = carousel === null;
      if (carousel === null) {
        return;
      }
      const centredIndex = CAROUSEL_MODES.indexOf(carousel.centred);
      modeCards.forEach((card, index) => {
        card.setAttribute("aria-current", String(index === centredIndex));
        card.style.setProperty("--offset", String(index - centredIndex));
      });
    },
    drawHands: (hands) => overlay.draw(hands),
    showFullResetProgress(progress) {
      const percent = Math.round(progress * 100);
      fullResetRing.hidden = percent === 0;
      fullResetRing.setAttribute("aria-valuenow", String(percent));
      fullResetRing.style.setProperty("--progress", `${percent}%`);
    },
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
    showGrainLabels(bundle, labels, colourMode) {
      const axis = SAMPLE_AXES[colourMode] ?? "z";
      // Called every frame: make the cards only when the Grains change, then just move them.
      const shown = { bundle, grainIds: labels.map(({ grainId }) => grainId).join(), axis };
      if (shownLabels?.bundle !== bundle || shownLabels.grainIds !== shown.grainIds || shownLabels.axis !== axis) {
        shownLabels = shown;
        grainLabels.replaceChildren(
          ...labels.map(({ grainId }) => {
            const grain = bundle?.grains.find(({ id }) => id === grainId);
            return grain === undefined ? document.createElement("li") : smallCard(grain, axis);
          }),
        );
      }
      labels.forEach(({ at }, i) => {
        const card = grainLabels.children[i];
        if (!(card instanceof HTMLElement)) {
          return;
        }
        card.hidden = at === null;
        if (at !== null) {
          card.style.left = `${(at.xRel * 100).toFixed(2)}%`;
          card.style.top = `${(at.yRel * 100).toFixed(2)}%`;
        }
      });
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

/** The small card of grain: its IPF colour along axis and its Grain ID. */
function smallCard(grain: Grain, axis: SampleAxis): HTMLElement {
  const card = document.createElement("li");
  card.className = "grain-label";
  const swatch = document.createElement("span");
  swatch.className = "grain-swatch";
  const [r, g, b] = grain.colours[IPF_COLOUR_MODES[axis]].map((value) => Math.round(value * 255));
  swatch.style.backgroundColor = `rgb(${r ?? 0}, ${g ?? 0}, ${b ?? 0})`;
  card.append(swatch, strings.grainCardTitle(grain.id));
  return card;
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
