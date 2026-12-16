/**
 * Rehearsal recordings: the hand frames of a rehearsal, with the moments the presenter marked a
 * misfire, written to a file and read back so tests can replay them through the Session. Pure
 * logic, with no DOM, webcam or MediaPipe; the file format is described in
 * tests/fixtures/hands/README.md.
 */
import type { HandFrame, TrackedHand } from "./hands";
import type { Command, Session, ViewState } from "./session";

const FORMAT = "micrograsp-hand-recording";
/** The newest recording format version this viewer reads. */
export const RECORDING_FORMAT_VERSION = 1;
const LANDMARKS_PER_HAND = 21;
// 1e-4 of the image is about a tenth of a pixel at 1280 px: far below MediaPipe's noise.
const LANDMARK_DECIMALS = 4;
const TIME_DECIMALS = 2;

/** A moment the presenter marked as a misfire, in ms from the first recorded frame. */
export interface Misfire {
  timeMs: number;
}

/** A recorded rehearsal: hand frames timed in ms from the first frame, and misfire marks. */
export interface Recording {
  frames: HandFrame[];
  misfires: Misfire[];
}

/** Raised when a file is not a recording this viewer can read. */
export class RecordingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RecordingError";
  }
}

export interface Recorder {
  readonly frameCount: number;
  readonly misfireCount: number;
  /** Add one hand frame from the tracker, with every hand it found (ignored ones too). */
  record(frame: HandFrame): void;
  /** Mark the latest recorded frame as the moment something misfired. */
  markMisfire(): void;
  /** The recording as the text of a recording file. */
  toFile(): string;
}

/** The hand frames and misfires on disk: each hand is 21 [x, y, z] landmarks. */
interface RecordingFile {
  format: typeof FORMAT;
  version: number;
  frames: { timeMs: number; imageAspect: number; hands: [number, number, number][][] }[];
  misfires: Misfire[];
}

function rounded(value: number, decimals: number): number {
  const scale = 10 ** decimals;
  return Math.round(value * scale) / scale;
}

/** Start an empty recording; frame times are kept relative to the first frame recorded. */
export function createRecorder(): Recorder {
  const file: RecordingFile = { format: FORMAT, version: RECORDING_FORMAT_VERSION, frames: [], misfires: [] };
  let startMs: number | null = null;
  let latestMs = 0;

  return {
    get frameCount() {
      return file.frames.length;
    },
    get misfireCount() {
      return file.misfires.length;
    },
    record(frame) {
      startMs ??= frame.timeMs;
      latestMs = rounded(frame.timeMs - startMs, TIME_DECIMALS);
      file.frames.push({
        timeMs: latestMs,
        imageAspect: rounded(frame.imageAspect, LANDMARK_DECIMALS),
        hands: frame.hands.map((hand) =>
          hand.landmarks.map(({ x, y, z }) => [
            rounded(x, LANDMARK_DECIMALS),
            rounded(y, LANDMARK_DECIMALS),
            rounded(z, LANDMARK_DECIMALS),
          ]),
        ),
      });
    },
    markMisfire() {
      file.misfires.push({ timeMs: latestMs });
    },
    toFile() {
      return JSON.stringify(file);
    },
  };
}

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function parseHand(value: unknown): TrackedHand {
  if (!Array.isArray(value) || value.length !== LANDMARKS_PER_HAND) {
    throw new RecordingError(`Every hand in a recording must have ${LANDMARKS_PER_HAND} landmarks.`);
  }
  return {
    landmarks: value.map((landmark: unknown) => {
      if (!Array.isArray(landmark) || landmark.length !== 3 || !landmark.every(isNumber)) {
        throw new RecordingError("Every landmark in a recording must be three numbers [x, y, z].");
      }
      const [x, y, z] = landmark as [number, number, number];
      return { x, y, z };
    }),
  };
}

function parseFrame(value: unknown): HandFrame {
  const frame = value as Partial<Record<"timeMs" | "imageAspect" | "hands", unknown>> | null;
  if (
    typeof frame !== "object" ||
    frame === null ||
    !isNumber(frame.timeMs) ||
    !isNumber(frame.imageAspect) ||
    !Array.isArray(frame.hands)
  ) {
    throw new RecordingError("Every frame in a recording needs timeMs, imageAspect and hands.");
  }
  return { timeMs: frame.timeMs, imageAspect: frame.imageAspect, hands: frame.hands.map(parseHand) };
}

/** Read the text of a recording file; throws a RecordingError if this viewer cannot read it. */
export function parseRecording(text: string): Recording {
  const file = JSON.parse(text) as Partial<Record<keyof RecordingFile, unknown>> | null;
  if (typeof file !== "object" || file === null || file.format !== FORMAT || !isNumber(file.version)) {
    throw new RecordingError("This is not a microGRASP hand recording.");
  }
  if (file.version > RECORDING_FORMAT_VERSION) {
    throw new RecordingError(
      `This recording has format version ${file.version}, which is newer than this viewer ` +
        `reads (up to version ${RECORDING_FORMAT_VERSION}).`,
    );
  }
  if (!Array.isArray(file.frames) || !Array.isArray(file.misfires)) {
    throw new RecordingError("A recording needs a list of frames and a list of misfires.");
  }
  return {
    frames: file.frames.map(parseFrame),
    misfires: file.misfires.map((misfire: unknown) => {
      const timeMs = (misfire as Partial<Misfire> | null)?.timeMs;
      if (!isNumber(timeMs)) {
        throw new RecordingError("Every misfire in a recording needs a timeMs.");
      }
      return { timeMs };
    }),
  };
}

/** The Commands one recorded frame triggered and the view state right after it. */
export interface ReplayStep {
  timeMs: number;
  commands: Command[];
  view: ViewState;
}

/**
 * Feed a recording's frames through session in order, advancing its damped camera by the
 * recorded time between frames, so a replay never depends on the wall clock.
 */
export function replay(recording: Recording, session: Session): ReplayStep[] {
  let previousMs: number | null = null;
  return recording.frames.map((frame) => {
    session.tick(previousMs === null ? 0 : (frame.timeMs - previousMs) / 1000);
    previousMs = frame.timeMs;
    const commands = session.handleHands(frame);
    return { timeMs: frame.timeMs, commands, view: structuredClone(session.view) };
  });
}
