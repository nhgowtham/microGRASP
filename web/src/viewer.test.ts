// @vitest-environment node
/// <reference types="node" />
// Render smoke test: a Bundle renders without errors. WebGL is the GPU boundary, so the
// renderer is a fake that records what it was asked to draw.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  BatchedMesh,
  BufferGeometry,
  Color,
  DataTexture,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Plane,
  Raycaster,
  SRGBColorSpace,
  Scene,
  Vector2,
  Vector3,
  Vector4,
  type Camera,
  type Object3D,
} from "three";
import { describe, expect, it } from "vitest";
import { loadBundleFromFiles } from "./bundle";
import { capImage } from "./cap";
import { createSession } from "./session";
import { createViewer, type FrameRenderer } from "./viewer";

const FIXTURE_DIR = fileURLToPath(
  new URL("../../tests/fixtures/bundles/synthetic_cubic_24x20x16.bundle/", import.meta.url),
);

async function fixtureBundle() {
  const files = ["grains.json", "ids.bin", "scene.glb"].map(
    (name) => new File([readFileSync(FIXTURE_DIR + name)], name),
  );
  return loadBundleFromFiles(files);
}

/** What a PNG read back from the fake renderer shows: its size and its background's opacity. */
interface FakePng {
  widthPx: number;
  heightPx: number;
  backgroundAlpha: number;
}

/**
 * A renderer that records what it was asked to draw. Like a canvas, its drawing buffer is the
 * CSS size times the pixel ratio, and a PNG read back holds the last frame drawn into it: here
 * as a description of that frame rather than its pixels.
 */
function recordingRenderer(pixelRatio = 1) {
  const frames: { scene: Object3D; camera: Camera }[] = [];
  let sizePx = { widthPx: 0, heightPx: 0 };
  let ratio = pixelRatio;
  let clearAlpha = 1;
  let lastFrame: FakePng | null = null;
  const renderer: FrameRenderer = {
    setSize: (widthPx, heightPx) => {
      sizePx = { widthPx, heightPx };
    },
    getPixelRatio: () => ratio,
    setPixelRatio: (value) => {
      ratio = value;
    },
    setClearAlpha: (alpha) => {
      clearAlpha = alpha;
    },
    render: (scene, camera) => {
      frames.push({ scene, camera });
      // A scene background is drawn over the clear colour, so it is opaque.
      lastFrame = {
        widthPx: Math.floor(sizePx.widthPx * ratio),
        heightPx: Math.floor(sizePx.heightPx * ratio),
        backgroundAlpha: scene instanceof Scene && scene.background !== null ? 1 : clearAlpha,
      };
    },
    toPng: () => Promise.resolve(new Blob([JSON.stringify(lastFrame)], { type: "image/png" })),
    toPngNow: () => new Blob([JSON.stringify(lastFrame)], { type: "image/png" }),
  };
  return { renderer, frames, pixelRatio: () => ratio };
}

