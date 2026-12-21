/**
 * Tracker adapter: the only module that touches the webcam and MediaPipe. It opens the camera
 * (asking for 60 fps), runs MediaPipe Hand Landmarker on the GPU on every new camera image, and
 * emits a hand frame per image. Everything downstream sees hand frames only, so tests replace
 * this module with recorded or synthetic frames.
 */
import { HandLandmarker } from "@mediapipe/tasks-vision";
// The Wasm runtime and the hand model ship with the app (not from a CDN), so the desktop app
// works offline. The model is Google's hand landmark model (float16, about 7.8 MB), fetched into
// web/models/ before each build by scripts/fetch-hand-model.mjs.
import wasmLoaderUrl from "@mediapipe/tasks-vision/vision_wasm_internal.js?url";
import wasmBinaryUrl from "@mediapipe/tasks-vision/vision_wasm_internal.wasm?url";
import handModelUrl from "../models/hand_landmarker.task?url";
import { TrackerError, type HandFrame } from "./hands";

// More than the two Presenter hands, so the Presenter-hand filter, not MediaPipe, decides
// which hands count: with a limit of two, a hand in the front row could displace the presenter's.
const MAX_TRACKED_HANDS = 4;
const CAMERA_FRAME_RATE_HZ = 60;

/**
 * Open the webcam and start emitting hand frames; rejects with a TrackerError if it cannot.
 * Aborting signal stops tracking and turns the camera off.
 */
export async function startTracker(onFrame: (frame: HandFrame) => void, signal?: AbortSignal): Promise<void> {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  const camera = await openCamera();
  video.srcObject = camera;
  let landmarker: HandLandmarker;
  try {
    await video.play();
    landmarker = await createLandmarker();
  } catch (error) {
    // Turn the camera (and its light) off again: nothing will track its images.
    camera.getTracks().forEach((track) => track.stop());
    throw error instanceof TrackerError ? error : new TrackerError("trackerFailed", String(error));
  }
  const stop = (): void => {
    camera.getTracks().forEach((track) => track.stop());
    landmarker.close();
  };
  if (signal?.aborted === true) {
    stop();
    return;
  }
  signal?.addEventListener("abort", stop, { once: true });

  let lastImageTimeS = -1;
  let lastDetectionMs = -1;
  const track = (nowMs: number): void => {
    if (signal?.aborted === true) {
      return;
    }
    // Track each camera image once, and give MediaPipe strictly increasing timestamps.
    if (video.currentTime !== lastImageTimeS && nowMs > lastDetectionMs) {
      lastImageTimeS = video.currentTime;
      lastDetectionMs = nowMs;
      const result = landmarker.detectForVideo(video, nowMs);
      onFrame({
        timeMs: nowMs,
        imageAspect: video.videoWidth / Math.max(video.videoHeight, 1),
        hands: result.landmarks.map((landmarks) => ({
          landmarks: landmarks.map(({ x, y, z }) => ({ x, y, z })),
        })),
      });
    }
    requestAnimationFrame(track);
  };
  requestAnimationFrame(track);
}

async function openCamera(): Promise<MediaStream> {
  // navigator.mediaDevices is missing on pages not served over HTTPS or from localhost.
  if (navigator.mediaDevices === undefined) {
    throw new TrackerError("noCamera");
  }
  try {
    return await navigator.mediaDevices.getUserMedia({
      video: { frameRate: { ideal: CAMERA_FRAME_RATE_HZ }, facingMode: "user" },
      audio: false,
    });
  } catch (error) {
    const name = error instanceof DOMException ? error.name : "";
    if (name === "NotAllowedError" || name === "SecurityError") {
      throw new TrackerError("cameraRefused");
    }
    if (name === "NotFoundError" || name === "OverconstrainedError") {
      throw new TrackerError("noCamera");
    }
    throw new TrackerError("trackerFailed", String(error));
  }
}

async function createLandmarker(): Promise<HandLandmarker> {
  try {
    return await HandLandmarker.createFromOptions(
      { wasmLoaderPath: wasmLoaderUrl, wasmBinaryPath: wasmBinaryUrl },
      {
        baseOptions: { modelAssetPath: handModelUrl, delegate: "GPU" },
        runningMode: "VIDEO",
        numHands: MAX_TRACKED_HANDS,
      },
    );
  } catch (error) {
    throw new TrackerError("trackerFailed", String(error));
  }
}
