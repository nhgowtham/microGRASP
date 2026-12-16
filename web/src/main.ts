import { WebGLRenderer } from "three";
import { mountApp } from "./app";
import "./style.css";

const root = document.getElementById("app");
if (root === null) {
  throw new Error("index.html is missing the #app element");
}
mountApp(root, {
  createRenderer: (canvas) => {
    // alpha: a transparent background, so snapshots can later be pasted onto slides.
    const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    return {
      setSize: (widthPx, heightPx) => renderer.setSize(widthPx, heightPx, false),
      render: (scene, camera) => renderer.render(scene, camera),
    };
  },
  search: window.location.search,
  // The curated Gallery, from web/public/gallery/ (gallery/generate.py writes it).
  galleryUrl: "gallery/gallery.json",
  // Loaded on demand, so the page and the mouse work before MediaPipe has downloaded.
  startTracker: async (onFrame) => (await import("./tracker")).startTracker(onFrame),
  saveFile: (name, text) => {
    // A download is the only way a web page can write a file to the user's computer.
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    URL.revokeObjectURL(url);
  },
});
