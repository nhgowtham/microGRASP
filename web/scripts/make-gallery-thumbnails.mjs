/**
 * Draw a thumbnail of each curated Gallery Microstructure for its card on the Import page.
 *
 * From web/, after `uv run python gallery/generate.py` (or any change to how the viewer draws):
 *
 *     npx playwright install chromium   # once
 *     node scripts/fetch-hand-model.mjs   # once; the app's modules import the hand model
 *     node scripts/make-gallery-thumbnails.mjs
 *
 * It serves the app with Vite, opens each Bundle of public/gallery/gallery.json in headless
 * Chromium (software WebGL) as `?bundle=` would, steps the camera back one wheel turn and saves
 * the app's own Snapshot (the S key: the viewer's colours, a transparent background), cropped to
 * the Microstructure with a MARGIN round it and shrunk to WIDTH_PX x HEIGHT_PX, as
 * <bundle name>.webp beside the Bundle. gallery.json then gets each entry's "thumbnail", as
 * `micrograsp gallery` lists a picture named like a Bundle, so the two agree. Reruns give the
 * same bytes.
 */
import { Buffer } from "node:buffer";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer } from "vite";

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const GALLERY = resolve(WEB, "public", "gallery");
/** The thumbnail's size in pixels: the 4:3 of a carousel card, a little over its width on a PC. */
const WIDTH_PX = 400;
const HEIGHT_PX = 300;
/** How far the mouse wheel is turned to step back from the default camera before the Snapshot. */
const ZOOM_OUT_WHEEL_PX = 150;
/** The empty border round the Microstructure, as a fraction of the thumbnail's height. */
const MARGIN = 0.06;
/** WebP quality, 0 to 1: a few tens of KB a picture. */
const QUALITY = 0.85;

const galleryFile = resolve(GALLERY, "gallery.json");
const gallery = JSON.parse(await readFile(galleryFile, "utf8"));
const server = await createServer({ root: WEB, logLevel: "error", server: { port: 0 } });
await server.listen();
const appUrl = server.resolvedUrls.local[0];
const browser = await chromium.launch({
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
try {
  for (const entry of gallery.bundles) {
    const name = entry.path.replace(/\.(bundle|zip)$/, "");
    const thumbnail = `${name}.webp`;
    // The Snapshot is drawn at three times the page's size, then cropped and shrunk, so it is smooth.
    const page = await browser.newPage({
      viewport: { width: WIDTH_PX, height: WIDTH_PX },
      acceptDownloads: true,
    });
    page.on("pageerror", (error) => globalThis.console.error(`${entry.path}: ${error.message}`));
    await page.goto(`${appUrl}?bundle=gallery/${entry.path}`);
    await page.waitForFunction(
      (sourceFile) => globalThis.document.querySelector("[role=status]")?.textContent === sourceFile,
      entry.source_file,
      { timeout: 60_000 },
    );
    // The default camera runs the Microstructure up to the bottom edge: a wheel step back, so the
    // Snapshot holds all of it (the crop below sizes it again), and time for that frame to draw.
    // A wheel event alone, with no pointer moving over the view, so no Grain is Highlighted.
    await page.waitForTimeout(1000);
    await page.locator("canvas").dispatchEvent("wheel", { deltaY: ZOOM_OUT_WHEEL_PX });
    await page.waitForTimeout(1500);
    const [download] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("s")]);
    const png = await readFile(await download.path());
    const webp = await page.evaluate(
      async ({ pngBase64, width, height, margin, quality }) => {
        const picture = await globalThis.createImageBitmap(await (await globalThis.fetch(`data:image/png;base64,${pngBase64}`)).blob());
        // The box round the drawn (opaque) pixels: the Microstructure.
        const whole = new globalThis.OffscreenCanvas(picture.width, picture.height).getContext("2d");
        whole.drawImage(picture, 0, 0);
        const { data } = whole.getImageData(0, 0, picture.width, picture.height);
        let [left, top, right, bottom] = [picture.width, picture.height, 0, 0];
        for (let y = 0; y < picture.height; y++) {
          for (let x = 0; x < picture.width; x++) {
            if (data[(y * picture.width + x) * 4 + 3] > 8) {
              [left, top] = [Math.min(left, x), Math.min(top, y)];
              [right, bottom] = [Math.max(right, x + 1), Math.max(bottom, y + 1)];
            }
          }
        }
        // Touching an edge, the Microstructure would be cut off: its thumbnail would be too.
        if (left === 0 || top === 0 || right === picture.width || bottom === picture.height) {
          throw new Error("the Microstructure runs off the Snapshot's edge");
        }
        const fit = Math.min((width - 2 * margin * height) / (right - left), (height * (1 - 2 * margin)) / (bottom - top));
        const [drawnWidth, drawnHeight] = [(right - left) * fit, (bottom - top) * fit];
        const canvas = globalThis.document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        context.imageSmoothingQuality = "high";
        context.drawImage(
          picture,
          left,
          top,
          right - left,
          bottom - top,
          (width - drawnWidth) / 2,
          (height - drawnHeight) / 2,
          drawnWidth,
          drawnHeight,
        );
        return canvas.toDataURL("image/webp", quality).split(",")[1];
      },
      { pngBase64: png.toString("base64"), width: WIDTH_PX, height: HEIGHT_PX, margin: MARGIN, quality: QUALITY },
    );
    const bytes = Buffer.from(webp, "base64");
    await writeFile(resolve(GALLERY, thumbnail), bytes);
    entry.thumbnail = thumbnail;
    globalThis.console.log(`Wrote ${thumbnail} (${Math.round(bytes.length / 1024)} KB)`);
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
// As `micrograsp gallery` writes it.
await writeFile(galleryFile, JSON.stringify(gallery, null, 1));
