/**
 * Writes the synthetic Pose recordings in this folder (see README.md). No webcam is involved:
 * each hand is built by forward kinematics from joint bends (palm towards the camera, fingers
 * curling towards it), given a little seeded tremor, and written with the real recorder.
 *
 * Run from the repository root: node tests/fixtures/hands/make-synthetic-poses.ts
 */
import { writeFileSync } from "node:fs";
import type { HandFrame, Landmark, TrackedHand } from "../../../web/src/hands.ts";
import { createRecorder } from "../../../web/src/rehearsal.ts";

type Vec3 = [number, number, number];
/** The six Poses, and a relaxed hand with every finger half bent, which is none of them. */
type Shape = "fist" | "openPalm" | "point" | "pinch" | "vSign" | "thumbsUp" | "relaxed";

const FRAME_MS = 1000 / 30;
const IMAGE_ASPECT = 16 / 9;
const PALM_SIZE_IMAGE_HEIGHTS = 0.16;
const WRIST_AT: [number, number] = [0.45, 0.8];
const TREMOR = 0.0015;

const DEG = Math.PI / 180;
// Hand-local coordinates in palm sizes (wrist to middle-finger base = 1): x to the thumb's
// opposite side, y down the image, z away from the camera. Fingers point up (-y).
const FINGERS = [
  { base: [-0.32, -0.92], lengths: [0.42, 0.25, 0.2], spread: -0.15 }, // index
  { base: [0, -1], lengths: [0.46, 0.28, 0.22], spread: 0 }, // middle
  { base: [0.28, -0.94], lengths: [0.43, 0.27, 0.21], spread: 0.12 }, // ring
  { base: [0.52, -0.82], lengths: [0.34, 0.2, 0.18], spread: 0.25 }, // pinky
] as const;
const THUMB_BASE: Vec3 = [-0.25, -0.3, 0];
const THUMB_LENGTHS = [0.35, 0.3, 0.25] as const;

const STRAIGHT = [5 * DEG, 5 * DEG, 5 * DEG];
const CURLED = [75 * DEG, 100 * DEG, 60 * DEG];
const HALF_BENT = [30 * DEG, 45 * DEG, 20 * DEG];

/** A finger from its base, given the bend of each of its three joints towards the camera. */
function fingerChain(base: readonly number[], lengths: readonly number[], spread: number, bends: number[]): Vec3[] {
  const points: Vec3[] = [[base[0] ?? 0, base[1] ?? 0, 0]];
  let bend = 0;
  lengths.forEach((length, joint) => {
    bend += bends[joint] ?? 0;
    const last = points[points.length - 1] as Vec3;
    const direction: Vec3 = [
      Math.sin(spread) * Math.cos(bend),
      -Math.cos(spread) * Math.cos(bend),
      -Math.sin(bend),
    ];
    points.push([last[0] + length * direction[0], last[1] + length * direction[1], last[2] + length * direction[2]]);
  });
  return points;
}

/** The thumb: it starts pointing up and out at baseAngle and bends across the palm. */
function thumbChain(baseAngle: number, bends: number[]): Vec3[] {
  const points: Vec3[] = [THUMB_BASE];
  let angle = baseAngle;
  THUMB_LENGTHS.forEach((length, joint) => {
    angle += bends[joint] ?? 0;
    const last = points[points.length - 1] as Vec3;
    const towardsCamera = 0.3 * (angle - baseAngle);
    points.push([
      last[0] + length * Math.sin(angle) * Math.cos(towardsCamera),
      last[1] - length * Math.cos(angle) * Math.cos(towardsCamera),
      last[2] - length * Math.sin(towardsCamera),
    ]);
  });
  return points;
}

const THUMB_OUT = thumbChain(-50 * DEG, [0, 8 * DEG, 8 * DEG]);
const THUMB_TUCKED = thumbChain(-20 * DEG, [40 * DEG, 50 * DEG, 40 * DEG]);

/** A thumb bowed from its base to just beside target, so the two tips touch. */
function thumbTo(target: Vec3): Vec3[] {
  const along = (f: number, bow: number): Vec3 => [
    THUMB_BASE[0] + f * (target[0] - THUMB_BASE[0]) - bow,
    THUMB_BASE[1] + f * (target[1] - THUMB_BASE[1]) + bow,
    THUMB_BASE[2] + f * (target[2] - THUMB_BASE[2]),
  ];
  return [THUMB_BASE, along(0.4, 0.08), along(0.75, 0.05), [target[0] + 0.03, target[1] + 0.03, target[2]]];
}

