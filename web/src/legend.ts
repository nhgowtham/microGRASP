/**
 * Legend: says what the Grain colours mean in the current colour mode, next to the IPF colour
 * key of each Laue group in the Bundle. The key stays visible in every colour mode.
 *
 * The key images are drawn by the Python core with the same orix key that colours the Grains
 * (`python -m micrograsp.orient web/src/ipf-keys`), so the browser does no orientation maths.
 */
import type { Bundle, ColourMode, Rgb } from "./bundle";
import { strings } from "./strings";

export interface Legend {
  readonly element: HTMLElement;
  /** Show the legend of bundle in colourMode. */
  show(bundle: Bundle, colourMode: ColourMode): void;
}

// Keyed by file name: the Laue group symbol with "/" written as "_".
const IPF_KEY_URLS = import.meta.glob<string>("./ipf-keys/*.png", {
  eager: true,
  query: "?url",
  import: "default",
});

const SAMPLE_AXES: Partial<Record<ColourMode, string>> = { ipfX: "X", ipfY: "Y", ipfZ: "Z" };

export function createLegend(): Legend {
  const element = document.createElement("aside");
  element.className = "legend";

  return {
    element,
    show(bundle, colourMode) {
      const title = document.createElement("h2");
      title.textContent = strings.legendTitle(strings.colourModeNames[colourMode]);
      element.replaceChildren(title, explanation(bundle, colourMode), ...ipfKeys(bundle));
      const hint = document.createElement("p");
      hint.className = "hint";
      hint.textContent = strings.colourModeKeyHint;
      element.append(hint);
    },
  };
}

function explanation(bundle: Bundle, colourMode: ColourMode): HTMLElement {
  const sampleAxis = SAMPLE_AXES[colourMode];
  if (sampleAxis !== undefined) {
    return paragraph(strings.ipfLegendNote(sampleAxis));
  }
  if (colourMode === "random") {
    return paragraph(strings.randomLegendNote);
  }
  // Phase colours are taken from the Grains, so the legend cannot disagree with the core's palette.
  const list = document.createElement("ul");
  for (const phase of bundle.phases) {
    const grain = bundle.grains.find((candidate) => candidate.phase === phase.id);
    if (grain === undefined) {
      continue;
    }
    const item = document.createElement("li");
    const swatch = document.createElement("span");
    swatch.className = "swatch";
    swatch.style.backgroundColor = cssColour(grain.colours.phase);
    item.append(swatch, strings.phaseLabel(phase.id, phase.laueGroup));
    list.append(item);
  }
  return list;
}

function ipfKeys(bundle: Bundle): HTMLElement[] {
  const laueGroups = [...new Set(bundle.phases.map((phase) => phase.laueGroup))];
  return laueGroups.flatMap((laueGroup) => {
    const url = IPF_KEY_URLS[`./ipf-keys/${laueGroup.replace(/\//g, "_")}.png`];
    if (url === undefined) {
      return [];
    }
    const figure = document.createElement("figure");
    const image = document.createElement("img");
    image.src = url;
    image.alt = strings.ipfKeyCaption(laueGroup);
    const caption = document.createElement("figcaption");
    caption.textContent = strings.ipfKeyCaption(laueGroup);
    figure.append(image, caption);
    return [figure];
  });
}

function paragraph(text: string): HTMLElement {
  const element = document.createElement("p");
  element.textContent = text;
  return element;
}

function cssColour([r, g, b]: Rgb): string {
  return `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)})`;
}