async function readFakePng(png: Blob): Promise<FakePng> {
  return JSON.parse(await png.text()) as FakePng;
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

  it("saves a snapshot as a PNG at the requested multiple of the screen's resolution", async () => {
    const bundle = await fixtureBundle();
    // A screen with 1.5 device pixels per CSS pixel, as the page sets it.
    const { renderer, pixelRatio } = recordingRenderer(1.5);
    const viewer = createViewer(renderer);
    const session = createSession();
    viewer.show(bundle);
    viewer.render(session.view, 800, 600);

    const png = await readFakePng(await viewer.snapshot(session.view, 800, 600, 3));

    // The screen shows 1200 × 900 device pixels; three times that is 3600 × 2700.
    expect(png.widthPx).toBe(3600);
    expect(png.heightPx).toBe(2700);
    expect(png.backgroundAlpha).toBe(0);
    // The screen goes back to its own resolution.
    expect(pixelRatio()).toBe(1.5);
  });

  it("draws a snapshot no bigger than a browser canvas allows, keeping the shape of the view", async () => {
    const bundle = await fixtureBundle();
    // An iPhone: 390 × 844 CSS pixels at 3 device pixels each, a 1170 × 2532 drawing buffer.
    const { renderer, pixelRatio } = recordingRenderer(3);
    const viewer = createViewer(renderer);
    const session = createSession();
    viewer.show(bundle);
    viewer.render(session.view, 390, 844);

    const png = await readFakePng(await viewer.snapshot(session.view, 390, 844, 3));

    // Three times 1170 × 2532 is 3510 × 7596, about 26.7 million pixels; iOS Safari draws at most
    // 16,777,216 (4096 × 4096), so the snapshot shrinks to fit, in the same shape.
    expect(png.widthPx * png.heightPx).toBeLessThanOrEqual(16_777_216);
    expect(png.widthPx * png.heightPx).toBeGreaterThan(16_000_000);
    expect(png.widthPx / png.heightPx).toBeCloseTo(390 / 844, 3);
    expect(pixelRatio()).toBe(3);
  });

  it("cuts the Grains at the Slice plane and draws the Cap on it", async () => {
    const bundle = await fixtureBundle();
    const { renderer, frames } = recordingRenderer();
    const viewer = createViewer(renderer);
    const session = createSession();
    viewer.show(bundle);
    const plane = { normal: [0, 0, 1] as [number, number, number], offsetRel: 0.1 };
    session.run({ type: "setSlicePlane", plane });

    viewer.render(session.view, 800, 600);

    const objects: Object3D[] = [];
    frames.at(-1)?.scene.traverse((object) => objects.push(object));
    const batch = objects.find((object): object is BatchedMesh => object instanceof BatchedMesh);
    const cap = objects.find(
      (object): object is Mesh<BufferGeometry, MeshBasicMaterial> =>
        object instanceof Mesh && object.material instanceof MeshBasicMaterial && object.material.map instanceof DataTexture,
    );
    // The plane z = 14 + 0.1 × radius µm; the Grains above it are cut away.
    const radiusUm = Math.hypot(24, 25, 24) / 2;
    const heightUm = 14 + 0.1 * radiusUm;
    const clipping = (batch?.material as MeshBasicMaterial | undefined)?.clippingPlanes ?? [];
    expect(clipping).toHaveLength(1);
    expect(clipping[0]?.distanceToPoint(new Vector3(17, 9.5, heightUm - 0.01))).toBeGreaterThan(0);
    expect(clipping[0]?.distanceToPoint(new Vector3(17, 9.5, heightUm + 0.01))).toBeLessThan(0);
    // The Cap lies on the plane and shows the grain-ID volume there.
    expect(cap?.visible).toBe(true);
    const corners = cap?.geometry.getAttribute("position");
    for (let k = 0; k < (corners?.count ?? 0); k++) {
      expect(corners?.getZ(k)).toBeCloseTo(heightUm, 4);
    }
    expect((cap?.material.map?.image as { data: Uint8Array } | undefined)?.data).toEqual(capImage(bundle, plane, "ipfZ").rgba);
  });

  it("hides the Cap while the Grains are Exploded, and picks no Grain on it then", async () => {
    const bundle = await fixtureBundle();
    const { renderer, frames } = recordingRenderer();
    const viewer = createViewer(renderer);
    const session = createSession();
    viewer.show(bundle);
    session.run({ type: "setSlicePlane", plane: { normal: [0, 0, 1], offsetRel: 0.1 } });
    const capShown = (): boolean | undefined => {
      viewer.render(session.view, 800, 600);
      const caps: Object3D[] = [];
      frames.at(-1)?.scene.traverse((object) => {
        if (object instanceof Mesh && object.material instanceof MeshBasicMaterial && object.material.map instanceof DataTexture) {
          caps.push(object);
        }
      });
      return caps[0]?.visible;
    };
    const frame = (seconds: number): void => {
      for (let t = 0; t < seconds; t += 1 / 60) {
        session.tick(1 / 60);
      }
    };
    expect(capShown()).toBe(true);

    session.run({ type: "explode", amount: 1 });
    frame(1 / 60);
    expect(capShown()).toBe(false);
    // The Cap's Grains are not where it would be drawn: the ray goes on to the Grains behind.
    const heightUm = 14 + 0.1 * (Math.hypot(24, 25, 24) / 2);
    session.run({ type: "nextMode" });
    session.handleMouse({ kind: "pointerMove", xPx: 400, yPx: 300, at: { xRel: 0.5, yRel: 0.5 } });
    viewer.render(session.view, 800, 600);
    expect(frames.at(-1)?.scene.getObjectByName("cursor")?.position.z).not.toBeCloseTo(heightUm, 3);

    session.run({ type: "explode", amount: 0 });
    frame(1.5);
    expect(capShown()).toBe(true);
  });

  it("keeps the Cap while Grains are pulled out, with their voxels empty, and picks through them", async () => {
    const bundle = await fixtureBundle();
    const { renderer, frames } = recordingRenderer();
    const viewer = createViewer(renderer);
    const session = createSession();
    viewer.show(bundle);
    const plane = { normal: [0, 0, 1] as [number, number, number], offsetRel: 0.1 };
    session.run({ type: "setSlicePlane", plane });
    session.run({ type: "nextMode" });
    session.run({ type: "nextMode" });
    viewer.render(session.view, 800, 600);
    const onCap = { xRel: 0.5, yRel: 0.5 };
    const pulledOut = viewer.grainAt(onCap);
    expect(pulledOut).not.toBeNull();
    const capData = (): Uint8Array | undefined => {
      let data: Uint8Array | undefined;
      frames.at(-1)?.scene.traverse((object) => {
        if (object instanceof Mesh && object.material instanceof MeshBasicMaterial && object.material.map instanceof DataTexture && object.visible) {
          data = (object.material.map.image as { data: Uint8Array }).data;
        }
      });
      return data;
    };

    // In Slice, the Grain on the Cap at the centre of the view is pulled out.
    session.run({ type: "addGrain", grainId: pulledOut ?? NaN });
    session.run({ type: "pullOut", offsetUm: [0, 0, 40] });
    session.tick(5);
    viewer.render(session.view, 800, 600);

    expect(capData()).toEqual(capImage(bundle, plane, "ipfZ", new Set([pulledOut ?? NaN])).rgba);
    expect(viewer.grainAt(onCap)).not.toBe(pulledOut);

    session.run({ type: "putBack" });
    session.tick(5);
    viewer.render(session.view, 800, 600);
    expect(capData()).toEqual(capImage(bundle, plane, "ipfZ").rgba);
  });

  it("draws whole Grains and no Cap with no Slice plane", async () => {
    const bundle = await fixtureBundle();
    const { renderer, frames } = recordingRenderer();
    const viewer = createViewer(renderer);
    const session = createSession();
    viewer.show(bundle);
    session.run({ type: "setSlicePlane", plane: { normal: [0, 0, 1], offsetRel: 0.1 } });
    viewer.render(session.view, 800, 600);
    session.showNewMicrostructure();

    viewer.render(session.view, 800, 600);

    const objects: Object3D[] = [];
    frames.at(-1)?.scene.traverse((object) => objects.push(object));
    const batch = objects.find((object): object is BatchedMesh => object instanceof BatchedMesh);
    expect((batch?.material as MeshBasicMaterial | undefined)?.clippingPlanes ?? []).toEqual([]);
    const caps = objects.filter(
      (object) => object instanceof Mesh && object.material instanceof MeshBasicMaterial && object.visible,
    );
    expect(caps).toEqual([]);
  });
});

