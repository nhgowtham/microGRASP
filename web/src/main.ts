import { WebGLRenderer } from "three";
import { mountApp } from "./app";
import "./style.css";

const root = document.getElementById("app");
if (root === null) {
  throw new Error("index.html is missing the #app element");
}
mountApp(root, {
  createRenderer: (canvas) => {
    // alpha: a transparent background, so snapshots can be pasted onto slides.
    const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    // The Slice plane cuts only the Grains' material, not the Cap drawn on it.
    renderer.localClippingEnabled = true;
    return {
      setSize: (widthPx, heightPx) => renderer.setSize(widthPx, heightPx, false),
      getPixelRatio: () => renderer.getPixelRatio(),
      setPixelRatio: (ratio) => renderer.setPixelRatio(ratio),
      setClearAlpha: (alpha) => renderer.setClearAlpha(alpha),
      render: (scene, camera) => renderer.render(scene, camera),
      // toBlob copies the canvas in the task that drew it, before the frame is cleared.
      toPng: () =>
        new Promise((resolve, reject) => {
          canvas.toBlob((png) => {
            if (png === null) {
              reject(new Error("the canvas is empty"));
            } else {
              resolve(png);
            }
          }, "image/png");
        }),
      toPngNow: () => pngOfDataUrl(canvas.toDataURL("image/png")),
    };
  },
  search: window.location.search,
  // The curated Gallery, from web/public/gallery/ (gallery/generate.py writes it).
  galleryUrl: "gallery/gallery.json",
  // Loaded on demand, so the page and the mouse work before MediaPipe has downloaded.
  // On a phone or tablet only once its Use hand tracking toggle is on, so not in the first load.
  startTracker: async (onFrame, signal) => (await import("./tracker")).startTracker(onFrame, signal),
  saveFile: (name, text) => download(name, new Blob([text], { type: "application/json" })),
  savePicture: download,
  // Absent from browsers without the Web Share API, such as Firefox on a PC.
  share: "share" in navigator ? (data) => navigator.share(data) : undefined,
  canShare: "canShare" in navigator ? (data) => navigator.canShare(data) : undefined,
  matchMedia: (query) => window.matchMedia(query),
});

/** Save contents as a file called name: the only way a web page can write to the user's computer. */
function download(name: string, contents: Blob): void {
  const url = URL.createObjectURL(contents);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

/** The PNG a data: URL holds. */
function pngOfDataUrl(url: string): Blob {
  const bytes = atob(url.slice(url.indexOf(",") + 1));
  return new Blob([Uint8Array.from(bytes, (char) => char.charCodeAt(0))], { type: "image/png" });
}
