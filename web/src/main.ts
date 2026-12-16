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
    };
  },
  search: window.location.search,
  // The curated Gallery, from web/public/gallery/ (gallery/generate.py writes it).
  galleryUrl: "gallery/gallery.json",
  // Loaded on demand, so the page and the mouse work before MediaPipe has downloaded.
  startTracker: async (onFrame) => (await import("./tracker")).startTracker(onFrame),
  saveFile: (name, text) => download(name, new Blob([text], { type: "application/json" })),
  savePicture: download,
  // Remembers that the tutorial has been seen, so it starts by itself on a first visit only.
  storage: window.localStorage,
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
