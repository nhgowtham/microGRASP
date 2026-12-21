/**
 * Bundle loader: opens a Bundle (a folder or a .zip holding grains.json, ids.bin, scene.glb and,
 * from format version 2, a light mesh scene_light.glb where scene.glb is too heavy for phones, as
 * `micrograsp convert` writes it) from a URL or from dropped files.
 */
import { unzipSync } from "fflate";
import { decompress } from "fzstd";
import { Mesh, type BufferGeometry } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { strings } from "./strings";

/** The newest Bundle format this viewer understands (grains.json metadata.bundle_format_version). */
export const BUNDLE_FORMAT_VERSION = 2;

/**
 * Which of a Bundle's meshes to load: the full one, or the light one (about 300k triangles) for
 * phone and tablet GPUs. A Bundle without a light mesh opens with its full one either way.
 */
export type MeshChoice = "full" | "light";

export type ColourMode = "ipfX" | "ipfY" | "ipfZ" | "phase" | "random";
/** sRGB components in [0, 1]. */
export type Rgb = [number, number, number];

export interface Grain {
  id: number;
  phase: number;
  /** Unit quaternion (w, x, y, z), passive, sample to crystal (ADR 0002). */
  quaternion: [number, number, number, number];
  eulerBungeDeg: [number, number, number];
  volumeUm3: number;
  equivalentDiameterUm: number;
  centroidUm: [number, number, number];
  neighbours: number[];
  onSurface: boolean;
  colours: Record<ColourMode, Rgb>;
}

export interface Phase {
  id: number;
  /** Hermann-Mauguin symbol of the phase's Laue group, such as "m-3m". */
  laueGroup: string;
}

export interface Bundle {
  sourceFile: string;
  /** Whether it is a Reconstruction from EBSD slices, its sourceFile the slices' folder or h5ebsd file. */
  reconstructed: boolean;
  phases: Phase[];
  /** Voxel size along x, y, z in µm. */
  spacingUm: [number, number, number];
  /** Position of the corner of voxel (0, 0, 0) in µm. */
  originUm: [number, number, number];
  /** Number of voxels along z, y, x. */
  shapeZyx: [number, number, number];
  grains: Grain[];
  /**
   * The grain ID of every voxel (0: matrix or void), x varying fastest, then y, then z: voxel
   * (z, y, x) is at (z × ny + y) × nx + x. Used to draw the Cap.
   */
  idVolume: Uint16Array;
  /** One surface per Grain, keyed by grain ID; positions in µm in the sample frame. */
  meshes: Map<number, BufferGeometry>;
}

/** An error whose message is meant for the user. */
export class BundleError extends Error {}

const GRAIN_TABLE = "grains.json";
const ID_VOLUME = "ids.bin";
const SCENE = "scene.glb";
const LIGHT_SCENE = "scene_light.glb";
/** The files a Bundle folder may hold. */
export const BUNDLE_FILE_NAMES: readonly string[] = [GRAIN_TABLE, ID_VOLUME, SCENE, LIGHT_SCENE];

/** Open the Bundle at url: a Bundle folder, or a .zip holding one. */
export async function loadBundleFromUrl(
  url: string,
  fetchFile: typeof fetch = fetch,
  meshChoice: MeshChoice = "full",
): Promise<Bundle> {
  const get = async (fileUrl: string): Promise<Uint8Array> => {
    const response = await fetchFile(fileUrl);
    if (!response.ok) {
      throw new BundleError(strings.bundleFetchFailed(fileUrl, response.status));
    }
    return new Uint8Array(await response.arrayBuffer());
  };
  if (url.toLowerCase().endsWith(".zip")) {
    return parseBundle(filesInZip(await get(url)), meshChoice);
  }
  const folder = url.endsWith("/") ? url : `${url}/`;
  const idVolume = get(folder + ID_VOLUME);
  // Unawaited until the grain table is in, so a failed table is the error the user sees.
  idVolume.catch(() => undefined);
  const tableBytes = await get(folder + GRAIN_TABLE);
  // Only the mesh that will be shown is downloaded, which the grain table's version decides.
  const scene = sceneFileName(parseGrainTable(tableBytes), meshChoice);
  const [idBytes, sceneBytes] = await Promise.all([idVolume, get(folder + scene)]);
  return parseBundle(
    new Map([
      [GRAIN_TABLE, tableBytes],
      [ID_VOLUME, idBytes],
      [scene, sceneBytes],
    ]),
    meshChoice,
  );
}

/** Open a Bundle from dropped files: the files of a Bundle folder, or one .zip holding them. */
export async function loadBundleFromFiles(
  files: readonly File[],
  meshChoice: MeshChoice = "full",
): Promise<Bundle> {
  const [only] = files;
  if (files.length === 1 && only?.name.toLowerCase().endsWith(".zip")) {
    return parseBundle(filesInZip(new Uint8Array(await only.arrayBuffer())), meshChoice);
  }
  const entries = await Promise.all(
    files.map(async (file) => [baseName(file.name), new Uint8Array(await file.arrayBuffer())] as const),
  );
  return parseBundle(new Map(entries), meshChoice);
}

