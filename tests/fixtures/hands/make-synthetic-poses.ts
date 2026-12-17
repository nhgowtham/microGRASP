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
/** The seven Poses, and a relaxed hand with every finger half bent, which is none of them. */
type Shape = "fist" | "openPalm" | "point" | "pinch" | "vSign" | "thumbsUp" | "littleFinger" | "relaxed";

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
    case "littleFinger":
      return assemble(THUMB_TUCKED, fingers([CURLED, CURLED, CURLED, STRAIGHT], [0, 0, 0, 0.25]));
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

/** Where one hand is: its wrist in normalised image coordinates and its turn in the image. */
interface Placement {
  wrist: [number, number];
  /** Turn of the hand in the image, about the wrist, in radians (positive: clockwise in the camera image). */
  rollRad: number;
  /** A left hand: the right hand reflected left to right. */
  left: boolean;
}

function imageLandmarks(shape: Shape, placement: Placement): Landmark[] {
  const { points, rotationRad } = localShape(shape);
  const angle = rotationRad + placement.rollRad;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const side = placement.left ? -1 : 1;
  return points.map(([x, y, z]) => {
    const [rx, ry] = [side * (x * cos - y * sin), x * sin + y * cos];
    return {
      x: placement.wrist[0] + (rx * PALM_SIZE_IMAGE_HEIGHTS) / IMAGE_ASPECT,
      y: placement.wrist[1] + ry * PALM_SIZE_IMAGE_HEIGHTS,
      z: (z * PALM_SIZE_IMAGE_HEIGHTS) / IMAGE_ASPECT,
    };
  });
}

/**
 * How a hand moves during a segment, spread evenly over it: its wrist by (dx, dy) image
 * heights (x to the right of the camera image, y down) and its turn by rollDeg (clockwise in
 * the camera image).
 */
interface Motion {
  dx?: number;
  dy?: number;
  rollDeg?: number;
}

/** A shape held for durationMs (null: no hand), while the hand makes motion. */
type Segment = [Shape | null, number, Motion?];

interface HandScript {
  segments: Segment[];
  /** Where the wrist starts, in normalised image coordinates. */
  wristAt?: [number, number];
  left?: boolean;
}

/** Where a hand is fraction f of the way through a segment that starts at placement. */
function moved(placement: Placement, motion: Motion | undefined, f: number): Placement {
  return {
    wrist: [
      placement.wrist[0] + (f * (motion?.dx ?? 0)) / IMAGE_ASPECT,
      placement.wrist[1] + f * (motion?.dy ?? 0),
    ],
    rollRad: placement.rollRad + f * (motion?.rollDeg ?? 0) * DEG,
    left: placement.left,
  };
}

/** Each hand's shape and placement at frame index k, or null where it is out of view. */
function handAt(script: HandScript, k: number): { shape: Shape; from: Shape; placement: Placement } | null {
  let placement: Placement = { wrist: script.wristAt ?? WRIST_AT, rollRad: 0, left: script.left ?? false };
  let first = 0;
  let previous: Shape | null = null;
  for (const [shape, durationMs, motion] of script.segments) {
    const frames = Math.round(durationMs / FRAME_MS);
    if (k < first + frames) {
      if (shape === null) {
        return null;
      }
      const j = k - first;
      return { shape, from: j === 0 && previous !== null ? previous : shape, placement: moved(placement, motion, j / frames) };
    }
    placement = moved(placement, motion, 1);
    first += frames;
    previous = shape;
  }
  return null;
}

/**
 * Hands doing shapes in turn, each for its duration (null: no hand), all starting at 0 ms. The
 * first frame of a new shape is half-way between the old and the new, as a real hand passes
 * through.
 */
