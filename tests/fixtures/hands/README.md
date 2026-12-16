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
