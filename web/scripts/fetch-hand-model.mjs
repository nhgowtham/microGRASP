// Fetch MediaPipe's hand landmark model into web/models/, so the app ships it and tracks hands
// offline (the desktop app has no internet on stage). Run before every dev server and build.
//
// Model: Google's hand_landmarker.task, float16, version 1 (about 7.8 MB), Apache License 2.0,
// https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker
// Pinned by hash, so a changed file at the URL fails the build instead of changing the tracker.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import process from "node:process";

const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";
const MODEL_SHA256 = "fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1";
const modelDir = new globalThis.URL("../models/", import.meta.url);
const modelFile = new globalThis.URL("hand_landmarker.task", modelDir);

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

if (!existsSync(modelFile) || sha256(readFileSync(modelFile)) !== MODEL_SHA256) {
  const response = await globalThis.fetch(MODEL_URL);
  if (!response.ok) {
    process.stderr.write(`Could not fetch the hand model: ${response.status} from ${MODEL_URL}\n`);
    process.exit(1);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (sha256(bytes) !== MODEL_SHA256) {
    process.stderr.write(`The hand model at ${MODEL_URL} has changed (sha256 ${sha256(bytes)})\n`);
    process.exit(1);
  }
  mkdirSync(modelDir, { recursive: true });
  writeFileSync(modelFile, bytes);
}
