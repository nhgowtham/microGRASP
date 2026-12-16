import { WebGLRenderer } from "three";
import { mountApp } from "./app";
// PROTOTYPE (#19): HUD layout variants, only when the page has ?variant=.
import { createHudPrototype } from "./prototype-hud-layout";
import "./style.css";

const root = document.getElementById("app");
if (root === null) {
  throw new Error("index.html is missing the #app element");
}
const realTracker = async (onFrame: Parameters<typeof import("./tracker").startTracker>[0]) =>
  (await import("./tracker")).startTracker(onFrame);
const hudPrototype = new URLSearchParams(window.location.search).has("variant")
  ? createHudPrototype(window.location.search)
  : null;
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
  // Loaded on demand, so the page and the mouse work before MediaPipe has downloaded.
  startTracker: hudPrototype?.tracker(realTracker) ?? realTracker,
});
hudPrototype?.mount(root);
