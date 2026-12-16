/**
 * PROTOTYPE (throwaway, issue #19). Do not merge into main or integration/v1.
 *
 * Question: which HUD layout reads best on a projector? Three structurally different layouts of
 * the same HUD pieces (Mode badge, hand overlay, ignored-hand marker, Grain info card, legend and
 * IPF key) on the real viewer page, switched with `?variant=A|B|C` and a floating switcher bar
 * that only exists in dev builds.
 *
 *   A  Floating corners: the HUD floats over a full-screen viewer, one piece per corner.
 *   B  Docked side rail: an opaque rail beside a narrower viewer holds every piece; the viewer
 *      only gets fingertip cursors, the skeletons go to a small camera inset in the rail.
 *   C  In-scene: no panels; the Mode is a coloured frame round the viewer, the info card hangs
 *      off the pointing fingertip, ignored hands get a label beside them.
 *
 * Fakes, because the real pieces do not exist yet: the Mode (key M cycles it; the Mode state
 * machine lands with #15), the Selected Grain (key G steps through the Bundle's Grains, X clears
 * it), and the IPF triangle in the info card (a placeholder marker, not the Grain's orientation).
 * Hands are synthetic frames fed through the real tracker boundary unless `?hands=camera`;
 * key H steps through hand scenes. The switcher bar cycles variants with its buttons or [ and ].
 */
import { loadBundleFromUrl, type Bundle, type ColourMode, type Grain } from "./bundle";
import { presenterHands, type HandFrame, type Hands, type Landmark, type TrackedHand } from "./hands";
import { createLegend } from "./legend";
import { createHandOverlay } from "./overlay";
import { strings } from "./strings";
import "./prototype-hud-layout.css";

type Mode = "navigate" | "pick" | "slice";
const MODES: readonly Mode[] = ["navigate", "pick", "slice"];
const MODE_NAMES: Record<Mode, string> = { navigate: "Navigate", pick: "Pick", slice: "Slice" };
const COLOUR_MODES: readonly ColourMode[] = ["ipfX", "ipfY", "ipfZ", "phase", "random"];

const VARIANTS = ["A", "B", "C"] as const;
type VariantKey = (typeof VARIANTS)[number];
const VARIANT_NAMES: Record<VariantKey, string> = {
  A: "Floating corners",
  B: "Docked side rail",
  C: "In-scene",
};

const HAND_SCENES = ["one hand", "two hands", "two hands + ignored hands"] as const;

interface HudState {
  mode: Mode;
  colourMode: ColourMode;
  bundle: Bundle | null;
  selectedGrain: Grain | null;
  hands: Hands;
}

interface Variant {
  /** Redraw everything but the hands. */
  update(state: HudState): void;
  /** Redraw the hands (called on every hand frame). */
  drawHands(state: HudState): void;
}

type StartTracker = (onFrame: (frame: HandFrame) => void) => Promise<void>;

export interface HudPrototype {
  /** The tracker to hand to mountApp: synthetic hands, or the real one with `?hands=camera`. */
  tracker(realTracker: StartTracker): StartTracker;
  /** Mount the HUD over the page mountApp has drawn into root. */
  mount(root: HTMLElement): void;
}