/** The 21 landmarks of a shape, in hand-local coordinates, and its rotation in the image. */
function localShape(shape: Shape): { points: Vec3[]; rotationRad: number } {
  const fingers = (bends: number[][], spreads?: number[]) =>
    FINGERS.map((f, i) => fingerChain(f.base, f.lengths, spreads?.[i] ?? f.spread, bends[i] ?? STRAIGHT));
  const assemble = (thumb: Vec3[], chains: Vec3[][], rotationRad = 0) => ({
    points: [[0, 0, 0] as Vec3, ...thumb, ...chains.flat()],
    rotationRad,
  });
  switch (shape) {
    case "relaxed":
      return assemble(THUMB_OUT, fingers([HALF_BENT, HALF_BENT, HALF_BENT, HALF_BENT]));
    case "openPalm":
      return assemble(THUMB_OUT, fingers([STRAIGHT, STRAIGHT, STRAIGHT, STRAIGHT]));
    case "fist":
      return assemble(THUMB_TUCKED, fingers([CURLED, CURLED, CURLED, CURLED], [0, 0, 0, 0]));
    case "point":
      return assemble(THUMB_TUCKED, fingers([STRAIGHT, CURLED, CURLED, CURLED], [0, 0, 0, 0]));
    case "vSign":
      return assemble(THUMB_TUCKED, fingers([STRAIGHT, STRAIGHT, CURLED, CURLED], [-0.25, 0.1, 0, 0]));
    case "pinch": {
      const chains = fingers([HALF_BENT, STRAIGHT, STRAIGHT, STRAIGHT]);
      const indexTip = chains[0]?.[3] ?? [0, 0, 0];
      return assemble(thumbTo(indexTip), chains);
    }
    case "thumbsUp": {
      // A fist turned in the image until the outstretched thumb points straight up.
      const tip = THUMB_OUT[3] as Vec3;
      const base = THUMB_OUT[1] as Vec3;
      const thumbAngle = Math.atan2(tip[1] - base[1], tip[0] - base[0]);
      return assemble(THUMB_OUT, fingers([CURLED, CURLED, CURLED, CURLED], [0, 0, 0, 0]), -Math.PI / 2 - thumbAngle);
    }
  }
}

/** Deterministic pseudo-random numbers in [-1, 1), so the recordings are reproducible. */
function tremorSource(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 2 ** 32;
    return (state / 2 ** 32) * 2 - 1;
  };
}

function imageLandmarks(shape: Shape): Landmark[] {
  const { points, rotationRad } = localShape(shape);
  const [cos, sin] = [Math.cos(rotationRad), Math.sin(rotationRad)];
  return points.map(([x, y, z]) => {
    const [rx, ry] = [x * cos - y * sin, x * sin + y * cos];
    return {
      x: WRIST_AT[0] + (rx * PALM_SIZE_IMAGE_HEIGHTS) / IMAGE_ASPECT,
      y: WRIST_AT[1] + ry * PALM_SIZE_IMAGE_HEIGHTS,
      z: (z * PALM_SIZE_IMAGE_HEIGHTS) / IMAGE_ASPECT,
    };
  });
}

/**
 * One hand doing shapes in turn, each for its duration (null: no hand). The first frame of a
 * new shape is half-way between the old and the new, as a real hand passes through.
 */
function record(segments: [Shape | null, number][], seed: number): string {
  const tremor = tremorSource(seed);
  const recorder = createRecorder();
  let startMs = 0;
  let previous: Shape | null = null;
  for (const [shape, durationMs] of segments) {
    const frames = Math.round(durationMs / FRAME_MS);
    for (let k = 0; k < frames; k++) {
      const timeMs = Math.round((startMs + k * FRAME_MS) * 100) / 100;
      const hands: TrackedHand[] = [];
      if (shape !== null) {
        const target = imageLandmarks(shape);
        const from = k === 0 && previous !== null ? imageLandmarks(previous) : target;
        const drift = 0.01 * Math.sin(timeMs / 400);
        hands.push({
          landmarks: target.map((to, i) => {
            const was = from[i] ?? to;
            return {
              x: (was.x + to.x) / 2 + drift + TREMOR * tremor(),
              y: (was.y + to.y) / 2 + TREMOR * tremor(),
              z: (was.z + to.z) / 2 + TREMOR * tremor(),
            };
          }),
        });
      }
      const frame: HandFrame = { timeMs, imageAspect: IMAGE_ASPECT, hands };
      recorder.record(frame);
    }
    startMs += frames * FRAME_MS;
    previous = shape;
  }
  return recorder.toFile();
}

const folder = new URL("./", import.meta.url);
const write = (name: string, text: string) => writeFileSync(new URL(name, folder), text + "\n");

const POSES: [Shape, string][] = [
  ["fist", "pose-fist.json"],
  ["openPalm", "pose-open-palm.json"],
  ["point", "pose-point.json"],
  ["pinch", "pose-pinch.json"],
  ["vSign", "pose-v-sign.json"],
  ["thumbsUp", "pose-thumbs-up.json"],
];
POSES.forEach(([shape, name], i) => {
  const segments: [Shape | null, number][] =
    shape === "openPalm"
      ? [[null, 100], ["openPalm", 800], [null, 200]]
      : [[null, 100], ["openPalm", 300], [shape, 600], ["openPalm", 400]];
  write(name, record(segments, i + 1));
});

// A relaxed hand passing through each Pose for three frames: with the half-way frames on
// either side, the Pose is in view for about 100 ms, less than the dwell.
const PASS_MS = 3 * FRAME_MS;
write(
  "passing-through-poses.json",
  record(
    [
      [null, 100],
      ["relaxed", 400],
      ...(["fist", "openPalm", "point", "vSign", "pinch", "thumbsUp"] as const).flatMap(
        (shape): [Shape, number][] => [
          [shape, PASS_MS],
          ["relaxed", 400],
        ],
      ),
    ],
    11,
  ),
);

write(
  "fist-with-dropout.json",
  record(
    [
      [null, 100],
      ["openPalm", 300],
      ["fist", 400],
      // The tracker loses the hand for two frames.
      [null, 2 * FRAME_MS],
      ["fist", 400],
      ["openPalm", 400],
    ],
    12,
  ),
);