/** The batched mesh of Grains in the last frame drawn. */
function grainBatch(frames: { scene: Object3D }[]): BatchedMesh | undefined {
  let batch: BatchedMesh | undefined;
  frames.at(-1)?.scene.traverse((object) => {
    if (object instanceof BatchedMesh) {
      batch = object;
    }
  });
  return batch;
}

describe("picking in the viewer", () => {
  it("finds the Grain drawn at a point on the view, and none over the background", async () => {
    const bundle = await fixtureBundle();
    const { renderer } = recordingRenderer();
    const viewer = createViewer(renderer);
    viewer.show(bundle);
    viewer.render(createSession().view, 800, 600);

    const atCentre = viewer.grainAt({ xRel: 0.5, yRel: 0.5 });

    expect(bundle.grains.map(({ id }) => id)).toContain(atCentre);
    expect(viewer.grainAt({ xRel: 0.02, yRel: 0.02 })).toBeNull();
  });

  it("does not pick the Grains cut away by the Slice plane: it picks the Cap's Grain on the plane", async () => {
    const bundle = await fixtureBundle();
    const { renderer, frames } = recordingRenderer();
    const viewer = createViewer(renderer);
    const session = createSession();
    viewer.show(bundle);
    viewer.render(session.view, 800, 600);
    // Above the centre of the view, through the top of the box, which the plane below cuts
    // away, and above that, through the cut-away top alone.
    const onCap = { xRel: 0.5, yRel: 0.3 };
    const cutAwayOnly = { xRel: 0.5, yRel: 0.2 };
    const [wholeOnCap, wholeCutAwayOnly] = [viewer.grainAt(onCap), viewer.grainAt(cutAwayOnly)];
    session.run({ type: "setSlicePlane", plane: { normal: [0, 0, 1], offsetRel: 0.1 } });
    session.run({ type: "nextMode" });
    session.handleMouse({ kind: "pointerMove", xPx: 400, yPx: 180, at: onCap });
    viewer.render(session.view, 800, 600);

    const picked = viewer.grainAt(onCap);

    // Where the ray through onCap meets the plane z = 14 + 0.1 × radius µm, and the voxel of the
    // 24 × 20 × 16 grain-ID volume (origin (5, -3, 2) µm, 1 × 1.25 × 1.5 µm) there.
    const heightUm = 14 + 0.1 * (Math.hypot(24, 25, 24) / 2);
    const camera = frames.at(-1)?.camera;
    if (camera === undefined) {
      throw new Error("nothing drawn");
    }
    const raycaster = new Raycaster();
    raycaster.setFromCamera(new Vector2(2 * onCap.xRel - 1, 1 - 2 * onCap.yRel), camera);
    const onPlane = raycaster.ray.intersectPlane(new Plane(new Vector3(0, 0, 1), -heightUm), new Vector3());
    const [i, j, k] = [((onPlane?.x ?? NaN) - 5) / 1, ((onPlane?.y ?? NaN) + 3) / 1.25, ((onPlane?.z ?? NaN) - 2) / 1.5].map(Math.floor);
    const expected = bundle.idVolume[((k ?? 0) * 20 + (j ?? 0)) * 24 + (i ?? 0)];
    expect(picked).not.toBe(wholeOnCap);
    expect(picked).toBe(expected);
    expect(frames.at(-1)?.scene.getObjectByName("cursor")?.position.z).toBeCloseTo(heightUm, 3);
    expect(wholeCutAwayOnly).not.toBeNull();
    expect(viewer.grainAt(cutAwayOnly)).toBeNull();
  });

  it("finds no Grain before a Bundle is shown", () => {
    const { renderer } = recordingRenderer();
    const viewer = createViewer(renderer);
    viewer.render(createSession().view, 800, 600);

    expect(viewer.grainAt({ xRel: 0.5, yRel: 0.5 })).toBeNull();
  });

  it("draws the Highlighted and the Selected Grain lighter than their colour", async () => {
    const bundle = await fixtureBundle();
    const { renderer, frames } = recordingRenderer();
    const viewer = createViewer(renderer);
    const session = createSession();
    viewer.show(bundle);
    const lightness = (instance: number): number => {
      const colour = grainBatch(frames)?.getColorAt(instance, new Color()) ?? new Color();
      return colour.r + colour.g + colour.b;
    };
    viewer.render(session.view, 800, 600);
    const [first, second] = [lightness(0), lightness(1)];
    const [firstId, secondId] = bundle.grains.map(({ id }) => id);

    session.run({ type: "highlightGrain", grainId: firstId ?? null });
    session.run({ type: "selectGrain", grainId: secondId ?? null });
    viewer.render(session.view, 800, 600);

    expect(lightness(0)).toBeGreaterThan(first);
    expect(lightness(1)).toBeGreaterThan(second);

    session.run({ type: "highlightGrain", grainId: null });
    session.run({ type: "selectGrain", grainId: null });
    viewer.render(session.view, 800, 600);

    expect(lightness(0)).toBeCloseTo(first, 6);
    expect(lightness(1)).toBeCloseTo(second, 6);
  });

  it("shows a 3D cursor on the Grain under the cursor, only while there is one", async () => {
    const bundle = await fixtureBundle();
    const { renderer, frames } = recordingRenderer();
    const viewer = createViewer(renderer);
    const session = createSession();
    viewer.show(bundle);
    const cursors = (): Mesh[] => {
      const found: Mesh[] = [];
      frames.at(-1)?.scene.traverse((object) => {
        if (object.name === "cursor" && object instanceof Mesh && object.visible) {
          found.push(object);
        }
      });
      return found;
    };

    viewer.render(session.view, 800, 600);
    expect(cursors()).toEqual([]);

    session.view.cursor = { xRel: 0.5, yRel: 0.5 };
    viewer.render(session.view, 800, 600);
    const [cursor] = cursors();

    // On the surface of the Microstructure, so within its bounding sphere and nearer the camera
    // than its centre (see the first test for the fixture's box).
    const centreUm = [17, 9.5, 14];
    const position = cursor?.position.toArray() ?? [];
    const fromCentre = Math.hypot(...position.map((value, axis) => value - (centreUm[axis] ?? 0)));
    expect(fromCentre).toBeGreaterThan(0);
    expect(fromCentre).toBeLessThan(Math.hypot(24, 25, 24) / 2);
  });
});


