/**
 * Viewer: draws a Bundle with three.js as the Session's view state says. It holds no
 * interaction logic of its own. All Grains go into one BatchedMesh, so thousands of Grains stay
 * a few draw calls while each keeps its own colour, opacity and transform: Explode moves each
 * Grain out along (Grain centroid − Microstructure centre) × the eased Explode amount, and a
 * Pull-out moves each Selected Grain (and each Grain easing back) by its eased offset and fades
 * the rest. It outlines the last Selected Grain's neighbours, and ray-casts from a point on the view to find the Grain drawn
 * there, for picking. A Slice plane cuts the Grains away on the side its normal points to, and
 * the Cap, the grain-ID volume on the plane coloured per Grain, closes them there; the Cap is
 * hidden while the Grains are Exploded, as they are no longer where it shows them, and leaves
 * the place of each pulled-out Grain empty.
 */
import {
  AmbientLight,
  BatchedMesh,
  BufferAttribute,
  BufferGeometry,
  Color,
  DataTexture,
  DirectionalLight,
  DoubleSide,
  EdgesGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NearestFilter,
  PerspectiveCamera,
  Plane,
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
import { capImage, grainIdAt } from "./cap";
import type { SlicePlane } from "./commands";
import { selectedGrainIds, type ViewPoint, type ViewState } from "./session";

/**
 * The most pixels a canvas may hold: iOS Safari draws nothing bigger than 4096 × 4096 in area, and
 * other browsers have limits near it, so a Snapshot stays within it on every device.
 */
const MAX_CANVAS_AREA_PX = 16_777_216;

/** The part of a three.js WebGLRenderer the viewer uses; the GPU boundary. */
export interface FrameRenderer {
  /** Size in CSS pixels; the drawing buffer is this times the pixel ratio. */
  setSize(widthPx: number, heightPx: number): void;
  /** Device pixels per CSS pixel in the drawing buffer. */
  getPixelRatio(): number;
  setPixelRatio(ratio: number): void;
  /**
   * Opacity of the background where nothing is drawn (0 is transparent). The renderer must also
   * honour per-material clipping planes (three.js localClippingEnabled), for the Slice plane.
   */
  setClearAlpha(alpha: number): void;
  render(scene: Object3D, camera: Camera): void;
  /** The frame last drawn, as a PNG; call it before anything else is drawn or resized. */
  toPng(): Promise<Blob>;
  /**
   * The same, encoded at once, holding up the page meanwhile: for the share sheet, which a phone
   * opens only within the tap that asked for it.
   */
  toPngNow(): Blob;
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
  /** The same snapshot, its PNG encoded at once (see FrameRenderer.toPngNow). */
  snapshotNow(view: ViewState, widthPx: number, heightPx: number, scale: number): Blob;
  /** The ID of the Grain drawn nearest at point in the frame last drawn, or null for none. */
  grainAt(point: ViewPoint): number | null;
  /** The radius of the shown Microstructure's bounding sphere, in µm (1 before any is shown). */
  radiusUm(): number;
  /**
   * Where the centroid of Grain grainId is in the frame last drawn, moved as the Grain is drawn
   * (Exploded, pulled out); null for a Grain not shown or behind the camera.
   */
  grainScreenPoint(grainId: number): ViewPoint | null;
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
/**
 * A neighbour's outline is the edges of its surface where it folds by more than this: where it
 * meets the Microstructure's faces and the Grains around it. Lines, not an enlarged shell, since
 * Grains fill space and a shell would hide inside the Grains around it.
 */
const OUTLINE_CREASE_DEG = 40;
const OUTLINE_COLOUR = 0xffffff;
/**
 * The Cap is the unmoved grain-ID volume, so it is hidden while the eased Explode amount is above
 * this, and leaves out a Grain whose eased Pull-out, in bounding radii, is above it.
 */
const CAP_HIDDEN_ABOVE_REL = 0.005;

/** The eased Pull-out of each Grain moved out of its place, by Grain ID: the Selected Grains and those easing back. */
function pulledOutGrains(view: ViewState): Map<number, Vector3> {
  const pullOutsUm = new Map<number, Vector3>();
  for (const { grainId, easedPullOutOffsetUm } of [...view.grainsPuttingBack, ...view.earlierSelectedGrains]) {
    pullOutsUm.set(grainId, new Vector3().fromArray(easedPullOutOffsetUm));
  }
  if (view.selectedGrainId !== null) {
    pullOutsUm.set(view.selectedGrainId, new Vector3().fromArray(view.easedPullOutOffsetUm));
  }
  return pullOutsUm;
}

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
  // Outlines of the Selected Grain's neighbours; not ray-cast, so picking sees only the Grains.
  const outlines = new Group();
  outlines.name = "neighbour-outlines";
  scene.add(outlines);
  const outlineMaterial = new LineBasicMaterial({ color: OUTLINE_COLOUR });
  let outlinedFor: number | null = null;
  /** Each Grain's outline edges, made the first time it is outlined; dropped with the Bundle. */
  const outlineEdges = new Map<number, EdgesGeometry>();

  let grains: BatchedMesh | null = null;
  let bundleShown: Bundle | null = null;
  // Pushed back a little, so the outlines drawn on the Grains' surfaces are not hidden by them.
  const grainMaterial = new MeshStandardMaterial({
    roughness: 0.6,
    metalness: 0.05,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  // Grains on the side the Slice plane's normal points to are cut away.
  const clippingPlane = new Plane();
  // Unlit, so the Cap shows the legend's colours exactly, like an EBSD map.
  const capMaterial = new MeshBasicMaterial({ side: DoubleSide, transparent: true, toneMapped: false });
  const cap = new Mesh(new BufferGeometry(), capMaterial);
  cap.visible = false;
  scene.add(cap);
  // What the Cap shows now, to redraw it only when the plane or colour mode changes.
  let shownCap: { plane: SlicePlane; colourMode: ColourMode; pulledOutIds: ReadonlySet<number> } | null = null;
    // The Grain behind each batch instance, in instance order, and the colours they show.
  let instanceGrains: Grain[] = [];
  let shownColours: {
    colourMode: ColourMode;
    highlighted: number | null;
    /** The Selected Grains' IDs, joined. */
    selected: string;
    othersOpacity: number;
  } | null = null;
  /** The eased Explode amount and each moved Grain's eased Pull-out, as last drawn. */
  let shownMoves: { explode: number; pullOuts: string } | null = null;
  const centreUm = new Vector3();
  let radiusUm = 1;
  let sizePx = { widthPx: 0, heightPx: 0 };

  /**
   * Aim the raycaster through point; return where its ray first meets a Grain as drawn, and
   * which Grain it meets: on the Slice plane's kept side, or on the Cap.
   */
  function hitAt(point: ViewPoint): { pointUm: Vector3; grainId: number } | null {
    // From fractions of the view (y down) to normalised device coordinates (y up).
    raycaster.setFromCamera(new Vector2(2 * point.xRel - 1, 1 - 2 * point.yRel), camera);
    if (grains === null) {
      return null;
    }
    // Ray-casting ignores clipping: skip the Grains drawn on the side the plane cuts away.
    const sliced = (grainMaterial.clippingPlanes?.length ?? 0) > 0;
    const hit = raycaster
      .intersectObject(grains)
      .find(({ point: hitUm }) => !sliced || clippingPlane.distanceToPoint(hitUm) >= 0);
    // The Cap is the grain-ID volume on the plane, so the Grain there is looked up in it.
    const onCapUm = cap.visible ? raycaster.ray.intersectPlane(clippingPlane, new Vector3()) : null;
    const capFirst =
      onCapUm !== null && (hit === undefined || raycaster.ray.origin.distanceTo(onCapUm) < hit.distance);
    if (capFirst && bundleShown !== null) {
      const grainId = grainIdAt(bundleShown, [onCapUm.x, onCapUm.y, onCapUm.z]);
      if (grainId !== 0 && shownCap?.pulledOutIds.has(grainId) !== true) {
        return { pointUm: onCapUm, grainId };
      }
    }
    const grainId = hit?.batchId === undefined ? undefined : instanceGrains[hit.batchId]?.id;
    return hit === undefined || grainId === undefined ? null : { pointUm: hit.point, grainId };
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

  /** Outline the neighbours of the Grain selected (none for null), skipping Grains with no mesh. */
  function outlineNeighbours(selected: number | null): void {
    outlines.clear();
    outlinedFor = selected;
    const grain = selected === null ? undefined : bundleShown?.grains.find(({ id }) => id === selected);
    for (const neighbourId of grain?.neighbours ?? []) {
      const geometry = bundleShown?.meshes.get(neighbourId);
      if (geometry === undefined) {
        continue;
      }
      const edges = outlineEdges.get(neighbourId) ?? new EdgesGeometry(geometry, OUTLINE_CREASE_DEG);
      outlineEdges.set(neighbourId, edges);
      const outline = new LineSegments(edges, outlineMaterial);
      outline.name = "neighbour-outline";
      outline.userData.grainId = neighbourId;
      // Explode moves a Grain along this; see render.
      const centroidUm = bundleShown?.grains.find(({ id }) => id === neighbourId)?.centroidUm ?? [0, 0, 0];
      outline.userData.fromCentreUm = new Vector3().fromArray(centroidUm).sub(centreUm);
      outlines.add(outline);
    }
  }

  /** Cut the Grains at the view's Slice plane and draw its Cap, or show them whole. */
  function showSlice(view: ViewState): void {
    const plane = view.slicePlane;
    if (plane === null || bundleShown === null) {
      grainMaterial.clippingPlanes = [];
      cap.visible = false;
      shownCap = null;
      return;
    }
    // Kept: points p with dot(normal, p - centre) <= offsetRel × radius.
    const normal = new Vector3(...plane.normal).normalize();
    clippingPlane.set(normal.clone().negate(), normal.dot(centreUm) + plane.offsetRel * radiusUm);
    grainMaterial.clippingPlanes = [clippingPlane];
    cap.visible = view.easedExplodeAmount <= CAP_HIDDEN_ABOVE_REL;
    // Grains pulled out of the Microstructure leave their place on the Cap empty; the plane still
    // cuts them where they are drawn.
    const pulledOutIds = new Set(
      [...pulledOutGrains(view)]
        .filter(([, offsetUm]) => offsetUm.length() > CAP_HIDDEN_ABOVE_REL * radiusUm)
        .map(([grainId]) => grainId),
    );
    if (
      shownCap !== null &&
      shownCap.colourMode === view.colourMode &&
      [...pulledOutIds].sort((a, b) => a - b).join() === [...shownCap.pulledOutIds].sort((a, b) => a - b).join() &&
      shownCap.plane.offsetRel === plane.offsetRel &&
      shownCap.plane.normal.every((value, axis) => value === plane.normal[axis])
    ) {
      return;
    }
    const image = capImage(bundleShown, plane, view.colourMode, pulledOutIds);
    const corner = new Vector3(...image.cornerUm);
    const across = new Vector3(...image.uStepUm).multiplyScalar(image.widthPx);
    const down = new Vector3(...image.vStepUm).multiplyScalar(image.heightPx);
    const corners = [
      corner,
      corner.clone().add(across),
      corner.clone().add(across).add(down),
      corner.clone().add(down),
    ];
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(new Float32Array(corners.flatMap((c) => c.toArray())), 3));
    // Row 0 of the image is at the corner, as a DataTexture's first row is at v = 0.
    geometry.setAttribute("uv", new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    cap.geometry.dispose();
    cap.geometry = geometry;
    capMaterial.map?.dispose();
    const texture = new DataTexture(image.rgba, image.widthPx, image.heightPx);
    texture.colorSpace = SRGBColorSpace;
    // Sharp Grain boundaries, as in an EBSD map.
    texture.magFilter = NearestFilter;
    texture.minFilter = NearestFilter;
    texture.needsUpdate = true;
    capMaterial.map = texture;
    capMaterial.needsUpdate = true;
    shownCap = { plane, colourMode: view.colourMode, pulledOutIds };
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
        grainMaterial,
      );
      for (const { geometry } of geometries) {
        grains.addInstance(grains.addGeometry(geometry));
      }
      instanceGrains = geometries.map(({ grain }) => grain);
      shownColours = null;
      shownMoves = null;
      bundleShown = bundle;
      shownCap = null;
      scene.add(grains);
      outlineEdges.forEach((edges) => edges.dispose());
      outlineEdges.clear();
      outlineNeighbours(null);
    },

    render(view, widthPx, heightPx) {
      if (widthPx !== sizePx.widthPx || heightPx !== sizePx.heightPx) {
        sizePx = { widthPx, heightPx };
        renderer.setSize(widthPx, heightPx);
        camera.aspect = widthPx / Math.max(heightPx, 1);
      }
      const pullOutsUm = pulledOutGrains(view);
      const selectedIds = new Set(selectedGrainIds(view));
      const furthestPullOutUm = Math.max(0, ...[...pullOutsUm.values()].map((offsetUm) => offsetUm.length()));
      const fade = Math.min(1, furthestPullOutUm / (FULL_FADE_PULL_OUT_REL * radiusUm));
      const colours = {
        colourMode: view.colourMode,
        highlighted: view.highlightedGrainId,
        selected: [...selectedIds].join(),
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
          if (selectedIds.has(grain.id)) {
            colour.lerp(WHITE, SELECTED_LIGHTEN);
          } else if (grain.id === colours.highlighted) {
            colour.lerp(WHITE, HIGHLIGHT_LIGHTEN);
          }
          const opacity = selectedIds.has(grain.id) ? 1 : colours.othersOpacity;
          grains?.setColorAt(instance, new Vector4(colour.r, colour.g, colour.b, opacity));
        });
        const transparent = colours.othersOpacity < 1;
        if (grainMaterial.transparent !== transparent) {
          grainMaterial.transparent = transparent;
          grainMaterial.needsUpdate = true;
        }
        shownColours = colours;
      }
      const moves = {
        explode: view.easedExplodeAmount,
        pullOuts: [...pullOutsUm].map(([grainId, offsetUm]) => `${grainId}:${offsetUm.toArray().join()}`).join(";"),
      };
      if (grains !== null && (shownMoves?.explode !== moves.explode || shownMoves.pullOuts !== moves.pullOuts)) {
        const offsetUm = new Vector3();
        const matrix = new Matrix4();
        instanceGrains.forEach((grain, instance) => {
          offsetUm.fromArray(grain.centroidUm).sub(centreUm).multiplyScalar(moves.explode);
          const pullOutUm = pullOutsUm.get(grain.id);
          if (pullOutUm !== undefined) {
            offsetUm.add(pullOutUm);
          }
          grains?.setMatrixAt(instance, matrix.makeTranslation(offsetUm));
        });
        shownMoves = moves;
      }
      showSlice(view);
      // The outlines are cut where the Grains are.
      outlineMaterial.clippingPlanes = grainMaterial.clippingPlanes;
      if (view.selectedGrainId !== outlinedFor) {
        outlineNeighbours(view.selectedGrainId);
      }
      // The outlines move with their Grains, Exploded and, if one is pulled out too, by its Pull-out.
      for (const outline of outlines.children) {
        outline.position.copy(outline.userData.fromCentreUm as Vector3).multiplyScalar(view.easedExplodeAmount);
        const pullOutUm = pullOutsUm.get(outline.userData.grainId as number);
        if (pullOutUm !== undefined) {
          outline.position.add(pullOutUm);
        }
      }
      const { azimuthRad, polarRad, distanceRel } = view.camera;
      const distanceUm = distanceRel * radiusUm;
      camera.position.set(
        centreUm.x + distanceUm * Math.sin(polarRad) * Math.cos(azimuthRad),
        centreUm.y + distanceUm * Math.sin(polarRad) * Math.sin(azimuthRad),
        centreUm.z + distanceUm * Math.cos(polarRad),
      );
      // Exploded and pulled-out Grains reach further from the centre than the box does.
      const reachUm = radiusUm * (1 + view.easedExplodeAmount) + furthestPullOutUm;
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
      return hitAt(point)?.grainId ?? null;
    },

    grainScreenPoint(grainId) {
      const instance = instanceGrains.findIndex(({ id }) => id === grainId);
      const grain = instanceGrains[instance];
      if (grains === null || grain === undefined) {
        return null;
      }
      const moved = new Matrix4();
      grains.getMatrixAt(instance, moved);
      const pointUm = new Vector3().fromArray(grain.centroidUm).applyMatrix4(moved).project(camera);
      // Normalised device coordinates (y up), beyond 1 in depth behind the camera, to fractions of the view (y down).
      return pointUm.z > 1 ? null : { xRel: (pointUm.x + 1) / 2, yRel: (1 - pointUm.y) / 2 };
    },

    snapshot(view, widthPx, heightPx, scale) {
      return drawnAtScale(view, widthPx, heightPx, scale, () => renderer.toPng());
    },

    snapshotNow(view, widthPx, heightPx, scale) {
      return drawnAtScale(view, widthPx, heightPx, scale, () => renderer.toPngNow());
    },
  };
  /**
   * Draw view at scale times the screen's resolution on a transparent background, and read it;
   * smaller, in the same shape, if that would be more pixels than a browser will draw on a canvas.
   */
  function drawnAtScale<Png>(view: ViewState, widthPx: number, heightPx: number, scale: number, read: () => Png): Png {
    const screenPixelRatio = renderer.getPixelRatio();
    const largestRatio = Math.sqrt(MAX_CANVAS_AREA_PX / Math.max(widthPx * heightPx, 1));
    renderer.setPixelRatio(Math.min(screenPixelRatio * scale, largestRatio));
    // The scene has no background, so with a transparent clear only the Grains are opaque.
    renderer.setClearAlpha(0);
    viewer.render(view, widthPx, heightPx);
    // Read the frame before the screen's resolution is restored, which clears the buffer.
    const png = read();
    renderer.setPixelRatio(screenPixelRatio);
    return png;
  }

  return viewer;
}