export function createHudPrototype(search: string): HudPrototype {
  const query = new URLSearchParams(search);
  let variantKey: VariantKey = asVariant(query.get("variant"));
  let handScene = HAND_SCENES.length - 1;
  const state: HudState = {
    mode: "navigate",
    colourMode: "ipfZ",
    bundle: null,
    selectedGrain: null,
    hands: { presenter: [], ignored: [] },
  };
  let layer: HTMLElement | null = null;
  let variant: Variant | null = null;
  let rootElement: HTMLElement | null = null;

  function remount(): void {
    if (rootElement === null) {
      return;
    }
    layer?.remove();
    rootElement.dataset.hudVariant = variantKey;
    layer = document.createElement("div");
    layer.className = `hud-prototype hud-${variantKey}`;
    rootElement.append(layer);
    variant = VARIANT_BUILDERS[variantKey](layer);
    variant.update(state);
    variant.drawHands(state);
    switcher?.update();
  }

  function setVariant(key: VariantKey): void {
    variantKey = key;
    const url = new URL(window.location.href);
    url.searchParams.set("variant", key);
    history.replaceState(null, "", url);
    remount();
  }

  let switcher: { update(): void } | null = null;

  return {
    tracker(realTracker) {
      return (onFrame) => {
        const both = (frame: HandFrame): void => {
          onFrame(frame);
          state.hands = presenterHands(frame);
          variant?.drawHands(state);
        };
        if (query.get("hands") === "camera") {
          return realTracker(both);
        }
        const startMs = performance.now();
        setInterval(() => {
          const timeMs = performance.now() - startMs;
          both(syntheticFrame(timeMs, handScene, state.mode));
        }, 1000 / 30);
        return Promise.resolve();
      };
    },
    mount(root) {
      rootElement = root;
      root.classList.add("hud-prototype-on");
      const bundleUrl = query.get("bundle");
      if (bundleUrl !== null) {
        void loadBundleFromUrl(bundleUrl).then((bundle) => {
          state.bundle = bundle;
          state.selectedGrain = bundle.grains[0] ?? null;
          variant?.update(state);
        });
      }
      document.addEventListener("keydown", (event) => {
        if (event.ctrlKey || event.metaKey || event.altKey) {
          return;
        }
        const key = event.key.toLowerCase();
        if (key === "m") {
          state.mode = next(MODES, state.mode, 1);
        } else if (key === "c") {
          // Mirrors the Session's own colour-mode cycle, which starts from the same mode.
          state.colourMode = next(COLOUR_MODES, state.colourMode, 1);
        } else if (key === "g" && state.bundle !== null) {
          const grains = state.bundle.grains;
          const at = state.selectedGrain === null ? -1 : grains.indexOf(state.selectedGrain);
          state.selectedGrain = grains[(at + 1) % grains.length] ?? null;
        } else if (key === "x") {
          state.selectedGrain = null;
        } else if (key === "h") {
          handScene = (handScene + 1) % HAND_SCENES.length;
        } else if (key === "[" || key === "]") {
          if (import.meta.env.DEV) {
            setVariant(next(VARIANTS, variantKey, key === "]" ? 1 : -1));
          }
          return;
        } else {
          return;
        }
        variant?.update(state);
        switcher?.update();
      });
      // Gated on DEV so a production build drops the switcher entirely.
      if (import.meta.env.DEV) {
        switcher = mountSwitcher(
          root,
          () => `${variantKey} (${VARIANT_NAMES[variantKey]})`,
          () => `Mode ${MODE_NAMES[state.mode]} · hands: ${HAND_SCENES[handScene]}`,
          (step) => setVariant(next(VARIANTS, variantKey, step)),
        );
      }
      remount();
    },
  };
}

function asVariant(value: string | null): VariantKey {
  const upper = (value ?? "A").toUpperCase();
  return VARIANTS.find((key) => key === upper) ?? "A";
}

function next<T>(items: readonly T[], current: T, step: number): T {
  const at = items.indexOf(current);
  return items[(at + step + items.length) % items.length] ?? current;
}

// ---------------------------------------------------------------------------------------------
// Shared small pieces (content only; each variant decides where and how big they are).

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  text = "",
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className !== "") {
    element.className = className;
  }
  if (text !== "") {
    element.textContent = text;
  }
  return element;
}

/** The info card's rows for grain, as a definition list. */
function grainFacts(grain: Grain): HTMLElement {
  const list = el("dl", "grain-facts");
  const [phi1, Phi, phi2] = grain.eulerBungeDeg;
  const rows: [string, string][] = [
    ["Grain", `#${grain.id}`],
    ["Phase", String(grain.phase)],
    ["Euler (Bunge)", `${phi1.toFixed(1)}°, ${Phi.toFixed(1)}°, ${phi2.toFixed(1)}°`],
    ["Volume", `${grain.volumeUm3.toFixed(0)} µm³`],
    ["Eq. diameter", `${grain.equivalentDiameterUm.toFixed(1)} µm`],
    ["Neighbours", String(grain.neighbours.length)],
  ];
  for (const [term, value] of rows) {
    list.append(el("dt", "", term), el("dd", "", value));
  }
  return list;
}

