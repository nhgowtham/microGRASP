/**
 * Carousel: the Import page's Gallery, one card per Microstructure with its name and source
 * format, under its thumbnail where the Gallery has one. The centred card is sharp and its neighbours fade at the sides (the `.carousel` rules of
 * style.css place them by their offset from the centre). The Gallery keeps the position; this
 * only draws it and reports clicks.
 */
import type { GalleryEntry } from "./gallery";
import { H5EBSD_SUFFIXES } from "./helper";
import { strings } from "./strings";

export interface Carousel {
  readonly element: HTMLElement;
  /** Draw entries with the one at centredIndex in the centre. */
  show(entries: readonly GalleryEntry[], centredIndex: number): void;
}

/**
 * Make an empty carousel; a click on a card calls onClick with the card's offset from the centre
 * (0 for the centred card), the shorter way round the Gallery.
 */
export function createCarousel(onClick: (offset: number) => void): Carousel {
  const element = document.createElement("div");
  element.className = "carousel";
  element.setAttribute("role", "list");
  element.setAttribute("aria-label", strings.carouselLabel);

  let shownEntries: readonly GalleryEntry[] = [];
  let cards: HTMLButtonElement[] = [];
  let centred = 0;
  /** The offset of the card at index from the centred one, the shorter way round. */
  const offsetOf = (index: number): number => {
    const count = cards.length;
    const ahead = (((index - centred) % count) + count) % count;
    return ahead > count / 2 ? ahead - count : ahead;
  };

  return {
    element,
    show(entries, centredIndex) {
      centred = centredIndex;
      // The cards are kept and only moved, so they slide to their new places.
      if (entries !== shownEntries) {
        shownEntries = entries;
        cards = entries.map((entry, index) => {
          const { progress, failed } = entry;
          const card = document.createElement("button");
          card.type = "button";
          card.className = "carousel-card";
          card.setAttribute("role", "listitem");
          const name = document.createElement("span");
          name.className = "carousel-name";
          name.textContent = shownName(entry);
          // An upload still being converted shows what it is doing (or why it failed) instead.
          const format = document.createElement("span");
          format.className = progress === undefined ? "carousel-format" : "carousel-progress";
          format.textContent = progress ?? sourceFormat(entry);
          card.toggleAttribute("data-failed", failed === true);
          card.append(name, format);
          if (entry.thumbnailUrl !== undefined) {
            const picture = document.createElement("img");
            picture.className = "carousel-thumbnail";
            picture.src = entry.thumbnailUrl;
            picture.alt = name.textContent;
            picture.decoding = "async";
            picture.draggable = false;
            card.prepend(picture);
          }
          card.addEventListener("click", () => onClick(offsetOf(index)));
          return card;
        });
        element.replaceChildren(...cards);
      }
      cards.forEach((card, index) => {
        const offset = offsetOf(index);
        card.setAttribute("aria-current", String(offset === 0));
        card.style.setProperty("--offset", String(offset));
        // Only the centred card and its neighbours can be seen, so only they take clicks and focus.
        card.toggleAttribute("data-out-of-sight", Math.abs(offset) > 1);
        card.tabIndex = Math.abs(offset) > 1 ? -1 : 0;
      });
    },
  };
}

/** The files an h5ebsd slice stack comes in (a .hdf5 one only the helper can tell from DAMASK's). */
const H5EBSD_FILE_SUFFIXES = [...H5EBSD_SUFFIXES, ".hdf5"];

/**
 * An entry's name: its source file without the extension. A Reconstruction's source is a folder,
 * named whole (dots and all), or an h5ebsd file.
 */
function shownName({ sourceFile, reconstructed }: GalleryEntry): string {
  const dot = sourceFile.lastIndexOf(".");
  const extension = sourceFile.slice(dot).toLowerCase();
  const isFile = reconstructed !== true || H5EBSD_FILE_SUFFIXES.includes(extension);
  return dot > 0 && isFile ? sourceFile.slice(0, dot) : sourceFile;
}

/** The program an entry comes from: EBSD slices for a Reconstruction, else by its extension (or the extension itself). */
function sourceFormat({ sourceFile, reconstructed }: GalleryEntry): string {
  if (reconstructed === true) {
    return strings.sliceStackFormat;
  }
  const extension = sourceFile.slice(sourceFile.lastIndexOf(".") + 1).toLowerCase();
  return strings.sourceFormatNames[extension] ?? extension;
}
