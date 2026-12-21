# Hand recordings

Recorded hand frames for replay tests of the Session (`web/src/rehearsal.test.ts`). Each file is
one rehearsal: what the tracker adapter saw, frame by frame, plus the moments the presenter
marked a misfire. Tests replay a file through a fresh Session and check the Commands and view
state that come out; the Session never reads a clock, so a replay gives the same result every
time.

## Making a recording

1. Open the web app with hand tracking on (camera allowed).
2. Press **R** to start rehearsal mode. A status line at the bottom right says it is recording.
3. Rehearse. Whenever something misfires (a Command you did not mean, or one that did not come),
   press **M** straight away to mark the moment.
4. Press **R** again. The browser downloads `micrograsp-rehearsal-<date and time>.json`.
5. Trim it to the few seconds that matter, give it a name that says what it shows (for example
   `v-sign-mid-pinch.json`), and add it here with a test that replays it.

Keep recordings short (a few seconds): they are test fixtures.

The `pose-*.json`, `passing-through-poses.json`, `fist-with-dropout.json`, `navigate-*.json`,
`import-*.json`, `mode-*.json`, `pick-*.json`, `slice-*.json` and `shutter-*.json` recordings are synthetic. To change them, edit `make-synthetic-poses.ts` and run, from the repository root:

```sh
node tests/fixtures/hands/make-synthetic-poses.ts
```

The `real-*.json` recordings are real: cut from one 12-minute rehearsal recorded live with a
webcam on 2026-12-21 (4:3 image), each a few seconds with `timeMs` rebased to 0 and no misfire
marks. The times in the table are those of the clip.

## Format (version 1)

A UTF-8 JSON object:

```json
{
  "format": "micrograsp-hand-recording",
  "version": 1,
  "frames": [
    { "timeMs": 0, "imageAspect": 1.7778, "hands": [[[0.35, 0.75, 0], "… 21 landmarks …"]] }
  ],
  "misfires": [{ "timeMs": 233.33 }]
}
```

- `format`: always `"micrograsp-hand-recording"`.
- `version`: the format version. The viewer refuses a recording newer than it reads.
- `frames`: one entry per camera image the tracker processed, in order.
  - `timeMs`: when the image was taken, in ms from the first recorded frame (2 decimals).
  - `imageAspect`: camera image width over height.
  - `hands`: every hand the tracker found, **including hands the Presenter-hand filter ignores**
    (too small or a third hand), so replays also test the filter. Each hand is MediaPipe's 21
    landmarks, wrist first, in MediaPipe's order, each `[x, y, z]`: x a fraction of the image
    width from the left of the camera image (not mirrored), y a fraction of the image height
    from the top, z MediaPipe's depth relative to the wrist on about the scale of x. Values are
    rounded to 4 decimals (about a tenth of a pixel at 1280 px wide).
- `misfires`: moments the presenter pressed M, each the `timeMs` of the latest frame recorded
  before the key press.

## Recordings