const SVG_NS = "http://www.w3.org/2000/svg";

/** IPF triangle PLACEHOLDER: the marker position is made up from the grain ID. */
function ipfTrianglePlaceholder(grain: Grain): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "ipf-triangle");
  svg.setAttribute("viewBox", "-8 -14 116 104");
  const u = ((grain.id * 37) % 100) / 100;
  const v = ((grain.id * 61) % 100) / 100;
  const x = 10 + 70 * u * (1 - v * 0.5);
  const y = 80 - 60 * v * u;
  svg.innerHTML =
    `<path d="M0 80 L90 80 Q96 30 80 0 Z" class="outline"/>` +
    `<text x="-6" y="94">001</text><text x="80" y="94">101</text><text x="78" y="-4">111</text>` +
    `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="5" class="marker"/>` +
    `<text x="20" y="40" class="placeholder">placeholder</text>`;
  return svg;
}

function grainSwatch(grain: Grain, colourMode: ColourMode): HTMLElement {
  const swatch = el("span", "grain-swatch");
  const [r, g, b] = grain.colours[colourMode];
  swatch.style.backgroundColor = `rgb(${r * 255} ${g * 255} ${b * 255})`;
  return swatch;
}

function legendFor(state: HudState): HTMLElement {
  const legend = createLegend();
  if (state.bundle !== null) {
    legend.show(state.bundle, state.colourMode);
  }
  return legend.element;
}

/** Where a landmark is drawn, as a fraction of the viewer: mirrored like the hand overlay. */
function screenFraction(landmark: Landmark): { x: number; y: number } {
  return { x: 1 - landmark.x, y: landmark.y };
}

const INDEX_TIP = 8;
const MIDDLE_FINGER_BASE = 9;
const IGNORED_TEXT = {
  tooSmall: strings.handIgnoredTooSmall,
  extraHand: strings.handIgnoredExtra,
} as const;

function placeAt(element: HTMLElement, landmark: Landmark | undefined): boolean {
  if (landmark === undefined) {
    return false;
  }
  const { x, y } = screenFraction(landmark);
  element.style.left = `${(x * 100).toFixed(2)}%`;
  element.style.top = `${(y * 100).toFixed(2)}%`;
  return true;
}

// ---------------------------------------------------------------------------------------------
// Variant A: floating corners. Viewer full screen; badge top-centre, legend top-right, info card
// bottom-right; full-viewer skeletons with the existing grey ignored-hand dot plus a short tag.

