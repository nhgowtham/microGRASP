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
`mode-*.json`, `pick-*.json` and `slice-*.json` recordings are synthetic. To change them, edit `make-synthetic-poses.ts` and run, from the repository root:

```sh
node tests/fixtures/hands/make-synthetic-poses.ts
```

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
| `mode-v-sign-cycle.json` | 30 fps, 16:9: an open palm from 100 ms; V-signs from 400 to 800, 1300 to 1700 and 2200 to 2600 ms, with open palms between and to 3000 ms. | Synthetic, as above. |
| `mode-v-sign-then-thumbs-up.json` | 30 fps, 16:9: an open palm from 100 ms, a V-sign from 400 to 700 ms, then straight into a thumbs-up to 1300 ms (made during the Mode cooldown), open palm to 1700 ms. | Synthetic, as above. |
| `mode-v-sign-then-little-finger.json` | As `mode-v-sign-then-thumbs-up.json`, with a little-finger Pose in place of the thumbs-up. | Synthetic, as above. |
| `mode-v-sign-then-orbit.json` | 30 fps, 16:9: an open palm from 100 ms, a V-sign from 400 to 700 ms, then straight into an open palm (made during the Mode cooldown), held to 1000 ms, moved to the presenter's right by a third of the image height from 1000 to 1500 ms, held to 1800 ms; a relaxed hand (no Pose) to 2100 ms; an open palm again, held to 2400 ms, moved back to the presenter's left from 2400 to 2900 ms, held to 3200 ms. | Synthetic, as above. |
| `mode-v-sign-mid-pinch.json` | 30 fps, 16:9: an open palm from 100 ms, a pinch from 400 to 1000 ms, then straight into a V-sign to 1500 ms, open palm to 1900 ms. | Synthetic, as above. |
| `mode-v-sign-then-fist.json` | 30 fps, 16:9: an open palm from 100 ms, a V-sign from 400 to 700 ms, then straight into a fist to 1100 ms (made during the Mode cooldown), open palm to 1500 ms. | Synthetic, as above. |
| `mode-v-sign-then-thumbs-up-with-dropout.json` | 30 fps, 16:9: an open palm from 100 ms, a V-sign from 400 to 700 ms, then straight into a thumbs-up (made during the Mode cooldown) to about 1767 ms, during which the tracker loses the hand for two frames (1100–1167 ms), open palm to about 2167 ms. | Synthetic, as above. |
| `navigate-swipes.json` | 30 fps, 16:9: an open palm from 100 ms, swiped to the presenter's right (image left) by half the image height in about 167 ms from 600 ms, held, brought back slowly over a second from 1467 ms, held, swiped to the presenter's left (image right) in the same way from 2867 ms, held to 3700 ms. | Synthetic, as above. |
| `navigate-slow-sweeps.json` | 30 fps, 16:9: as `navigate-swipes.json`, but every sweep takes a second: ordinary hand movement, not a swipe. | Synthetic, as above. |
| `navigate-swipe-and-back.json` | 30 fps, 16:9: an open palm from 100 ms, swiped to the presenter's right as in `navigate-swipes.json` from 600 ms, held for 200 ms, swiped straight back to their left from 967 ms, held to 1800 ms. | Synthetic, as above. |
| `navigate-brisk-move-up.json` | 30 fps, 16:9: an open palm from 100 ms, moved up by half the image height in about 167 ms from 600 ms (as fast as a swipe, but not sideways), held to 1433 ms. | Synthetic, as above. |
| `pick-point-and-pinch.json` | 30 fps, 16:9: a point from 100 ms, held still to 600 ms (fingertip at about 57% of the mirrored view's width), moved to the presenter's right by a third of the image height from 600 to 1000 ms (fingertip to about 76%), held to 1300 ms, a pinch to 1700 ms, open palm to 2100 ms. | Synthetic, as above. |
| `pick-pinch-in-place.json` | As `pick-point-and-pinch.json`, but the pointing hand never moves. | Synthetic, as above. |
| `pick-explode.json` | As `navigate-zoom.json` (two open hands spread apart from 600 to 1100 ms, held, brought back together from 1500 to 2000 ms), replayed in Pick Mode to Explode. | Synthetic, as above. |
| `pick-pinch-and-drag.json` | As `pick-point-and-pinch.json` to the pinch at 1300 ms; the pinch is then dragged up by a fifth of the image height from 1700 to 2100 ms, held to 2400 ms, and let go into an open palm to 2900 ms. | Synthetic, as above. |
| `pick-pinch-drag-then-v-sign.json` | As `pick-pinch-and-drag.json`, but the pinch goes straight into a V-sign at 2400 ms. | Synthetic, as above. |
| `slice-raise-lower.json` | 30 fps, 16:9: an open palm from 100 ms, held still to 600 ms, raised by a fifth of the image height from 600 to 1100 ms, held, lowered by three fifths of it from 1500 to 2500 ms, held to 2900 ms. | Synthetic, as above. |
| `slice-tilt.json` | 30 fps, 16:9: an open palm from 100 ms, held still to 600 ms, tilted about the wrist clockwise as the presenter sees it on the mirrored screen (anticlockwise in the camera image) by 40° from 600 to 1100 ms, held, by 25° more from 1500 to 1900 ms, held, and by 25° more from 2300 to 2700 ms, held to 3100 ms. | Synthetic, as above. |
| `frozen-v-sign-and-thumbs-up.json` | 30 fps, 16:9, two hands: one holds a fist from 400 to 2100 ms; the other, at the right of the image, makes a V-sign from 600 to 1000 ms and a thumbs-up from 1300 to 1700 ms, with open palms between, to 2600 ms. | Synthetic, as above. |
| `frozen-pinch-and-drag.json` | 30 fps, 16:9, two hands: one points, moves to the presenter's right as in `pick-point-and-pinch.json`, pinches at 1200 ms, drags up by a fifth of the image height from 1600 to 2000 ms, holds, opens at 2300 ms; the other, at the right of the image, holds a fist from 800 to 1800 ms. | Synthetic, as above. |
| `fists-from-two-hands.json` | 30 fps, 16:9, two hands: one makes a fist from 600 to 900 ms, the other, at the right of the image, from 1250 to 1600 ms; open palms otherwise, to 2200 ms. | Synthetic, as above. |
| `pick-pinch-drag-other-hand-v-sign.json` | As `pick-pinch-and-drag.json`, let go into an open palm at 2400 ms, while a second hand at the right of the image comes into view at 2200 ms relaxed and makes a V-sign from 2400 to 3000 ms. | Synthetic, as above. |