| File | What it shows | Source |
| --- | --- | --- |
| `synthetic-presenter-and-bystanders.json` | 16 frames at 30 fps, 16:9: one open Presenter hand moving right (frames 0–13); a distant hand too small to count (frames 5–9); the presenter's second hand plus a third, smaller hand in the front row (frames 10–13); no hands (frames 14–15); a misfire mark at frame 7. | Synthetic: made-up landmarks of an open hand written with the real recorder (`createRecorder` in `web/src/rehearsal.ts`), not captured from a camera. |
| `pose-fist.json` | 30 fps, 16:9: no hand (0–100 ms), open palm (100–400 ms), fist (400–1000 ms), open palm (1000–1400 ms). | Synthetic: hands built by forward kinematics from joint bends with seeded tremor, written with the real recorder by `make-synthetic-poses.ts`. |
| `pose-point.json` | As `pose-fist.json`, with point in place of the fist. | Synthetic, as above. |
| `pose-pinch.json` | As `pose-fist.json`, with pinch (thumb and index tips touching) in place of the fist. | Synthetic, as above. |
| `pose-v-sign.json` | As `pose-fist.json`, with V-sign in place of the fist. | Synthetic, as above. |
| `pose-thumbs-up.json` | As `pose-fist.json`, with thumbs up (a fist turned so the thumb points up) in place of the fist. | Synthetic, as above. |
| `pose-thumbs-left.json` | As `pose-thumbs-up.json`, with the thumb pointing to the presenter's left as seen on the mirrored screen (image +x). | Synthetic, as above. |
| `pose-thumbs-right.json` | As `pose-thumbs-up.json`, with the thumb pointing to the presenter's right as seen on the mirrored screen (image -x). | Synthetic, as above. |
| `pose-loose-thumb.json` | As `pose-thumbs-left.json`, with the thumb 35° above sideways: a near-miss, recognised as a fist. | Synthetic, as above. |
| `pose-little-finger.json` | As `pose-fist.json`, with the little finger alone held up (thumb tucked, the other fingers curled) in place of the fist. | Synthetic, as above. |
| `pose-open-palm.json` | No hand (0–100 ms), open palm (100–900 ms), no hand (900–1100 ms). | Synthetic, as above. |
| `passing-through-poses.json` | A relaxed hand (fingers half bent: no Pose) passing through fist, open palm, point, V-sign, pinch and thumbs up, each for 3 frames (about 100 ms) with 400 ms of relaxed hand between. | Synthetic, as above. |
| `fist-with-dropout.json` | Open palm, then a fist from 400 ms to about 1267 ms, during which the tracker loses the hand for two frames (800–867 ms), then open palm. | Synthetic, as above. |
| `navigate-orbit.json` | 30 fps, 16:9: an open palm from 100 ms, held still to 600 ms, moved to the presenter's right (image left) by a third of the image height from 600 to 1100 ms, held, moved up by a fifth of the image height from 1400 to 1800 ms, held to 2100 ms. | Synthetic, as above. |
| `navigate-tremor.json` | 30 fps, 16:9: an open palm from 100 to 2600 ms, held still with four times the usual tremor on top of the usual slow sway. | Synthetic, as above. |
| `navigate-spin.json` | 30 fps, 16:9: an open palm from 100 ms, turned about the wrist by 60° clockwise as the presenter sees it on the mirrored screen (anticlockwise in the camera image) from 600 to 1100 ms, held, turned back from 1500 to 2000 ms, held to 2300 ms. | Synthetic, as above. |
| `navigate-zoom.json` | 30 fps, 16:9: two open palms (a left and a right hand) from 100 ms, wrists a third of the image width apart; spread apart by a quarter of the image height in all from 600 to 1100 ms, held, brought back together from 1500 to 2000 ms, held to 2600 ms. | Synthetic, as above. |
| `navigate-double-fist.json` | 30 fps, 16:9: an open palm from 100 ms, moved to the presenter's right and up from 600 to 1100 ms, held; a fist from 1400 to 1700 ms, open palm, a second fist from 1950 to 2300 ms (the fists start 550 ms apart), open palm to 2900 ms. | Synthetic, as above. |
| `navigate-two-slow-fists.json` | As `navigate-double-fist.json`, with 600 ms of open palm between the fists, so they start 900 ms apart. | Synthetic, as above. |
| `mode-v-sign-cycle.json` | 30 fps, 16:9: an open palm from 100 ms; V-signs from 400 to 1300, 1800 to 2700 and 3200 to 4100 ms, each held still for 600 ms, sliding the Mode carousel to Pick, Slice and Navigate in turn (0.12, 0.12 and 0.24 image heights: one Mode to the presenter's right, one more, and two to their left) over 200 ms, held for 100 ms and dropped, with open palms between and to 4500 ms. | Synthetic, as above. |
| `mode-v-sign-then-thumbs-up.json` | 30 fps, 16:9: an open palm from 100 ms, a V-sign sliding the Mode carousel to Pick (as in `mode-v-sign-cycle.json`) from 400 to 1300 ms, then straight into a thumbs-up to 1900 ms (made during the Mode cooldown), open palm to 2300 ms. | Synthetic, as above. |
| `mode-v-sign-then-little-finger.json` | As `mode-v-sign-then-thumbs-up.json`, with a little-finger Pose in place of the thumbs-up. | Synthetic, as above. |
| `mode-v-sign-then-orbit.json` | 30 fps, 16:9: an open palm from 100 ms, a V-sign sliding the Mode carousel two Modes to the presenter's left (to Navigate from Slice) from 400 to 1300 ms, then straight into an open palm (made during the Mode cooldown), held to 1600 ms, moved to the presenter's right by a third of the image height from 1600 to 2100 ms, held to 2400 ms; a relaxed hand (no Pose) to 2700 ms; an open palm again, held to 3000 ms, moved back to the presenter's left from 3000 to 3500 ms, held to 3800 ms. | Synthetic, as above. |
| `mode-v-sign-mid-pinch.json` | 30 fps, 16:9: an open palm from 100 ms, a pinch from 400 to 1000 ms, then straight into a V-sign sliding the Mode carousel to Slice (a seventh of the image height to the presenter's right; replayed in Pick) to 1900 ms, open palm to 2300 ms. | Synthetic, as above. |
| `mode-v-sign-then-fist.json` | 30 fps, 16:9: an open palm from 100 ms, a V-sign sliding the Mode carousel to Pick from 400 to 1300 ms, then straight into a fist to 1700 ms (made during the Mode cooldown), open palm to 2100 ms. | Synthetic, as above. |
| `mode-v-sign-then-thumbs-up-with-dropout.json` | 30 fps, 16:9: an open palm from 100 ms, a V-sign sliding the Mode carousel to Pick from 400 to 1300 ms, then straight into a thumbs-up (made during the Mode cooldown) to about 2367 ms, during which the tracker loses the hand for two frames (1700–1767 ms), open palm to about 2767 ms. | Synthetic, as above. |
| `mode-carousel-choose.json` | 30 fps, 16:9: an open palm from 100 ms, a V-sign from 400 ms held still to 1000 ms, moved to the presenter's right by a fifth of the image height (Navigate to Slice on the Mode carousel) to 1200 ms, held, and dropped into an open palm at 1300 ms, to 1800 ms. | Synthetic, as above. |
| `mode-carousel-cancel.json` | 30 fps, 16:9: an open palm from 100 ms, a V-sign held still from 400 to 1600 ms, open palm to 2100 ms. | Synthetic, as above. |
| `mode-carousel-there-and-back.json` | 30 fps, 16:9: an open palm from 100 ms, a V-sign from 400 ms held still to 1000 ms, moved up by a seventh of the image height to 1200 ms, to the presenter's right by 0.12 of it to 1400 ms (Navigate to Pick on the Mode carousel), held, back to the left to 1700 ms, held, and dropped into an open palm at 1800 ms, to 2300 ms. | Synthetic, as above. |
| `mode-carousel-brief-v-sign.json` | 30 fps, 16:9: an open palm from 100 ms, a V-sign from 400 to 700 ms (too brief to open the Mode carousel), moved up by a seventh of the image height from 550 ms, open palm to 1200 ms. | Synthetic, as above. |
| `navigate-swipes.json` | 30 fps, 16:9: an open palm from 100 ms, swiped to the presenter's right (image left) by half the image height in about 167 ms from 600 ms, held, brought back slowly over a second from 1467 ms, held, swiped to the presenter's left (image right) in the same way from 2867 ms, held to 3700 ms. | Synthetic, as above. |
| `navigate-slow-sweeps.json` | 30 fps, 16:9: as `navigate-swipes.json`, but every sweep takes a second: ordinary hand movement, not a swipe. | Synthetic, as above. |
| `navigate-swipe-and-back.json` | 30 fps, 16:9: an open palm from 100 ms, swiped to the presenter's right as in `navigate-swipes.json` from 600 ms, held for 200 ms, swiped straight back to their left from 967 ms, held to 1800 ms. | Synthetic, as above. |
| `navigate-brisk-move-up.json` | 30 fps, 16:9: an open palm from 100 ms, moved up by half the image height in about 167 ms from 600 ms (as fast as a swipe, but not sideways), held to 1433 ms. | Synthetic, as above. |
| `import-palm-push.json` | 30 fps, 16:9: an open palm from 100 ms, held still, pushed toward the camera from 600 ms so it looks 60% larger at 833 ms, held to 1433 ms. | Synthetic, as above. |
| `import-palm-push-then-withdraw.json` | 30 fps, 16:9: a palm push as in `import-palm-push.json` (600 to 833 ms), held, then the same open palm shrinks back and drifts to the presenter's left and down over 900 ms from 1067 ms and is gone from 1967 ms; a new open palm comes in at 2300 ms and moves to the presenter's left from 2800 ms. | Synthetic, as above. |
| `import-slow-approach.json` | 30 fps, 16:9: as `import-palm-push.json`, but the palm grows over 1.5 s: a near-miss. | Synthetic, as above. |
| `import-swipe-then-lower-arm.json` | 30 fps, 16:9: an open palm from 100 ms, swiped to the presenter's right from 600 ms, held, then lowered by half the image height from 1067 ms in about 267 ms, looking a third larger, and gone from 1333 ms: a near-miss for the palm push. | Synthetic, as above. |
| `pick-point-and-pinch.json` | 30 fps, 16:9: a point from 100 ms, held still to 600 ms (fingertip at about 57% of the mirrored view's width), moved to the presenter's right by a third of the image height from 600 to 1000 ms (fingertip to about 76%), held to 1300 ms, a pinch to 1700 ms, open palm to 2100 ms. | Synthetic, as above. |
| `pick-pinch-in-place.json` | As `pick-point-and-pinch.json`, but the pointing hand never moves. | Synthetic, as above. |
| `pick-explode.json` | As `navigate-zoom.json` (two open hands spread apart from 600 to 1100 ms, held, brought back together from 1500 to 2000 ms), replayed in Pick Mode to Explode. | Synthetic, as above. |
| `pick-pinch-and-drag.json` | As `pick-point-and-pinch.json` to the pinch at 1300 ms; the pinch is then dragged up by a fifth of the image height from 1700 to 2100 ms, held to 2400 ms, and let go into an open palm to 2900 ms. | Synthetic, as above. |
| `pick-pinch-drag-then-v-sign.json` | As `pick-pinch-and-drag.json`, but the pinch goes straight into a V-sign sliding the Mode carousel to Slice (a seventh of the image height to the presenter's right) at 2400 ms, dropped into an open palm at 3300 ms, to 3600 ms. | Synthetic, as above. |
| `slice-raise-lower.json` | 30 fps, 16:9: an open palm from 100 ms, held still to 600 ms, raised by a fifth of the image height from 600 to 1100 ms, held, lowered by three fifths of it from 1500 to 2500 ms, held to 2900 ms. | Synthetic, as above. |
| `slice-tilt.json` | 30 fps, 16:9: an open palm from 100 ms, held still to 600 ms, tilted about the wrist clockwise as the presenter sees it on the mirrored screen (anticlockwise in the camera image) by 40° from 600 to 1100 ms, held, by 25° more from 1500 to 1900 ms, held, and by 25° more from 2300 to 2700 ms, held to 3100 ms. | Synthetic, as above. |
| `frozen-v-sign-and-thumbs-up.json` | 30 fps, 16:9, two hands: one holds a fist from 400 to 2100 ms; the other, at the right of the image, makes a V-sign from 600 to 1000 ms and a thumbs-up from 1300 to 1700 ms, with open palms between, to 2600 ms. | Synthetic, as above. |
| `frozen-pinch-and-drag.json` | 30 fps, 16:9, two hands: one points, moves to the presenter's right as in `pick-point-and-pinch.json`, pinches at 1200 ms, drags up by a fifth of the image height from 1600 to 2000 ms, holds, opens at 2300 ms; the other, at the right of the image, holds a fist from 800 to 1800 ms. | Synthetic, as above. |
| `fists-from-two-hands.json` | 30 fps, 16:9, two hands: one makes a fist from 600 to 900 ms, the other, at the right of the image, from 1250 to 1600 ms; open palms otherwise, to 2200 ms. | Synthetic, as above. |
| `pick-pinch-drag-other-hand-v-sign.json` | As `pick-pinch-and-drag.json`, let go into an open palm at 2400 ms, while a second hand at the right of the image comes into view at 2200 ms relaxed and makes a V-sign sliding the Mode carousel to Slice from 2400 to 3300 ms, then an open palm to 3600 ms. | Synthetic, as above. |
| `pick-multi-pick.json` | 30 fps, 16:9, two hands: one points and moves to the presenter's right as in `pick-pinch-and-drag.json`, then three times: points (300 ms), pinches (from 1300 ms the first time), drags up by a fifth of the image height, holds, and opens while moving down by a tenth of it; the other, at the right of the image, holds a still open palm from 100 to 6400 ms. | Synthetic, as above. |
| `pick-pinch-drag-moving-palm.json` | As `pick-pinch-and-drag.json`, while a second hand at the right of the image is an open palm waving up and down by 0.15 image heights every 450 ms from 100 to 2800 ms: never still. | Synthetic, as above. |
| `pick-still-palm-and-moving-palm.json` | 30 fps, 16:9, two open palms from 100 ms: one, at the right of the image, held still to 2600 ms; the other moves away from it by a quarter of the image height from 600 to 1100 ms, holds, and comes back from 1500 to 2000 ms, to 2700 ms. | Synthetic, as above. |
| `pick-still-palm-and-thumbs-left.json` | 30 fps, 16:9, two hands from 100 ms: one, at the right of the image, an open palm held still to 2000 ms; the other an open palm to 600 ms, a thumbs left from 600 to 1400 ms, then an open palm to 2000 ms. | Synthetic, as above. |
| `thumb-swipe-back.json` | 30 fps, 16:9: an open palm from 100 ms, a thumbs left from 400 ms, held still to 700 ms, moved 0.3 image heights to the presenter's left (image +x) and 0.03 up over 700 ms, held to 1700 ms, then an open palm to 2000 ms: a thumb swipe left. | Synthetic, as above. |
| `thumb-swipe-held-still.json` | As `thumb-swipe-back.json`, with the thumbs left held still throughout. | Synthetic, as above. |
| `thumb-swipe-right.json` | As `thumb-swipe-back.json`, with the thumbs left moved 0.3 image heights to the presenter's right (image -x). | Synthetic, as above. |
| `thumb-swipe-too-short.json` | As `thumb-swipe-back.json`, with the thumbs left moved only 0.08 image heights to the presenter's left: a near-miss. | Synthetic, as above. |
| `thumb-swipe-tracker-jump.json` | 30 fps, 16:9: an open palm from 100 ms, a thumbs left from 400 ms held still, whose tracked wrist jumps 0.18 image heights to the presenter's left in one frame at about 900 ms and stays there to about 1733 ms, then an open palm: a tracker glitch, not a swipe. | Synthetic, as above. |
| `thumb-swipe-with-dropout.json` | As `thumb-swipe-back.json`, with the tracker losing the hand for two frames (about 1050–1117 ms) half-way through the swipe. | Synthetic, as above. |
| `thumb-swipe-beside-still-palm.json` | 30 fps, 16:9, two hands from 100 ms: one, at the right of the image, an open palm held still to 2100 ms; the other makes the swipe of `thumb-swipe-back.json`. | Synthetic, as above. |
| `mode-v-sign-then-thumb-swipe.json` | 30 fps, 16:9: an open palm from 100 ms, a V-sign sliding the Mode carousel to Pick from 400 to 1300 ms, then straight into a thumbs left (made during the Mode cooldown), held to 1500 ms, moved 0.3 image heights to the presenter's left to 2200 ms, held to 2400 ms, open palm to 2700 ms. | Synthetic, as above. |
| `shutter-beside-palm.json` | 30 fps, 16:9, two hands: one, at the right of the image, holds an open palm from 100 ms, turned about its wrist by 40° from 1400 to 2100 ms (still, as the wrist stays put); the other, a left hand about one palm width to its left at the same height, points to 700 ms, then makes a C (index curved, thumb held out, other fingers curled) whose index snaps down, curling, onto the thumb at 1200 ms, opens at 1600 ms and snaps shut again at 2100 ms, opens at 2500 ms, relaxed to 3400 ms. | Synthetic, as above. |
| `shutter-other-side.json` | As `shutter-beside-palm.json`, mirrored: the palm a left hand, the C a right hand on its other side. | Synthetic, as above. |
| `shutter-far-from-palm.json` | As `shutter-beside-palm.json`, but the C is at the other side of the image, far from the palm. | Synthetic, as above. |
| `shutter-slow-close.json` | As `shutter-beside-palm.json`, but the C closes once, slowly: half shut from 1200 to 1700 ms, shut to 2100 ms. | Synthetic, as above. |
| `shutter-in-cooldown.json` | 30 fps, 16:9, two hands: one holds a still open palm at the right of the image; the other, beside it, chooses Pick on the Mode carousel (V-sign from 400 to 1300 ms, moved up a seventh of the image height and to the presenter's right by 0.12 of it), makes a C at once and snaps it shut at 1400 ms (during the Mode cooldown), opens at 1800 ms and snaps shut again at 2300 ms, opens at 2700 ms, relaxed to 3400 ms. | Synthetic, as above. |
| `real-shutter-l-snap.json` | Real, 6 s, two hands: an open palm up from about 600 ms and held still; the other hand, about 2.5 palm sizes to its side at the same height, points with its thumb held out (an L, tips 1.1 to 1.4 palm sizes apart), half closes to 0.5 palm sizes and opens again at about 2400 ms (a near-miss), then snaps its index down onto its thumb (index bend 26° to 86°, gap 1.1 to 0.2 palm sizes in about 220 ms) at about 4800 ms and holds it as a fist. | Real: cut from the 2026-12-21 rehearsal, 121.0 to 127.0 s. |
| `real-shutter-l-snaps.json` | Real, 10 s, two hands: as `real-shutter-l-snap.json`, four L snaps beside the still palm at about 1100, 3300, 8300 and 9400 ms, each opened again after. | Real: 153.0 to 163.0 s. |
| `real-shutter-slow-c.json` | Real, 6 s, two hands: beside the still palm, a C (index curved at about 67°, thumb out, tips 0.75 palm sizes apart) closes in about 330 ms at about 1300 ms, opens, and closes again in about 330 ms at about 5100 ms, its index curling past 75° only 120 ms after the tips meet. | Real: 401.5 to 407.5 s. |
| `real-near-miss-palm-to-fist.json` | Real, 3 s, two hands: beside the still palm, the other hand closes from an open palm to a fist at about 1100 ms and again at about 2100 ms: a near-miss for the Shutter, a freeze. | Real: 172.5 to 175.5 s. |
| `real-multi-pick.json` | Real, 10 s, two hands: a palm held still; the other hand, 2.5 palm sizes beside it, points and pinches (middle, ring and little fingers curled) at about 1000, 4100 and 6800 ms; the last pinch hovers at the threshold and comes back at about 7300 ms. | Real: 301.5 to 311.5 s. |
| `real-multi-pick-thumb-out.json` | Real, 5 s, two hands: beside the still palm, a point with its thumb out 0.9 to 1.0 palm sizes (as wide as an L) closes to a pinch for one frame at about 2600 ms, points again, and pinches at about 4300 ms: a near-miss for the Shutter. | Real: 394.5 to 399.5 s. |
| `real-pick-pinch-without-point.json` | Real, 5.5 s, two hands: beside the still palm, the other hand comes up already pinching at about 1300 ms and again at about 3900 ms, never pointing first. | Real: 366.0 to 371.5 s. |
| `real-pick-curled-pinch.json` | Real, 3 s, two hands: beside the still palm, the other hand pinches hard (tips 0.06 to 0.2 palm sizes apart, index bent 65° to 81°, often read as a thumbs-up), half opens to 0.3 palm sizes and pinches again, twice: a near-miss for the Shutter. | Real: 327.5 to 330.5 s. |
| `real-pick-curled-pinch-2.json` | Real, 4.5 s, two hands: as `real-pick-curled-pinch.json`, with pinches at about 1500, 2000 and 3000 ms. | Real: 289.0 to 293.5 s. |
