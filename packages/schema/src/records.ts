// Asset library records (zones, characters, outfits, meshes, manifest) and the workflow records (notes, gate findings, jobs).
import type { CFrame, Vec3, RGB } from './geometry.ts';
import type { R6Part } from './scene-state.ts';


export type PartShape = 'box' | 'wedge' | 'cornerwedge' | 'cylinder' | 'cylinderY' | 'ball' | 'truss' | 'head' | 'mesh';

export interface PartRecord {
  path?: string;          // full name in the source place, for diagnostics
  cls?: string;           // Roblox class
  shape: PartShape;
  cf: CFrame;
  size: Vec3;
  color: RGB;
  material: string;       // Roblox Enum.Material name
  transparency: number;
  reflectance: number;
  castShadow: boolean;
  mesh?: MeshUse;
  textureId?: string;     // MeshPart.TextureID or SpecialMesh.TextureId
  vertexColor?: Vec3;
  decals?: DecalRecord[];
  gui?: GuiRecord[];
  approx?: string;        // why the geometry is an approximation (union without mesh data, missing mesh)
}

export interface MeshUse {
  id: string;             // rbxassetid
  scale: Vec3;            // SpecialMesh.Scale, or Size / MeshSize for MeshPart
  offset: Vec3;
}

export type FaceName = 'Front' | 'Back' | 'Left' | 'Right' | 'Top' | 'Bottom';

export interface DecalRecord {
  kind: 'decal' | 'texture';
  face: FaceName;
  image: string;
  color: RGB;
  transparency: number;
  studsPerTile?: [number, number];
  offset?: [number, number];
  /** false: the picture shows in its own colours whatever the light of the scene (a particle of an effect) */
  lit?: boolean;
}

export interface GuiRecord {
  face: FaceName;
  text: string | null;
  fg: RGB | null;
  bg: RGB | null;
  font: string | null;
  stroke: { px: number; color: RGB } | null;
  pixelsPerStud: number;
  lit: boolean;
}

export interface ZoneChunk {
  id: string;
  source: { place: string; sha256?: string; dump?: string };
  bounds: { min: Vec3; max: Vec3 };
  parts: PartRecord[];
}

export interface ClothingLayer {
  image: string;          // template image asset id (585x559 layout)
  color: RGB;             // Shirt.Color3 / Pants.Color3
}

export interface AccessoryAsset {
  name: string;
  attach: R6Part;
  offset: CFrame;         // Handle relative to the attach part, at scale 1
  size: Vec3;             // Handle size
  mesh: MeshUse | null;
  textureId: string | null;
  color: RGB;
  material: string;
}

export interface Outfit {
  shirt: ClothingLayer | null;
  pants: ClothingLayer | null;
  tshirt: string | null;
  accessories: AccessoryAsset[];
}

export interface CharacterAsset {
  id: string;
  name: string;
  rig: 'R6';
  bodyColors: Record<R6Part, RGB>;
  head: { kind: 'classic'; scale: Vec3 } | { kind: 'mesh'; mesh: MeshUse; textureId: string | null };
  faces: Record<string, string>; // emotion name -> face image asset id
  defaultFace: string;
  outfits: Record<string, Outfit>;
}

/** Decoded mesh in Roblox mesh units (before MeshUse.scale). */
export interface MeshData {
  id: string;
  positions: Float32Array;
  normals: Float32Array | null;
  uvs: Float32Array | null;
  indices: Uint32Array;
}

export interface ManifestEntry {
  path: string;           // relative to the library root
  sha256: string;
  bytes: number;
  kind: 'image' | 'mesh' | 'zone' | 'character' | 'prop' | 'font' | 'lut' | 'state' | 'data' | 'audio'; // data and audio: the project data a build reads (ADR 0009)
  source?: string;        // rbxassetid or source path
  how?: string;           // export method: editable-image, screen-capture, studio-cache, rbxl, dump
}

export interface Manifest {
  version: 1;
  created: string;
  entries: ManifestEntry[];
}

// ---------------------------------------------------------------- workflow

/** A note of Nikita on a frame or a shot (requirement 7.3). */
export interface Note {
  id: string;
  plan: string;
  version: string | null;  // version the note was written on
  t: number | null;
  frame: number | null;
  shot: number | null;
  text: string;
  /** what to do, apart from what is wrong (the coordinator, 15 Nov) */
  todo?: string | null;
  status: 'open' | 'in_progress' | 'closed';
  author: string;
  created_at: string;
  closed_version?: string | null;
  verified?: boolean;      // checked on the same frame in closed_version
  resolution?: string | null;
}

/** One finding of a quality gate, tied to a requirement number. */
export interface GateFinding {
  gate: string;            // gate id
  requirement: string;     // e.g. "5.1"
  severity: 'error' | 'warning' | 'info';
  shot?: number;           // the shot's place in the solved plan, 1-based
  plan?: string;           // the plan's name of that shot: its number, with a letter for a part of a split shot (18a)
  t?: number;
  text: string;            // Russian, for the app
  hint?: string;
  /** how far past its line the measure went: a share of the frame for a head out of the zone (5.1), else a share of the
   *  threshold; the gate report judges stretches and the noise band by it */
  over?: number;
}

export interface Job {
  id: string;
  stage: string;
  inputs: string[];
  key: string;             // content hash of inputs and tool version
  status: 'queued' | 'running' | 'done' | 'failed' | 'stopped';
}