function record(scripts: HandScript[], seed: number, tremorImageWidths = TREMOR): string {
  const tremor = tremorSource(seed);
  const recorder = createRecorder();
  const frameCount = Math.max(
    ...scripts.map(({ segments }) => segments.reduce((sum, [, durationMs]) => sum + Math.round(durationMs / FRAME_MS), 0)),
  );
  for (let k = 0; k < frameCount; k++) {
    const timeMs = Math.round(k * FRAME_MS * 100) / 100;
    const hands: TrackedHand[] = [];
    for (const script of scripts) {
      const at = handAt(script, k);
      if (at === null) {
        continue;
      }
      const target = imageLandmarks(at.shape, at.placement);
      const from = imageLandmarks(at.from, at.placement);
      const drift = 0.01 * Math.sin(timeMs / 400);
      hands.push({
        landmarks: target.map((to, i) => {
          const was = from[i] ?? to;
          return {
            x: (was.x + to.x) / 2 + drift + tremorImageWidths * tremor(),
            y: (was.y + to.y) / 2 + tremorImageWidths * tremor(),
            z: (was.z + to.z) / 2 + tremorImageWidths * tremor(),
          };
        }),
      });
    }
    const frame: HandFrame = { timeMs, imageAspect: IMAGE_ASPECT, hands };
    recorder.record(frame);
  }
  return recorder.toFile();
}

/** One hand doing shapes in turn. */
const oneHand = (segments: Segment[], seed: number) => record([{ segments }], seed);

const folder = new URL("./", import.meta.url);
const write = (name: string, text: string) => writeFileSync(new URL(name, folder), text + "\n");

const POSES: [Shape, string][] = [
  ["fist", "pose-fist.json"],
  ["openPalm", "pose-open-palm.json"],
  ["point", "pose-point.json"],
  ["pinch", "pose-pinch.json"],
  ["vSign", "pose-v-sign.json"],
  ["thumbsUp", "pose-thumbs-up.json"],
  ["littleFinger", "pose-little-finger.json"],
];
POSES.forEach(([shape, name], i) => {
  const segments: Segment[] =
    shape === "openPalm"
      ? [[null, 100], ["openPalm", 800], [null, 200]]
      : [[null, 100], ["openPalm", 300], [shape, 600], ["openPalm", 400]];
  write(name, oneHand(segments, i + 1));
});

