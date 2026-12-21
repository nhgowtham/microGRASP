/**
 * Raw files in the web app: the browser never reads raw formats (ADR 0001), so a dropped raw file
 * or EBSD slice stack goes to the local helper (`micrograsp serve`, python/micrograsp/server.py),
 * which converts it and serves the Bundle.
 */
import { BundleError, loadBundleFromUrl, type Bundle } from "./bundle";
import { strings } from "./strings";

/** Suffixes of EBSD slice files (lower case), which the helper reconstructs as a stack. */
export const SLICE_SUFFIXES: readonly string[] = [".ctf", ".ang"];

/**
 * Suffixes of h5ebsd files (lower case), one file holding a whole stack (a scan per slice). A
 * .hdf5 file may be one too, or a DAMASK result: only the helper can tell (see loadBundleFromHelper).
 */
export const H5EBSD_SUFFIXES: readonly string[] = [".h5", ".h5ebsd"];

/** The helper's answer for a raw file that is an EBSD slice stack, to reconstruct instead. */
export const SLICE_STACK: unique symbol = Symbol();

/** Where `micrograsp serve` listens (its DEFAULT_PORT). 127.0.0.1, as localhost may mean ::1. */
export const HELPER_URL = "http://127.0.0.1:8737";

/**
 * Have the helper convert a raw Microstructure file (or take it from its cache); open the Bundle.
 * SLICE_STACK if the file is an h5ebsd slice stack, which needs the Reconstruction settings.
 */
export async function loadBundleFromHelper(
  file: File,
  fetchFile: typeof fetch = fetch,
): Promise<Bundle | typeof SLICE_STACK> {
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
  const answer = (await response.json()) as { bundle: string } | { slice_stack: true };
  return "slice_stack" in answer ? SLICE_STACK : loadBundleFromUrl(HELPER_URL + answer.bundle, fetchFile);
}

/** The steps of a Reconstruction on the helper, in order, as it names them. */
export type ReconstructionStep = "reconstructing" | "meshing" | "bundle";

/** An EBSD slice stack to reconstruct: the dropped folder's name, its slices and the settings. */
export interface SliceStack {
  readonly name: string;
  readonly files: readonly File[];
  readonly sliceSpacingUm: number;
  readonly thresholdDeg: number;
}

/**
 * Have the helper reconstruct an EBSD slice stack (or take it from its cache), calling onStep as
 * each step starts; open the Bundle.
 */
export async function reconstructOnHelper(
  stack: SliceStack,
  onStep: (step: ReconstructionStep) => void,
  fetchFile: typeof fetch = fetch,
): Promise<Bundle> {
  // One body, the manifest line then the files, as server.py reads it; a Blob streams the files.
  const manifest = JSON.stringify({
    name: stack.name,
    files: stack.files.map(({ name, size }) => ({ name, size })),
    slice_spacing_um: stack.sliceSpacingUm,
    threshold_deg: stack.thresholdDeg,
  });
  let response: Response;
  try {
    response = await fetchFile(`${HELPER_URL}/reconstruct`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: new Blob([manifest, "\n", ...stack.files]),
    });
  } catch {
    throw new BundleError(strings.helperNotRunningForStack(stack.name));
  }
  if (!response.ok || response.body === null) {
    throw new BundleError(strings.helperRefused(stack.name, await response.text()));
  }
  for await (const line of jsonLines(response.body)) {
    const answer = line as { step?: ReconstructionStep; bundle?: string; error?: string };
    if (answer.step !== undefined) {
      onStep(answer.step);
    } else if (answer.error !== undefined) {
      throw new BundleError(strings.helperRefused(stack.name, answer.error));
    } else if (answer.bundle !== undefined) {
      return loadBundleFromUrl(HELPER_URL + answer.bundle, fetchFile);
    }
  }
  throw new BundleError(strings.reconstructionStopped(stack.name));
}

/** The JSON values of a stream of JSON lines, each as soon as its line is complete. */
async function* jsonLines(body: ReadableStream<Uint8Array>): AsyncGenerator<unknown> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      return;
    }
    // stream: a character split between two chunks is decoded once its second part comes.
    const lines = (pending + decoder.decode(value, { stream: true })).split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines.filter((text) => text.trim() !== "")) {
      yield JSON.parse(line);
    }
  }
}
