/**
 * Viewer: draws a Bundle with three.js as the Session's view state says. It holds no
 * interaction logic of its own. All Grains go into one BatchedMesh, so thousands of Grains stay
 * a few draw calls while each keeps its own colour (and later its own transform).
 */
import {
  AmbientLight,
  BatchedMesh,
  Color,
  DirectionalLight,
  MeshStandardMaterial,
  PerspectiveCamera,
  SRGBColorSpace,
  Scene,
  Vector3,
  type Camera,
  type Object3D,
} from "three";
import type { Bundle, ColourMode, Grain } from "./bundle";
import type { ViewState } from "./session";

/** The part of a three.js WebGLRenderer the viewer uses; the GPU boundary. */
export interface FrameRenderer {
  /** Size in CSS pixels; the drawing buffer is this times the pixel ratio. */
  setSize(widthPx: number, heightPx: number): void;
  /** Device pixels per CSS pixel in the drawing buffer. */
  getPixelRatio(): number;
  setPixelRatio(ratio: number): void;
  /** Opacity of the background where nothing is drawn (0 is transparent). */
  setClearAlpha(alpha: number): void;
  render(scene: Object3D, camera: Camera): void;
  /** The frame last drawn, as a PNG; call it before anything else is drawn or resized. */
  toPng(): Promise<Blob>;
}

export interface Viewer {
  /** Replace what is shown with the Grains of bundle. */
  show(bundle: Bundle): void;
  /** Draw one frame of view on a canvas of the given size. */
  render(view: ViewState, widthPx: number, heightPx: number): void;
  /**
   * Draw view at scale times the screen's resolution, with a transparent background, and return
   * it as a PNG; the screen then goes back to its own resolution.
   */
  snapshot(view: ViewState, widthPx: number, heightPx: number, scale: number): Promise<Blob>;
}

const FIELD_OF_VIEW_DEG = 35;

export function createViewer(renderer: FrameRenderer): Viewer {
  const scene = new Scene();
  const camera = new PerspectiveCamera(FIELD_OF_VIEW_DEG, 1, 0.1, 1000);
  camera.up.set(0, 0, 1); // sample z is up
  scene.add(new AmbientLight(0xffffff, 0.6));
  // A light that moves with the camera, so the side facing the audience is always lit.
  const headLight = new DirectionalLight(0xffffff, 2.2);
  headLight.position.set(0.3, 0.6, 1);
  // The target rides with the camera too, so the light shines along the view, not at (0, 0, 0).
  headLight.target.position.set(0, 0, -1);
  camera.add(headLight, headLight.target);
  scene.add(camera);

  let grains: BatchedMesh | null = null;
  // The Grain behind each batch instance, in instance order, and the colour mode they show.
  let instanceGrains: Grain[] = [];
  let shownColourMode: ColourMode | null = null;
  const centreUm = new Vector3();
  let radiusUm = 1;
  let sizePx = { widthPx: 0, heightPx: 0 };

  const viewer: Viewer = {
    show(bundle) {
      if (grains !== null) {
        scene.remove(grains);
        grains.dispose();
      }
      const [nz, ny, nx] = bundle.shapeZyx;
      const [sx, sy, sz] = bundle.spacingUm;
      const sizeUm = new Vector3(nx * sx, ny * sy, nz * sz);
      centreUm.fromArray(bundle.originUm).addScaledVector(sizeUm, 0.5);
      radiusUm = sizeUm.length() / 2;

      const geometries = bundle.grains.flatMap((grain) => {
        const geometry = bundle.meshes.get(grain.id);
        return geometry === undefined ? [] : [{ grain, geometry }];
      });
      let vertexCount = 0;
      let indexCount = 0;
      for (const { geometry } of geometries) {
        // The Bundle stores positions only; shading needs normals.
        if (!geometry.hasAttribute("normal")) {
          geometry.computeVertexNormals();
        }
        vertexCount += geometry.getAttribute("position").count;
        indexCount += geometry.getIndex()?.count ?? 0;
      }
      grains = new BatchedMesh(
        geometries.length,
        vertexCount,
        indexCount,
        new MeshStandardMaterial({ roughness: 0.6, metalness: 0.05 }),
      );
      for (const { geometry } of geometries) {
        grains.addInstance(grains.addGeometry(geometry));
      }
      instanceGrains = geometries.map(({ grain }) => grain);
      shownColourMode = null;
      scene.add(grains);
    },

    render(view, widthPx, heightPx) {
      if (widthPx !== sizePx.widthPx || heightPx !== sizePx.heightPx) {
        sizePx = { widthPx, heightPx };
        renderer.setSize(widthPx, heightPx);
        camera.aspect = widthPx / Math.max(heightPx, 1);
      }
      if (grains !== null && view.colourMode !== shownColourMode) {
        const colour = new Color();
        instanceGrains.forEach((grain, instance) => {
          const [r, g, b] = grain.colours[view.colourMode];
          grains?.setColorAt(instance, colour.setRGB(r, g, b, SRGBColorSpace));
        });
        shownColourMode = view.colourMode;
      }
      const { azimuthRad, polarRad, distanceRel } = view.camera;
      const distanceUm = distanceRel * radiusUm;
      camera.position.set(
        centreUm.x + distanceUm * Math.sin(polarRad) * Math.cos(azimuthRad),
        centreUm.y + distanceUm * Math.sin(polarRad) * Math.sin(azimuthRad),
        centreUm.z + distanceUm * Math.cos(polarRad),
      );
      camera.near = Math.max(distanceUm - 2 * radiusUm, distanceUm / 100);
      camera.far = distanceUm + 2 * radiusUm;
      camera.updateProjectionMatrix();
      camera.lookAt(centreUm);
      renderer.render(scene, camera);
    },

    snapshot(view, widthPx, heightPx, scale) {
      const screenPixelRatio = renderer.getPixelRatio();
      renderer.setPixelRatio(screenPixelRatio * scale);
      // The scene has no background, so with a transparent clear only the Grains are opaque.
      renderer.setClearAlpha(0);
      viewer.render(view, widthPx, heightPx);
      // Read the frame before the screen's resolution is restored, which clears the buffer.
      const png = renderer.toPng();
      renderer.setPixelRatio(screenPixelRatio);
      return png;
    },
  };
  return viewer;
}