// A relaxed hand passing through each Pose for three frames: with the half-way frames on
// either side, the Pose is in view for about 100 ms, less than the dwell.
const PASS_MS = 3 * FRAME_MS;
write(
  "passing-through-poses.json",
  oneHand(
    [
      [null, 100],
      ["relaxed", 400],
      ...(["fist", "openPalm", "point", "vSign", "pinch", "thumbsUp"] as const).flatMap(
        (shape): Segment[] => [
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
  oneHand(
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

// Navigate. The camera image is not mirrored: the presenter's right is the image's left (-x).
write(
  "navigate-orbit.json",
  oneHand(
    [
      [null, 100],
      ["openPalm", 500],
      // The presenter moves the open hand to their right by a third of the image height...
      ["openPalm", 500, { dx: -0.33 }],
      ["openPalm", 300],
      // ...then up by a fifth of it.
      ["openPalm", 400, { dy: -0.2 }],
      ["openPalm", 300],
    ],
    21,
  ),
);

// An open palm held still for 2.5 s with four times the usual tremor, on top of the slow sway.
write("navigate-tremor.json", record([{ segments: [[null, 100], ["openPalm", 2500]] }], 22, 4 * TREMOR));

// The presenter twists the open hand clockwise as they see it on the mirrored screen, which is
// anticlockwise in the camera image, by 60° about the wrist, holds, then twists it back.
write(
  "navigate-spin.json",
  oneHand(
    [
      [null, 100],
      ["openPalm", 500],
      ["openPalm", 500, { rollDeg: -60 }],
      ["openPalm", 400],
      ["openPalm", 500, { rollDeg: 60 }],
      ["openPalm", 300],
    ],
    23,
  ),
);

// Two open hands, a third of the image width apart, spread apart by a quarter of the image
// height in all, held, then brought back together.
const twoHands = (spread: number, seed: number) => {
  const segments = (outwards: number): Segment[] => [
    [null, 100],
    ["openPalm", 500],
    ["openPalm", 500, { dx: outwards * spread }],
    ["openPalm", 400],
    ["openPalm", 500, { dx: -outwards * spread }],
    ["openPalm", 600],
  ];
  return record(
    [
      { segments: segments(-1), wristAt: [0.32, 0.8], left: true },
      { segments: segments(1), wristAt: [0.62, 0.8] },
    ],
    seed,
  );
};
write("navigate-zoom.json", twoHands(0.125, 24));

// An open hand orbits the camera, then makes a fist twice: within 700 ms of each other (a
// double fist), or 900 ms apart (two single fists).
const fistTwice = (openBetweenMs: number, seed: number) =>
  oneHand(
    [
      [null, 100],
      ["openPalm", 500],
      ["openPalm", 500, { dx: -0.33, dy: -0.15 }],
      ["openPalm", 300],
      ["fist", 300],
      ["openPalm", openBetweenMs],
      ["fist", 350],
      ["openPalm", 600],
    ],
    seed,
  );
write("navigate-double-fist.json", fistTwice(250, 25));
write("navigate-two-slow-fists.json", fistTwice(600, 26));

// Mode switching. Three V-signs, each well after the last one's cooldown, with open palms between.
write(
  "mode-v-sign-cycle.json",
  oneHand(
    [
      [null, 100],
      ["openPalm", 300],
      ["vSign", 400],
      ["openPalm", 500],
      ["vSign", 400],
      ["openPalm", 500],
      ["vSign", 400],
      ["openPalm", 400],
    ],
    31,
  ),
);

// A V-sign, then straight into a thumbs-up, which is made during the Mode cooldown.
write(
  "mode-v-sign-then-thumbs-up.json",
  oneHand(
    [
      [null, 100],
      ["openPalm", 300],
      ["vSign", 300],
      ["thumbsUp", 600],
      ["openPalm", 400],
    ],
    32,
  ),
);

// A V-sign, then straight into a little-finger Pose, which is made during the Mode cooldown.
write(
  "mode-v-sign-then-little-finger.json",
  oneHand(
    [
      [null, 100],
      ["openPalm", 300],
      ["vSign", 300],
      ["littleFinger", 600],
      ["openPalm", 400],
    ],
    37,
  ),
);

// A V-sign, then straight into an open palm, made during the Mode cooldown, that moves to the
// presenter's right once the cooldown is over; then the hand relaxes, opens again and moves.
write(
  "mode-v-sign-then-orbit.json",
  oneHand(
    [
      [null, 100],
      ["openPalm", 300],
      ["vSign", 300],
      ["openPalm", 300],
      ["openPalm", 500, { dx: -0.33 }],
      ["openPalm", 300],
      ["relaxed", 300],
      ["openPalm", 300],
      ["openPalm", 500, { dx: 0.33 }],
      ["openPalm", 300],
    ],
    33,
  ),
);

// A V-sign, then straight into a thumbs-up, made during the Mode cooldown, that the tracker
// loses for two frames after the cooldown is over.
write(
  "mode-v-sign-then-thumbs-up-with-dropout.json",
  oneHand(
    [
      [null, 100],
      ["openPalm", 300],
      ["vSign", 300],
      ["thumbsUp", 400],
      [null, 2 * FRAME_MS],
      ["thumbsUp", 300],
      ["openPalm", 400],
    ],
    36,
  ),
);

// A V-sign, then straight into a fist, made during the Mode cooldown.
write(
  "mode-v-sign-then-fist.json",
  oneHand(
    [
      [null, 100],
      ["openPalm", 300],
      ["vSign", 300],
      ["fist", 400],
      ["openPalm", 400],
    ],
    35,
  ),
);

// A pinch held, then straight into a V-sign without opening the hand first.
write(
  "mode-v-sign-mid-pinch.json",
  oneHand(
    [
      [null, 100],
      ["openPalm", 300],
      ["pinch", 600],
      ["vSign", 500],
      ["openPalm", 400],
    ],
    34,
  ),
);

// Swipes: a fast sweep of the open hand to the side, by half the image height in 150 ms (five
// frames). The presenter swipes to their right (image left), holds, brings the hand back slowly,
// holds, and swipes to their left (image right).
write(
  "navigate-swipes.json",
  oneHand(
    [
      [null, 100],
      ["openPalm", 500],
      ["openPalm", 150, { dx: -0.5 }],
      ["openPalm", 700],
      ["openPalm", 1000, { dx: 0.5 }],
      ["openPalm", 400],
      ["openPalm", 150, { dx: 0.5 }],
      ["openPalm", 700],
    ],
    27,
  ),
);

// The same sweeps made slowly, over a second each: ordinary hand movement, which orbits.
write(
  "navigate-slow-sweeps.json",
  oneHand(
    [
      [null, 100],
      ["openPalm", 500],
      ["openPalm", 1000, { dx: -0.5 }],
      ["openPalm", 400],
      ["openPalm", 1000, { dx: 0.5 }],
      ["openPalm", 400],
      ["openPalm", 1000, { dx: 0.5 }],
      ["openPalm", 400],
    ],
    28,
  ),
);

// A swipe to the presenter's right and, 200 ms later, a fast return stroke to their left.
write(
  "navigate-swipe-and-back.json",
  oneHand(
    [
      [null, 100],
      ["openPalm", 500],
      ["openPalm", 150, { dx: -0.5 }],
      ["openPalm", 200],
      ["openPalm", 150, { dx: 0.5 }],
      ["openPalm", 700],
    ],
    29,
  ),
);

// A brisk move up by half the image height in 150 ms: as fast as a swipe, but not sideways.
write(
  "navigate-brisk-move-up.json",
  oneHand(
    [
      [null, 100],
      ["openPalm", 500],
      ["openPalm", 150, { dy: -0.5 }],
      ["openPalm", 700],
    ],
    30,
  ),
);

// Pick. A pointing hand, still, then moved to the presenter's right by a third of the image
// height, held, then pinched where it stopped.
const pointThenPinch = (moveDx: number, seed: number) =>
  oneHand(
    [
      [null, 100],
      ["point", 500],
      ["point", 400, { dx: moveDx }],
      ["point", 300],
      ["pinch", 400],
      ["openPalm", 400],
    ],
    seed,
  );
write("pick-point-and-pinch.json", pointThenPinch(-0.33, 41));
// The same, without the move: the pinch is made where the hand started.
write("pick-pinch-in-place.json", pointThenPinch(0, 42));

// Slice. An open palm, held still, raised by a fifth of the image height, held, then lowered
// by three fifths of it, which takes the Slice plane past the bottom of the Microstructure.
write(
  "slice-raise-lower.json",
  oneHand(
    [
      [null, 100],
      ["openPalm", 500],
      ["openPalm", 500, { dy: -0.2 }],
      ["openPalm", 400],
      ["openPalm", 1000, { dy: 0.6 }],
      ["openPalm", 400],
    ],
    51,
  ),
);

// An open palm, held still, tilted clockwise as the presenter sees it (anticlockwise in the
// camera image) by 40° about the wrist, held, tilted on by 25°, held, and on by 25° more, held.
write(
  "slice-tilt.json",
  oneHand(
    [
      [null, 100],
      ["openPalm", 500],
      ["openPalm", 500, { rollDeg: -40 }],
      ["openPalm", 400],
      ["openPalm", 400, { rollDeg: -25 }],
      ["openPalm", 400],
      ["openPalm", 400, { rollDeg: -25 }],
      ["openPalm", 400],
    ],
    52,
  ),
);
// Explode in Pick: the two open hands of navigate-zoom.json, spread apart, held, then brought
// back together.
write("pick-explode.json", twoHands(0.125, 43));

// Pull-out: a pointing hand moved onto the Grain at the right of the view, pinched there, then
// dragged up by a fifth of the image height while pinched, held, and let go into an open palm or
// straight into a V-sign.
const pinchAndDrag = (end: Shape, seed: number) =>
  oneHand(
    [
      [null, 100],
      ["point", 500],
      ["point", 400, { dx: -0.33 }],
      ["point", 300],
      ["pinch", 400],
      ["pinch", 400, { dy: -0.2 }],
      ["pinch", 300],
      [end, 500],
    ],
    seed,
  );
write("pick-pinch-and-drag.json", pinchAndDrag("openPalm", 44));
write("pick-pinch-drag-then-v-sign.json", pinchAndDrag("vSign", 45));

// Two hands, each with its own Poses: the presenter's second hand at the right of the camera image.
const SECOND_WRIST_AT: [number, number] = [0.8, 0.8];

// Frozen: one hand holds a fist from 400 to 2100 ms while the other makes a V-sign (600 to
// 1000 ms) and a thumbs-up (1300 to 1700 ms), which must do nothing.
write(
  "frozen-v-sign-and-thumbs-up.json",
  record(
    [
      { segments: [[null, 100], ["openPalm", 300], ["fist", 1700], ["openPalm", 400]] },
      {
        segments: [
          [null, 100],
          ["openPalm", 500],
          ["vSign", 400],
          ["openPalm", 300],
          ["thumbsUp", 400],
          ["openPalm", 800],
        ],
        wristAt: SECOND_WRIST_AT,
      },
    ],
    61,
  ),
);

// Frozen in Pick: one hand points at the Grain at the right of the view and pinches it at
// 1200 ms, while the other holds a fist from 800 to 1800 ms; the pinch is dragged up by a fifth
// of the image height from 1600 to 2000 ms, held, then let go into an open palm at 2300 ms.
write(
  "frozen-pinch-and-drag.json",
  record(
    [
      {
        segments: [
          [null, 100],
          ["point", 500],
          ["point", 400, { dx: -0.33 }],
          ["point", 200],
          ["pinch", 400],
          ["pinch", 400, { dy: -0.2 }],
          ["pinch", 300],
          ["openPalm", 400],
        ],
      },
      { segments: [[null, 100], ["openPalm", 700], ["fist", 1000], ["openPalm", 900]], wristAt: SECOND_WRIST_AT },
    ],
    62,
  ),
);

// A fist made by one hand (600 to 900 ms), then by the other (1250 to 1600 ms): within 700 ms,
// but not one hand making a fist twice.
write(
  "fists-from-two-hands.json",
  record(
    [
      { segments: [[null, 100], ["openPalm", 500], ["fist", 300], ["openPalm", 1300]] },
      { segments: [[null, 100], ["openPalm", 1150], ["fist", 350], ["openPalm", 600]], wristAt: SECOND_WRIST_AT },
    ],
    63,
  ),
);

// A pinch-and-drag let go into an open palm at 2400 ms, as the other hand comes into view at
// 2200 ms and makes a V-sign from 2400 ms: the pinching hand never shows the V-sign.
write(
  "pick-pinch-drag-other-hand-v-sign.json",
  record(
    [
      {
        segments: [
          [null, 100],
          ["point", 500],
          ["point", 400, { dx: -0.33 }],
          ["point", 300],
          ["pinch", 400],
          ["pinch", 400, { dy: -0.2 }],
          ["pinch", 300],
          ["openPalm", 600],
        ],
      },
      { segments: [[null, 2200], ["relaxed", 200], ["vSign", 600]], wristAt: SECOND_WRIST_AT },
    ],
    64,
  ),
);

// A pinch-and-drag that goes on moving up from 1700 to 2700 ms, while the other hand comes into
// view at 1500 ms and holds a little-finger Pose from 1900 to 2500 ms, which deselects the Grain
// mid-drag.
write(
  "pick-pinch-drag-other-hand-little-finger.json",
  record(
    [
      {
        segments: [
          [null, 100],
          ["point", 500],
          ["point", 400, { dx: -0.33 }],
          ["point", 300],
          ["pinch", 400],
          ["pinch", 1000, { dy: -0.3 }],
          ["openPalm", 400],
        ],
      },
      { segments: [[null, 1500], ["relaxed", 400], ["littleFinger", 600], ["relaxed", 600]], wristAt: SECOND_WRIST_AT },
    ],
    65,
  ),
);
