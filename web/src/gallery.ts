/**
 * Gallery: the ordered Bundles listed in a gallery.json (as `micrograsp gallery` writes it),
 * stepped through one Microstructure at a time, with the next one preloaded so a step shows it
 * without a visible wait.
 */
import { BundleError, loadBundleFromUrl, type Bundle, type MeshChoice } from "./bundle";
import { strings } from "./strings";

/** The newest Gallery format this viewer understands (gallery.json gallery_format_version). */
export const GALLERY_FORMAT_VERSION = 1;

/** One Microstructure of a Gallery, as gallery.json lists it. */
export interface GalleryEntry {
  /** The name of the file the Bundle was converted from, such as cubic.dream3d. */
  readonly sourceFile: string;
  /** Whether it is (or, pending, will be) a Reconstruction from EBSD slices. */
  readonly reconstructed?: boolean;
  /** URL of a small picture of the Microstructure for its card; uploads have none. */
  readonly thumbnailUrl?: string;
  /** For an upload still being converted: what it is doing, or why it failed. */
  readonly progress?: string;
  /** Whether that conversion failed. */
  readonly failed?: boolean;
}

/** An upload in the Gallery whose Bundle is still being made, such as a Reconstruction. */
export interface PendingEntry {
  /** Show what the conversion is doing now. */
  update(progress: string): void;
  /** Show why the conversion failed; the card stays, so the reason can be read. */
  fail(reason: string): void;
  /** Put the Bundle in the card's place. */
  done(bundle: Bundle): void;
}

export interface Gallery {
  /** Number of Microstructures in the Gallery. */
  readonly size: number;
  /** The Microstructures, in Gallery order; a new list after each add. */
  readonly entries: readonly GalleryEntry[];
  /** Position of the current Microstructure, from 0. */
  readonly index: number;
  /** The current Microstructure's Bundle. */
  current(): Promise<Bundle>;
  /** Move by delta places (wrapping round at either end) and return the new current Bundle. */
  step(delta: number): Promise<Bundle>;
  /** Add an uploaded Microstructure's Bundle at the end, for this session, and centre it. */
  add(bundle: Bundle): void;
  /** Add an upload still being converted at the end, for this session, and centre it. */
  addPending(sourceFile: string, progress: string): PendingEntry;
}

/** One Microstructure of a Gallery and how to load its Bundle. */
interface GallerySource {
  entry: GalleryEntry;
  load(): Promise<Bundle>;
}

interface GalleryJson {
  gallery_format_version: number;
  /**
   * reconstructed: from gallery.json files written since it was added; absent means false.
   * thumbnail: a picture's path relative to gallery.json, likewise optional; anything but a
   * string is ignored, as a missing picture only leaves the card without one.
   */
  bundles: { path: string; source_file: string; reconstructed?: boolean; thumbnail?: unknown }[];
}

/**
 * Open the Gallery whose gallery.json is at url; Bundle paths in it are relative to url, and each
 * Bundle opens with the mesh meshChoice asks for.
 */
export async function openGallery(
  url: string,
  fetchFile: typeof fetch = fetch,
  meshChoice: MeshChoice = "full",
): Promise<Gallery> {
  const response = await fetchFile(url);
  if (!response.ok) {
    throw new BundleError(strings.bundleFetchFailed(url, response.status));
  }
  const gallery = (await response.json()) as GalleryJson;
  if (gallery.gallery_format_version > GALLERY_FORMAT_VERSION) {
    throw new BundleError(strings.galleryTooNew(gallery.gallery_format_version, GALLERY_FORMAT_VERSION));
  }
  if (gallery.bundles.length === 0) {
    throw new BundleError(strings.galleryEmpty(url));
  }
  const folder = url.slice(0, url.lastIndexOf("/") + 1);
  return galleryOf(
    gallery.bundles.map(({ path, source_file, reconstructed, thumbnail }) => ({
      entry: {
        sourceFile: source_file,
        reconstructed: reconstructed === true,
        ...(typeof thumbnail === "string" ? { thumbnailUrl: folder + thumbnail } : {}),
      },
      load: () => loadBundleFromUrl(folder + path, fetchFile, meshChoice),
    })),
  );
}

/** A Gallery of uploads only, for when there is no gallery.json; it is empty until the first add. */
export function uploadsGallery(): Gallery {
  return galleryOf([]);
}

function galleryOf(initialSources: readonly GallerySource[]): Gallery {
  const sources = [...initialSources];
  let entries = sources.map(({ entry }) => entry);
  // Loads in flight or done, by position; only the current and the next one are kept.
  const loads = new Map<number, Promise<Bundle>>();
  let index = 0;

  function load(position: number): Promise<Bundle> {
    const cached = loads.get(position);
    if (cached !== undefined) {
      return cached;
    }
    const source = sources[position];
    if (source === undefined) {
      return Promise.reject(new BundleError(strings.galleryNothingToOpen));
    }
    const loading = source.load();
    loads.set(position, loading);
    // A failed load is forgotten, so stepping to it again tries again.
    loading.catch(() => loads.delete(position));
    return loading;
  }

  function showCurrent(): Promise<Bundle> {
    const next = (index + 1) % Math.max(sources.length, 1);
    for (const position of loads.keys()) {
      if (position !== index && position !== next) {
        loads.delete(position);
      }
    }
    const bundle = load(index);
    // Preload once the current one is in, so it gets the bandwidth first.
    void bundle.then(() => load(next)).catch(() => undefined);
    return bundle;
  }

  return {
    get size() {
      return sources.length;
    },
    get entries() {
      return entries;
    },
    get index() {
      return index;
    },
    current: showCurrent,
    step(delta) {
      const size = Math.max(sources.length, 1);
      index = (((index + delta) % size) + size) % size;
      return showCurrent();
    },
    add(bundle) {
      sources.push({ entry: { sourceFile: bundle.sourceFile, reconstructed: bundle.reconstructed }, load: () => Promise.resolve(bundle) });
      entries = sources.map(({ entry }) => entry);
      index = sources.length - 1;
    },
    addPending(sourceFile, progress) {
      const source: GallerySource = {
        entry: { sourceFile, reconstructed: true, progress },
        // Not opened: the card itself shows what is happening.
        load: () => Promise.reject(new BundleError(source.entry.progress ?? "")),
      };
      sources.push(source);
      index = sources.length - 1;
      const change = (entry: GalleryEntry, load = source.load): void => {
        source.entry = entry;
        source.load = load;
        loads.delete(sources.indexOf(source));
        entries = sources.map(({ entry: each }) => each);
      };
      change(source.entry);
      return {
        update: (now) => change({ sourceFile, reconstructed: true, progress: now }),
        fail: (reason) => change({ sourceFile, reconstructed: true, progress: reason, failed: true }),
        done: (bundle) =>
          change({ sourceFile: bundle.sourceFile, reconstructed: bundle.reconstructed }, () =>
            Promise.resolve(bundle),
          ),
      };
    },
  };
}
