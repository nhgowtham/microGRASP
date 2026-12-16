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
});
