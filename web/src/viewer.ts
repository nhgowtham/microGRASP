/**
 * Viewer: draws a Bundle with three.js as the Session's view state says. It holds no
 * interaction logic of its own. All Grains go into one BatchedMesh, so thousands of Grains stay
 * a few draw calls while each keeps its own colour, opacity and transform: Explode moves each
 * Grain out along (Grain centroid − Microstructure centre) × the eased Explode amount, and a
 * Pull-out moves the Selected Grain by the eased offset and fades the rest. It also ray-casts
 * from a point on the view to find the Grain drawn there, for picking.
 */
import {
  AmbientLight,
  BatchedMesh,
  Color,
  DirectionalLight,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  Raycaster,
  SRGBColorSpace,
  Scene,
  SphereGeometry,
  Vector2,
  Vector3,
  Vector4,
  type Camera,
  type Object3D,
} from "three";
import type { Bundle, ColourMode, Grain } from "./bundle";
import type { ViewPoint, ViewState } from "./session";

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
  /** The ID of the Grain drawn nearest at point in the frame last drawn, or null for none. */
  grainAt(point: ViewPoint): number | null;
  /** The radius of the shown Microstructure's bounding sphere, in µm (1 before any is shown). */
  radiusUm(): number;
}

const FIELD_OF_VIEW_DEG = 35;
/** How far the Highlighted and the Selected Grain are lightened towards white. */
const HIGHLIGHT_LIGHTEN = 0.35;
const SELECTED_LIGHTEN = 0.55;
/** Radius of the 3D cursor, as a fraction of the Microstructure's bounding-sphere radius. */
const CURSOR_RADIUS_REL = 0.04;
/** The opacity of the Grains other than the Selected one while it is pulled out. */
const PULLED_OUT_OTHERS_OPACITY = 0.3;
/** The rest fade fully once the Selected Grain is pulled out this far, in bounding radii. */
const FULL_FADE_PULL_OUT_REL = 0.1;
const WHITE = new Color(1, 1, 1);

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

  // The 3D cursor: a small sphere where the pointing ray meets the Grains.
  const cursor = new Mesh(new SphereGeometry(1, 16, 12), new MeshBasicMaterial({ color: 0xffffff }));
  cursor.name = "cursor";
  cursor.visible = false;
  scene.add(cursor);
  const raycaster = new Raycaster();

  let grains: BatchedMesh | null = null;
  // The Grain behind each batch instance, in instance order, and the colours they show.
  let instanceGrains: Grain[] = [];
  let shownColours: {
    colourMode: ColourMode;
    highlighted: number | null;
    selected: number | null;
    othersOpacity: number;
  } | null = null;
  let shownMoves: { explode: number; pullOutUm: [number, number, number]; selected: number | null } | null = null;
  const centreUm = new Vector3();
  let radiusUm = 1;
  let sizePx = { widthPx: 0, heightPx: 0 };

  /**
   * Aim the raycaster through point; return where its ray first meets a Grain, and which batch
   * instance it meets.
   */
  function hitAt(point: ViewPoint): { pointUm: Vector3; batchId: number } | null {
    // From fractions of the view (y down) to normalised device coordinates (y up).
    raycaster.setFromCamera(new Vector2(2 * point.xRel - 1, 1 - 2 * point.yRel), camera);
    if (grains === null) {
      return null;
    }
    const [hit] = raycaster.intersectObject(grains);
    return hit?.batchId === undefined ? null : { pointUm: hit.point, batchId: hit.batchId };
  }

  /**
   * Put the cursor on the Grain under point or, over the background, as deep as the
   * Microstructure's centre; hide it with no point.
   */
  function placeCursor(point: ViewPoint | null): void {
    cursor.visible = point !== null;
    if (point === null) {
      return;
    }
    const hit = hitAt(point);
    if (hit === null) {
      raycaster.ray.closestPointToPoint(centreUm, cursor.position);
    } else {
      cursor.position.copy(hit.pointUm);
    }
    cursor.scale.setScalar(CURSOR_RADIUS_REL * radiusUm);
  }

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
      shownColours = null;
      shownMoves = null;
      scene.add(grains);
    },

    render(view, widthPx, heightPx) {
      if (widthPx !== sizePx.widthPx || heightPx !== sizePx.heightPx) {
        sizePx = { widthPx, heightPx };
        renderer.setSize(widthPx, heightPx);
        camera.aspect = widthPx / Math.max(heightPx, 1);
      }
      const pullOutUm = new Vector3().fromArray(view.easedPullOutOffsetUm);
      const fade =
        view.selectedGrainId === null ? 0 : Math.min(1, pullOutUm.length() / (FULL_FADE_PULL_OUT_REL * radiusUm));
      const colours = {
        colourMode: view.colourMode,
        highlighted: view.highlightedGrainId,
        selected: view.selectedGrainId,
        othersOpacity: 1 - (1 - PULLED_OUT_OTHERS_OPACITY) * fade,
      };
      if (
        grains !== null &&
        (shownColours?.colourMode !== colours.colourMode ||
          shownColours.highlighted !== colours.highlighted ||
          shownColours.selected !== colours.selected ||
          shownColours.othersOpacity !== colours.othersOpacity)
      ) {
        const colour = new Color();
        instanceGrains.forEach((grain, instance) => {
          const [r, g, b] = grain.colours[view.colourMode];
          colour.setRGB(r, g, b, SRGBColorSpace);
          if (grain.id === colours.selected) {
            colour.lerp(WHITE, SELECTED_LIGHTEN);
          } else if (grain.id === colours.highlighted) {
            colour.lerp(WHITE, HIGHLIGHT_LIGHTEN);
          }
          const opacity = grain.id === colours.selected ? 1 : colours.othersOpacity;
          grains?.setColorAt(instance, new Vector4(colour.r, colour.g, colour.b, opacity));
        });
        const material = grains.material as MeshStandardMaterial;
        const transparent = colours.othersOpacity < 1;
        if (material.transparent !== transparent) {
          material.transparent = transparent;
          material.needsUpdate = true;
        }
        shownColours = colours;
      }
      const moves = {
        explode: view.easedExplodeAmount,
        pullOutUm: view.easedPullOutOffsetUm,
        selected: view.selectedGrainId,
      };
      if (
        grains !== null &&
        (shownMoves?.explode !== moves.explode ||
          shownMoves.selected !== moves.selected ||
          shownMoves.pullOutUm.some((value, axis) => value !== moves.pullOutUm[axis]))
      ) {
        const offsetUm = new Vector3();
        const matrix = new Matrix4();
        instanceGrains.forEach((grain, instance) => {
          offsetUm.fromArray(grain.centroidUm).sub(centreUm).multiplyScalar(moves.explode);
          if (grain.id === moves.selected) {
            offsetUm.add(pullOutUm);
          }
          grains?.setMatrixAt(instance, matrix.makeTranslation(offsetUm));
        });
        shownMoves = { ...moves, pullOutUm: [...moves.pullOutUm] };
      }
      const { azimuthRad, polarRad, distanceRel } = view.camera;
      const distanceUm = distanceRel * radiusUm;
      camera.position.set(
        centreUm.x + distanceUm * Math.sin(polarRad) * Math.cos(azimuthRad),
        centreUm.y + distanceUm * Math.sin(polarRad) * Math.sin(azimuthRad),
        centreUm.z + distanceUm * Math.cos(polarRad),
      );
      // Exploded and pulled-out Grains reach further from the centre than the box does.
      const reachUm = radiusUm * (1 + view.easedExplodeAmount) + pullOutUm.length();
      camera.near = Math.max(distanceUm - 2 * reachUm, distanceUm / 100);
      camera.far = distanceUm + 2 * reachUm;
      camera.updateProjectionMatrix();
      camera.lookAt(centreUm);
      camera.updateMatrixWorld();
      placeCursor(view.cursor);
      renderer.render(scene, camera);
    },

    radiusUm: () => radiusUm,

    grainAt(point) {
      const hit = hitAt(point);
      return hit === null ? null : (instanceGrains[hit.batchId]?.id ?? null);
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
