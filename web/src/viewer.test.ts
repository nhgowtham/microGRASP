// @vitest-environment node
/// <reference types="node" />
// Render smoke test: a Bundle renders without errors. WebGL is the GPU boundary, so the
// renderer is a fake that records what it was asked to draw.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { BatchedMesh, Color, SRGBColorSpace, type Camera, type Object3D } from "three";
import { describe, expect, it } from "vitest";
import { loadBundleFromFiles } from "./bundle";
import { createSession } from "./session";
import { createViewer, type FrameRenderer } from "./viewer";

const FIXTURE_DIR = fileURLToPath(
  new URL("../../tests/fixtures/bundles/synthetic_cubic_24x20x16.bundle/", import.meta.url),
);

async function fixtureBundle() {
  const files = ["grains.json", "scene.glb"].map(
    (name) => new File([readFileSync(FIXTURE_DIR + name)], name),
  );
  return loadBundleFromFiles(files);
}

function recordingRenderer() {
  const frames: { scene: Object3D; camera: Camera }[] = [];
  const renderer: FrameRenderer = {
    setSize: () => undefined,
    render: (scene, camera) => frames.push({ scene, camera }),
  };
  return { renderer, frames };
}

describe("the viewer", () => {
  it("draws every Grain of a Bundle as one batched mesh, seen from the Session's camera", async () => {
    const bundle = await fixtureBundle();
    const { renderer, frames } = recordingRenderer();
    const viewer = createViewer(renderer);
    const session = createSession();

    viewer.show(bundle);
    viewer.render(session.view, 800, 600);

    expect(frames).toHaveLength(1);
    const [frame] = frames;
    const batches: BatchedMesh[] = [];
    frame?.scene.traverse((object) => {
      if (object instanceof BatchedMesh) {
        batches.push(object);
      }
    });
    expect(batches).toHaveLength(1);
    expect(batches[0]?.instanceCount).toBe(bundle.grains.length);
    // The camera sits 3 bounding radii from the centre of the Microstructure's box, which runs
    // from 5 to 29, -3 to 22 and 2 to 26 µm (24 × 20 × 16 voxels of 1 × 1.25 × 1.5 µm).
    const radiusUm = Math.hypot(24, 25, 24) / 2;
    const centreUm = [17, 9.5, 14];
    const position = frame?.camera.position.toArray() ?? [];
    expect(Math.hypot(...position.map((value, axis) => value - (centreUm[axis] ?? 0)))).toBeCloseTo(
      3 * radiusUm,
      6,
    );
  });

  it("colours the Grains as the view state's colour mode says", async () => {
    const bundle = await fixtureBundle();
    const { renderer, frames } = recordingRenderer();
    const viewer = createViewer(renderer);
    const session = createSession();
    viewer.show(bundle);

    const firstGrainColour = (): number[] => {
      let batch: BatchedMesh | undefined;
      frames.at(-1)?.scene.traverse((object) => {
        if (object instanceof BatchedMesh) {
          batch = object;
        }
      });
      const colour = batch?.getColorAt(0, new Color()) ?? new Color();
      const rgb = { r: 0, g: 0, b: 0 };
      colour.getRGB(rgb, SRGBColorSpace);
      return [rgb.r, rgb.g, rgb.b];
    };
    viewer.render(session.view, 800, 600);
    const ipfZ = firstGrainColour();
    session.handleKey({ key: "c" });
    viewer.render(session.view, 800, 600);
    const phase = firstGrainColour();

    // Grain 1 of the fixture, as grains.json gives it.
    const expectClose = (actual: number[], expected: number[]) =>
      actual.forEach((value, i) => expect(value).toBeCloseTo(expected[i] ?? NaN, 4));
    expectClose(ipfZ, [0.25296293686546223, 1.0, 0.33763946268321166]);
    expectClose(phase, [0.9019607843137255, 0.6235294117647059, 0.0]);
  });

  it("renders nothing but an empty scene before a Bundle is shown", () => {
    const { renderer, frames } = recordingRenderer();

    createViewer(renderer).render(createSession().view, 800, 600);

    expect(frames).toHaveLength(1);
  });
});
