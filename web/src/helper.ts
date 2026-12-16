/**
 * Raw files in the web app: the browser never reads raw formats (ADR 0001), so a dropped raw file
 * goes to the local helper (`micrograsp serve`, python/micrograsp/server.py), which converts it
 * and serves the Bundle.
 */
import { BundleError, loadBundleFromUrl, type Bundle } from "./bundle";
import { strings } from "./strings";

/** Where `micrograsp serve` listens (its DEFAULT_PORT). 127.0.0.1, as localhost may mean ::1. */
export const HELPER_URL = "http://127.0.0.1:8737";

/** Have the helper convert a raw Microstructure file (or take it from its cache); open the Bundle. */
export async function loadBundleFromHelper(file: File, fetchFile: typeof fetch = fetch): Promise<Bundle> {
  let response: Response;
  try {
    response = await fetchFile(`${HELPER_URL}/convert?name=${encodeURIComponent(file.name)}`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: file,
    });
  } catch {
    // fetch rejects only when nothing answers: the helper is not running.
    throw new BundleError(strings.helperNotRunning(file.name));
  }
  if (!response.ok) {
    throw new BundleError(strings.helperRefused(file.name, await response.text()));
  }
  const answer = (await response.json()) as { bundle: string };
  return loadBundleFromUrl(HELPER_URL + answer.bundle, fetchFile);
}