/** The files of a zipped Bundle by base name, whether at the top of the zip or inside one folder. */
function filesInZip(zipped: Uint8Array): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  for (const [path, bytes] of Object.entries(unzipSync(zipped))) {
    if (!path.endsWith("/")) {
      files.set(baseName(path), bytes);
    }
  }
  return files;
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

interface GrainTableJson {
  metadata: {
    bundle_format_version: number;
    /** From version 2: the scene file of each mesh; both may name scene.glb. */
    meshes?: Record<MeshChoice, string>;
    source_file: string;
    /** The settings of a Reconstruction from EBSD slices; null (or absent in early Bundles) otherwise. */
    reconstruction?: object | null;
    phases: Record<string, { laue_group: string }>;
    spacing_um: [number, number, number];
    origin_um: [number, number, number];
    id_volume: { shape_zyx: [number, number, number] };
  };
  grains: {
    id: number;
    phase: number;
    quaternion: [number, number, number, number];
    euler_bunge_deg: [number, number, number];
    volume_um3: number;
    equivalent_diameter_um: number;
    centroid_um: [number, number, number];
    neighbours: number[];
    on_surface: boolean;
    colours: Record<"ipf_x" | "ipf_y" | "ipf_z" | "phase" | "random", Rgb>;
  }[];
}

/**
 * Read grains.json, refusing a Bundle newer than this viewer before anything else is read: a
 * newer Bundle may have changed any other file.
 */
function parseGrainTable(bytes: Uint8Array): GrainTableJson {
  const table = JSON.parse(new TextDecoder().decode(bytes)) as GrainTableJson;
  const formatVersion = table.metadata.bundle_format_version;
  if (formatVersion > BUNDLE_FORMAT_VERSION) {
    throw new BundleError(strings.bundleTooNew(formatVersion, BUNDLE_FORMAT_VERSION));
  }
  return table;
}

/** The scene file of the mesh wanted, as grains.json names it; scene.glb in a version 1 Bundle. */
function sceneFileName(table: GrainTableJson, meshChoice: MeshChoice): string {
  // Only the two known names: a file name from the Bundle never becomes an arbitrary path.
  return table.metadata.meshes?.[meshChoice] === LIGHT_SCENE ? LIGHT_SCENE : SCENE;
}

async function parseBundle(files: Map<string, Uint8Array>, meshChoice: MeshChoice): Promise<Bundle> {
  const table = parseGrainTable(requireFile(files, GRAIN_TABLE));
  const meshes = await parseScene(requireFile(files, sceneFileName(table, meshChoice)));
  const shapeZyx = table.metadata.id_volume.shape_zyx;
  return {
    sourceFile: table.metadata.source_file,
    reconstructed: table.metadata.reconstruction != null,
    phases: Object.entries(table.metadata.phases).map(([id, phase]) => ({
      id: Number(id),
      laueGroup: phase.laue_group,
    })),
    spacingUm: table.metadata.spacing_um,
    originUm: table.metadata.origin_um,
    shapeZyx,
    grains: table.grains.map((grain) => ({
      id: grain.id,
      phase: grain.phase,
      quaternion: grain.quaternion,
      eulerBungeDeg: grain.euler_bunge_deg,
      volumeUm3: grain.volume_um3,
      equivalentDiameterUm: grain.equivalent_diameter_um,
      centroidUm: grain.centroid_um,
      neighbours: grain.neighbours,
      onSurface: grain.on_surface,
      colours: {
        ipfX: grain.colours.ipf_x,
        ipfY: grain.colours.ipf_y,
        ipfZ: grain.colours.ipf_z,
        phase: grain.colours.phase,
        random: grain.colours.random,
      },
    })),
    idVolume: parseIdVolume(requireFile(files, ID_VOLUME), shapeZyx),
    meshes,
  };
}

/** Decode the zstd-compressed little-endian uint16 grain IDs of ids.bin. */
function parseIdVolume(compressed: Uint8Array, [nz, ny, nx]: [number, number, number]): Uint16Array {
  const bytes = decompress(compressed);
  if (bytes.byteLength !== nz * ny * nx * 2) {
    throw new BundleError(strings.bundleFileDamaged(ID_VOLUME));
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Uint16Array.from({ length: nz * ny * nx }, (_, i) => view.getUint16(2 * i, true));
}

function requireFile(files: Map<string, Uint8Array>, name: string): Uint8Array {
  const bytes = files.get(name);
  if (bytes === undefined) {
    throw new BundleError(strings.bundleFileMissing(name));
  }
  return bytes;
}

/** Decode the meshopt-compressed scene.glb into one geometry per Grain, keyed by grain ID. */
async function parseScene(glb: Uint8Array): Promise<Map<number, BufferGeometry>> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const buffer = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) as ArrayBuffer;
  const gltf = await loader.parseAsync(buffer, "");
  const meshes = new Map<number, BufferGeometry>();
  gltf.scene.traverse((object) => {
    const grainId: unknown = object.userData.grain_id;
    if (object instanceof Mesh && typeof grainId === "number") {
      meshes.set(grainId, object.geometry as BufferGeometry);
    }
  });
  return meshes;
}