describe("Explode and Pull-out in the viewer", () => {
  // The centre of the fixture's box (see the first test).
  const centreUm = [17, 9.5, 14];

  /** Where an instance of the batch is moved to from its place, in µm. */
  function translationOf(frames: { scene: Object3D }[], instance: number): number[] {
    const matrix = grainBatch(frames)?.getMatrixAt(instance, new Matrix4()) ?? new Matrix4();
    return new Vector3().setFromMatrixPosition(matrix).toArray();
  }

  function length(v: number[]): number {
    return Math.hypot(...v);
  }

  function alphaOf(frames: { scene: Object3D }[], instance: number): number {
    return grainBatch(frames)?.getColorAt(instance, new Vector4()).w ?? Number.NaN;
  }

  it("moves each Grain outward from the Microstructure's centre by the eased Explode amount", async () => {
    const bundle = await fixtureBundle();
    const { renderer, frames } = recordingRenderer();
    const viewer = createViewer(renderer);
    const session = createSession();
    viewer.show(bundle);
    viewer.render(session.view, 800, 600);
    expect(length(translationOf(frames, 0))).toBe(0);

    session.run({ type: "explode", amount: 0.5 });
    session.tick(5);
    viewer.render(session.view, 800, 600);

    const centroid = bundle.grains[0]?.centroidUm ?? [];
    translationOf(frames, 0).forEach((value, axis) =>
      expect(value).toBeCloseTo(0.5 * ((centroid[axis] ?? NaN) - (centreUm[axis] ?? NaN)), 4),
    );
  });

  it("moves the Selected Grain by the Pull-out and fades the rest to 30% opacity", async () => {
    const bundle = await fixtureBundle();
    const { renderer, frames } = recordingRenderer();
    const viewer = createViewer(renderer);
    const session = createSession();
    viewer.show(bundle);
    viewer.render(session.view, 800, 600);
    expect(alphaOf(frames, 0)).toBe(1);

    session.run({ type: "selectGrain", grainId: bundle.grains[1]?.id ?? null });
    session.run({ type: "pullOut", offsetUm: [0, 0, 10] });
    session.tick(5);
    viewer.render(session.view, 800, 600);

    translationOf(frames, 1).forEach((value, axis) => expect(value).toBeCloseTo([0, 0, 10][axis] ?? NaN, 4));
    expect(length(translationOf(frames, 0))).toBe(0);
    expect(alphaOf(frames, 1)).toBe(1);
    expect(alphaOf(frames, 0)).toBeCloseTo(0.3, 6);

    session.run({ type: "pullOut", offsetUm: [0, 0, 0] });
    session.tick(5);
    viewer.render(session.view, 800, 600);

    expect(alphaOf(frames, 0)).toBeCloseTo(1, 4);
  });

  it("moves every Selected Grain by its own Pull-out, keeps them all opaque, and eases a group put back", async () => {
    const bundle = await fixtureBundle();
    const { renderer, frames } = recordingRenderer();
    const viewer = createViewer(renderer);
    const session = createSession();
    viewer.show(bundle);
    session.run({ type: "addGrain", grainId: bundle.grains[0]?.id ?? NaN });
    session.run({ type: "pullOut", offsetUm: [10, 0, 0] });
    session.run({ type: "addGrain", grainId: bundle.grains[1]?.id ?? NaN });
    session.run({ type: "pullOut", offsetUm: [0, 0, 10] });
    session.tick(5);
    viewer.render(session.view, 800, 600);

    translationOf(frames, 0).forEach((value, axis) => expect(value).toBeCloseTo([10, 0, 0][axis] ?? NaN, 4));
    translationOf(frames, 1).forEach((value, axis) => expect(value).toBeCloseTo([0, 0, 10][axis] ?? NaN, 4));
    expect(alphaOf(frames, 0)).toBe(1);
    expect(alphaOf(frames, 1)).toBe(1);
    expect(alphaOf(frames, 2)).toBeCloseTo(0.3, 6);

    // A plain pick of another Grain sends the group back, eased.
    session.run({ type: "selectGrain", grainId: bundle.grains[2]?.id ?? null });
    session.tick(1 / 60);
    viewer.render(session.view, 800, 600);
    expect(translationOf(frames, 0)[0]).toBeGreaterThan(5);
    expect(translationOf(frames, 0)[0]).toBeLessThan(10);
    session.tick(5);
    viewer.render(session.view, 800, 600);
    expect(length(translationOf(frames, 0))).toBe(0);
    expect(length(translationOf(frames, 1))).toBe(0);
  });

  it("says where on the view a Grain is drawn, moved by its Pull-out, and none for a Grain it lacks", async () => {
    const bundle = await fixtureBundle();
    const { renderer } = recordingRenderer();
    const viewer = createViewer(renderer);
    const session = createSession();
    viewer.show(bundle);
    viewer.render(session.view, 800, 600);
    const atCentre = viewer.grainAt({ xRel: 0.5, yRel: 0.5 }) ?? NaN;
    const before = viewer.grainScreenPoint(atCentre);

    // Along the isometric camera's right, (-1, 1, 0) / √2, by half the radius.
    const offsetUm = 0.5 * viewer.radiusUm();
    session.run({ type: "addGrain", grainId: atCentre });
    session.run({ type: "pullOut", offsetUm: [-offsetUm / Math.SQRT2, offsetUm / Math.SQRT2, 0] });
    session.tick(5);
    viewer.render(session.view, 800, 600);
    const after = viewer.grainScreenPoint(atCentre);

    expect((after?.xRel ?? NaN) - (before?.xRel ?? NaN)).toBeGreaterThan(0.1);
    expect(after?.yRel).toBeCloseTo(before?.yRel ?? NaN, 2);
    expect(viewer.grainScreenPoint(99999)).toBeNull();
  });

  it("picks a pulled-out Grain where it is drawn, not where it was", async () => {
    const bundle = await fixtureBundle();
    const { renderer } = recordingRenderer();
    const viewer = createViewer(renderer);
    const session = createSession();
    viewer.show(bundle);
    viewer.render(session.view, 800, 600);
    const atCentre = viewer.grainAt({ xRel: 0.5, yRel: 0.5 });

    // Pull it out by 0.8 radii along the isometric camera's right, (-1, 1, 0) / √2: at the
    // Microstructure's centre the view is about 1.26 radii wide each side of the middle, so it
    // moves about a third of the view's width to the right.
    const offsetRel = 0.8 * viewer.radiusUm();
    session.run({ type: "selectGrain", grainId: atCentre });
    session.run({ type: "pullOut", offsetUm: [-offsetRel / Math.SQRT2, offsetRel / Math.SQRT2, 0] });
    session.tick(5);
    viewer.render(session.view, 800, 600);

    expect(viewer.grainAt({ xRel: 0.5, yRel: 0.5 })).not.toBe(atCentre);
    expect(viewer.grainAt({ xRel: 0.82, yRel: 0.5 })).toBe(atCentre);
  });

  it("tells the Session the Microstructure's radius, to scale a drag", async () => {
    const viewer = createViewer(recordingRenderer().renderer);

    viewer.show(await fixtureBundle());

    expect(viewer.radiusUm()).toBeCloseTo(Math.hypot(24, 25, 24) / 2, 6);
  });
});