function variantA(layer: HTMLElement): Variant {
  const badge = el("div", "a-badge");
  const legendSlot = el("div", "a-legend");
  const card = el("section", "a-card");
  const overlay = createHandOverlay();
  const tags = el("div", "a-tags");
  layer.append(overlay.element, tags, badge, legendSlot, card);

  return {
    update(state) {
      badge.dataset.mode = state.mode;
      badge.replaceChildren(
        el("span", "a-badge-name", MODE_NAMES[state.mode]),
        el("span", "a-badge-hint", "V-sign: next Mode"),
      );
      legendSlot.replaceChildren(legendFor(state));
      const grain = state.selectedGrain;
      card.hidden = grain === null;
      if (grain !== null) {
        const head = el("h2");
        head.append(grainSwatch(grain, state.colourMode), `Grain #${grain.id}`);
        card.replaceChildren(head, grainFacts(grain), ipfTrianglePlaceholder(grain));
      }
    },
    drawHands(state) {
      overlay.draw(state.hands);
      tags.replaceChildren(
        ...state.hands.ignored.flatMap(({ hand, reason }) => {
          const tag = el("span", "a-tag", reason === "tooSmall" ? "too far" : "3rd hand");
          return placeAt(tag, hand.landmarks[MIDDLE_FINGER_BASE]) ? [tag] : [];
        }),
      );
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Variant B: docked side rail. An opaque rail on the left owns the whole HUD; the viewer shrinks
// to the rest. Mode is a three-step list (what is next is visible), the info card has an empty
// state, the hands are a small camera inset; on the viewer only fingertip cursors remain.

function variantB(layer: HTMLElement): Variant {
  const rail = el("aside", "b-rail");
  const modes = el("ol", "b-modes");
  const card = el("section", "b-card");
  const legendSlot = el("div", "b-legend");
  const inset = el("div", "b-inset");
  const insetOverlay = createHandOverlay();
  const ignoredList = el("ul", "b-ignored");
  inset.append(insetOverlay.element);
  const title = el("h1", "b-title", strings.appName);
  rail.append(title, modes, card, legendSlot, inset, ignoredList);
  const cursors = el("div", "b-cursors");
  layer.append(rail, cursors);

  return {
    update(state) {
      modes.replaceChildren(
        ...MODES.map((mode) => {
          const item = el("li", mode === state.mode ? "current" : "", MODE_NAMES[mode]);
          item.dataset.mode = mode;
          return item;
        }),
      );
      const grain = state.selectedGrain;
      if (grain === null) {
        card.replaceChildren(el("h2", "", "No Grain selected"), el("p", "b-empty", "Pick Mode: pinch a Grain"));
      } else {
        const head = el("h2");
        head.append(grainSwatch(grain, state.colourMode), `Grain #${grain.id}`);
        const body = el("div", "b-card-body");
        body.append(grainFacts(grain), ipfTrianglePlaceholder(grain));
        card.replaceChildren(head, body);
      }
      legendSlot.replaceChildren(legendFor(state));
      layer.dataset.mode = state.mode;
    },
    drawHands(state) {
      insetOverlay.draw(state.hands);
      cursors.replaceChildren(
        ...state.hands.presenter.flatMap((hand) => {
          const cursor = el("span", "b-cursor");
          return placeAt(cursor, hand.landmarks[INDEX_TIP]) ? [cursor] : [];
        }),
      );
      ignoredList.replaceChildren(
        ...state.hands.ignored.map(({ reason }) => el("li", "", IGNORED_TEXT[reason])),
      );
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Variant C: in-scene. No panels. The Mode is a thick coloured frame round the viewer plus a
// big word at the bottom; skeletons take the Mode colour; ignored hands get a dashed ring and
// their reason beside them; the info card is a callout hanging off the first pointing fingertip;
// the legend is a thin strip along the bottom-left.

function variantC(layer: HTMLElement): Variant {
  const frame = el("div", "c-frame");
  const word = el("div", "c-word");
  const overlay = createHandOverlay();
  const rings = el("div", "c-rings");
  const callout = el("section", "c-callout");
  const legendSlot = el("div", "c-legend");
  layer.append(frame, overlay.element, rings, callout, word, legendSlot);

  function placeCallout(state: HudState): void {
    const tip = state.hands.presenter[0]?.landmarks[INDEX_TIP];
    callout.classList.toggle("anchored", placeAt(callout, tip));
  }

  return {
    update(state) {
      layer.dataset.mode = state.mode;
      word.textContent = MODE_NAMES[state.mode];
      legendSlot.replaceChildren(legendFor(state));
      const grain = state.selectedGrain;
      callout.hidden = grain === null;
      if (grain !== null) {
        const head = el("h2");
        head.append(grainSwatch(grain, state.colourMode), `Grain #${grain.id}`);
        callout.replaceChildren(head, grainFacts(grain), ipfTrianglePlaceholder(grain));
      }
      placeCallout(state);
    },
    drawHands(state) {
      overlay.draw(state.hands);
      rings.replaceChildren(
        ...state.hands.ignored.flatMap(({ hand, reason }) => {
          const ring = el("div", "c-ring");
          ring.append(el("span", "", IGNORED_TEXT[reason]));
          return placeAt(ring, hand.landmarks[MIDDLE_FINGER_BASE]) ? [ring] : [];
        }),
      );
      placeCallout(state);
    },
  };
}

const VARIANT_BUILDERS: Record<VariantKey, (layer: HTMLElement) => Variant> = {
  A: variantA,
  B: variantB,
  C: variantC,
};

// ---------------------------------------------------------------------------------------------
// Floating switcher bar (dev builds only).

function mountSwitcher(
  root: HTMLElement,
  label: () => string,
  detail: () => string,
  step: (by: number) => void,
): { update(): void } {
  const bar = el("div", "prototype-switcher");
  const previous = el("button", "", "◀");
  const name = el("span", "prototype-switcher-label");
  const nextButton = el("button", "", "▶");
  const help = el("span", "prototype-switcher-help");
  previous.title = "Previous variant ([)";
  nextButton.title = "Next variant (])";
  previous.addEventListener("click", () => step(-1));
  nextButton.addEventListener("click", () => step(1));
  bar.append(previous, name, nextButton, help);
  root.append(bar);
  const update = (): void => {
    name.textContent = label();
    help.textContent = `${detail()} · M Mode · G next Grain · X clear · H hands · C colour`;
  };
  update();
  return { update };
}

// ---------------------------------------------------------------------------------------------
// Synthetic hands.

/** An open hand in palm lengths: x to the thumb side, y up the fingers (negative is up). */
const OPEN_HAND: readonly [number, number][] = [
  [0, 0],
  [-0.35, -0.25], [-0.6, -0.45], [-0.8, -0.65], [-0.95, -0.85],
  [-0.3, -0.95], [-0.35, -1.35], [-0.38, -1.6], [-0.4, -1.8],
  [0, -1], [0, -1.45], [0, -1.72], [0, -1.95],
  [0.27, -0.95], [0.3, -1.35], [0.32, -1.6], [0.34, -1.8],
  [0.5, -0.85], [0.58, -1.15], [0.63, -1.35], [0.67, -1.52],
];

/** The same hand pointing with the index finger: the other fingertips curled onto the palm. */
const POINTING_HAND: readonly [number, number][] = OPEN_HAND.map(([x, y], index) => {
  const curled = [10, 11, 12, 14, 15, 16, 18, 19, 20, 3, 4];
  return curled.includes(index) ? [x * 0.6, -0.75 - (index % 4) * 0.05] : [x, y];
});

function syntheticHand(
  centreX: number,
  centreY: number,
  palmSize: number,
  imageAspect: number,
  mirror: boolean,
  shape: readonly [number, number][],
): TrackedHand {
  const side = mirror ? -1 : 1;
  return {
    landmarks: shape.map(([x, y]) => ({
      x: centreX + (side * x * palmSize) / imageAspect,
      y: centreY + (y + 1) * palmSize,
      z: 0,
    })),
  };
}

function syntheticFrame(timeMs: number, scene: number, mode: Mode): HandFrame {
  const imageAspect = 16 / 9;
  const t = timeMs / 1000;
  const shape = mode === "pick" ? POINTING_HAND : OPEN_HAND;
  // The camera sees the presenter unmirrored, so their right hand is on the image's left.
  const right = syntheticHand(0.32 + 0.08 * Math.sin(t * 0.7), 0.5 + 0.06 * Math.sin(t * 1.1), 0.16, imageAspect, false, shape);
  const left = syntheticHand(0.7 + 0.05 * Math.sin(t * 0.5), 0.55 + 0.04 * Math.cos(t * 0.9), 0.15, imageAspect, true, OPEN_HAND);
  const hands = [right];
  if (scene >= 1) {
    hands.push(left);
  }
  if (scene >= 2) {
    // Someone in the front row (large enough, but a third hand) and someone at the back.
    hands.push(syntheticHand(0.12, 0.82 + 0.02 * Math.sin(t), 0.09, imageAspect, true, OPEN_HAND));
    hands.push(syntheticHand(0.86, 0.3, 0.035, imageAspect, false, OPEN_HAND));
  }
  return { timeMs, imageAspect, hands };
}
