/**
 * Gallery: the ordered Bundles listed in a gallery.json (as `micrograsp gallery` writes it),
 * stepped through one Microstructure at a time, with the next one preloaded so a step shows it
 * without a visible wait.
 */
import { BundleError, loadBundleFromUrl, type Bundle } from "./bundle";
import { strings } from "./strings";

/** The newest Gallery format this viewer understands (gallery.json gallery_format_version). */
export const GALLERY_FORMAT_VERSION = 1;

export interface Gallery {
  /** Number of Microstructures in the Gallery. */
  readonly size: number;
  /** Position of the current Microstructure, from 0. */
  readonly index: number;
  /** The current Microstructure's Bundle. */
  current(): Promise<Bundle>;
  /** Move by delta places (wrapping round at either end) and return the new current Bundle. */
  step(delta: number): Promise<Bundle>;
}

interface GalleryJson {
  gallery_format_version: number;
  bundles: { path: string; source_file: string }[];
}

/** Open the Gallery whose gallery.json is at url; Bundle paths in it are relative to url. */
export async function openGallery(url: string, fetchFile: typeof fetch = fetch): Promise<Gallery> {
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
  const bundleUrls = gallery.bundles.map((entry) => folder + entry.path);
  const size = bundleUrls.length;
  // Loads in flight or done, by position; only the current and the next one are kept.
  const loads = new Map<number, Promise<Bundle>>();
  let index = 0;

  function load(position: number): Promise<Bundle> {
    const cached = loads.get(position);
    if (cached !== undefined) {
      return cached;
    }
    const bundleUrl = bundleUrls[position] ?? "";
    const loading = loadBundleFromUrl(bundleUrl, fetchFile);
    loads.set(position, loading);
    // A failed load is forgotten, so stepping to it again tries again.
    loading.catch(() => loads.delete(position));
    return loading;
  }

  function showCurrent(): Promise<Bundle> {
    const next = (index + 1) % size;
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
    size,
    get index() {
      return index;
    },
    current: showCurrent,
    step(delta) {
      index = (((index + delta) % size) + size) % size;
      return showCurrent();
    },
  };
}