describe("neighbour outlines in the viewer", () => {
  /** The grain IDs outlined in the last frame drawn, in order. */
  function outlined(frames: { scene: Object3D }[]): number[] {
    const ids: number[] = [];
    frames.at(-1)?.scene.traverseVisible((object) => {
      if (object.name === "neighbour-outline") {
        ids.push(object.userData.grainId as number);
      }
    });
    return ids.sort((a, b) => a - b);
  }

  it("outlines the Selected Grain's neighbours and clears them when the selection changes", async () => {
    const bundle = await fixtureBundle();
    const { renderer, frames } = recordingRenderer();
    const viewer = createViewer(renderer);
    const session = createSession();
    viewer.show(bundle);
    viewer.render(session.view, 800, 600);
    expect(outlined(frames)).toEqual([]);

    // Neighbour lists of Grains 1 and 2, as the fixture's grains.json gives them.
    session.run({ type: "selectGrain", grainId: 1 });
    viewer.render(session.view, 800, 600);
    expect(outlined(frames)).toEqual([2, 3, 5, 15, 19, 20]);

    session.run({ type: "selectGrain", grainId: 2 });
    viewer.render(session.view, 800, 600);
    expect(outlined(frames)).toEqual([1, 3, 7, 12, 15, 23]);

    session.run({ type: "selectGrain", grainId: null });
    viewer.render(session.view, 800, 600);
    expect(outlined(frames)).toEqual([]);
  });

  it("draws each neighbour's outline along the edges of its surface, cut by the Slice plane", async () => {
    const bundle = await fixtureBundle();
    const { renderer, frames } = recordingRenderer();
    const viewer = createViewer(renderer);
    const session = createSession();
    viewer.show(bundle);
    session.run({ type: "selectGrain", grainId: 1 });
    viewer.render(session.view, 800, 600);
    const outlines = (): LineSegments[] => {
      const found: LineSegments[] = [];
      frames.at(-1)?.scene.traverseVisible((object) => {
        if (object.name === "neighbour-outline" && object instanceof LineSegments) {
          found.push(object);
        }
      });
      return found;
    };

    // Lines, which show on the Microstructure's outside where a solid shell would hide inside
    // the Grains around it; every vertex of them is a vertex of the neighbour's own surface.
    expect(outlines()).toHaveLength(6);
    for (const outline of outlines()) {
      const surface = bundle.meshes.get(outline.userData.grainId as number)?.getAttribute("position");
      const onSurface = new Set<string>();
      for (let i = 0; i < (surface?.count ?? 0); i += 1) {
        onSurface.add([surface?.getX(i), surface?.getY(i), surface?.getZ(i)].join());
      }
      const line = outline.geometry.getAttribute("position");
      expect(line.count).toBeGreaterThan(0);
      expect(onSurface.has([line.getX(0), line.getY(0), line.getZ(0)].join())).toBe(true);
    }

    session.run({ type: "setSlicePlane", plane: { normal: [0, 0, 1], offsetRel: 0 } });
    viewer.render(session.view, 800, 600);
    for (const outline of outlines()) {
      const material = outline.material as LineBasicMaterial;
      expect(material.clippingPlanes).toHaveLength(1);
    }
  });

  it("moves each outline with its Grain when the Grains explode", async () => {
    const bundle = await fixtureBundle();
    const { renderer, frames } = recordingRenderer();
    const viewer = createViewer(renderer);
    const session = createSession();
    viewer.show(bundle);
    session.run({ type: "selectGrain", grainId: 1 });
    session.run({ type: "explode", amount: 0.5 });
    session.tick(5);
    viewer.render(session.view, 800, 600);

    // Grain 2, a neighbour of Grain 1, moves along (its centroid − the box centre) × 0.5, and
    // its outline with it. The centre of the fixture's box is (17, 9.5, 14) (see the first test).
    let outline: Object3D | undefined;
    frames.at(-1)?.scene.traverseVisible((object) => {
      if (object.name === "neighbour-outline" && object.userData.grainId === 2) {
        outline = object;
      }
    });
    const centroid = bundle.grains.find(({ id }) => id === 2)?.centroidUm ?? [];
    const centreUm = [17, 9.5, 14];
    outline?.position
      .toArray()
      .forEach((value, axis) =>
        expect(value).toBeCloseTo(0.5 * ((centroid[axis] ?? NaN) - (centreUm[axis] ?? NaN)), 4),
      );
    expect(outline).toBeDefined();
  });

  it("moves a neighbour's outline with the neighbour when it is a pulled-out Selected Grain too", async () => {
    const bundle = await fixtureBundle();
    const { renderer, frames } = recordingRenderer();
    const viewer = createViewer(renderer);
    const session = createSession();
    viewer.show(bundle);
    // Grain 2, a neighbour of Grain 1, is pulled out first; Grain 1 is added after it, the last.
    session.run({ type: "addGrain", grainId: 2 });
    session.run({ type: "pullOut", offsetUm: [0, 0, 10] });
    session.run({ type: "addGrain", grainId: 1 });
    session.tick(5);
    viewer.render(session.view, 800, 600);

    let outline: Object3D | undefined;
    frames.at(-1)?.scene.traverseVisible((object) => {
      if (object.name === "neighbour-outline" && object.userData.grainId === 2) {
        outline = object;
      }
    });
    expect(outline).toBeDefined();
    outline?.position.toArray().forEach((value, axis) => expect(value).toBeCloseTo([0, 0, 10][axis] ?? NaN, 4));
  });

  it("keeps picking the Grains, not their outlines, and drops the outlines with the Bundle", async () => {
    const bundle = await fixtureBundle();
    const { renderer, frames } = recordingRenderer();
    const viewer = createViewer(renderer);
    const session = createSession();
    viewer.show(bundle);
    viewer.render(session.view, 800, 600);
    const atCentre = viewer.grainAt({ xRel: 0.5, yRel: 0.5 });

    // Outline the neighbours of the Grain at the centre: some of them lie in front of others.
    session.run({ type: "selectGrain", grainId: atCentre });
    viewer.render(session.view, 800, 600);
    expect(viewer.grainAt({ xRel: 0.5, yRel: 0.5 })).toBe(atCentre);

    viewer.show(bundle);
    session.run({ type: "selectGrain", grainId: null });
    viewer.render(session.view, 800, 600);
    expect(outlined(frames)).toEqual([]);
  });
});
