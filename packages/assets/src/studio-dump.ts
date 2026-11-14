// Studio frame dump (export_scene.py `frames`: camera, lighting, every visible part) -> library pieces and SceneState.
// The dump is a baked snapshot of the whole workspace; here it is split the way the engine thinks about a frame:
// static zone parts (library zone chunk), actors (character asset + root + R6 joints), labels, props and effects.

import { orthonormalize, type CFrame, type Vec3 } from './cframe.ts';
import type {
  ActorState, CameraState, CharacterAsset, DecalRecord, FaceName, FxKind, FxState, GuiRecord, LabelState, LightState,
  PartRecord, PartShape, PropState, R6Part, RGB, SceneState, ZoneChunk,
} from './contract.ts';
import { R6_PARTS } from './contract.ts';
import { solveJoints } from './r6.ts';

// ---------------------------------------------------------------- raw dump types (export_scene.py DUMP)

export interface DumpPart {
  path: string; cls: string; cf: number[]; size: number[]; color: number[]; mat: string; tr: number; refl: number; cast: boolean;
  shape?: string; mesh?: string; tex?: string; msize?: number[];
  special?: { cls: string; type?: string; scale: number[]; offset: number[]; mesh?: string; tex?: string; vcolor?: number[] };
  decals?: { cls: string; face: string; tex: string; color: number[]; tr: number; su?: number; sv?: number; ou?: number; ov?: number }[];
  sa?: { color?: string; normal?: string; alpha?: string };
  gui?: { face: string; text?: string | null; fg?: number[] | null; bg?: number[] | null; font?: string | null; stroke?: [number, number[]] | null; ppu: number; light: number }[];
  char?: string;
}

export interface Dump {
  t: number;
  shot: number | string;
  camera: { cf: number[]; fov: number; vp: number[] };
  lighting: Record<string, unknown> & { sun: number[]; effects: Record<string, unknown>[] };
  chars: Record<string, { shirt?: string; pants?: string; shirtColor?: number[]; pantsColor?: number[] }>;
  parts: DumpPart[];
}

export interface ConvertOptions {
  zone: string;                       // zone id for the state and the chunk
  place: string;                      // source place path (for the chunk record)
  fps?: number;
  /** How the Studio picture became the delivered frame. 'rolled-landscape': studio_rec (camera rolled 90 degrees,
   *  transpose=2, crop 9:16 of the landscape width). 'portrait': the viewport already is the frame. */
  capture?: 'rolled-landscape' | 'portrait';
  /** Studio model name -> library character id (e.g. Lund -> dad). */
  characters?: Record<string, string>;
  /** Studio model name -> outfit id inside the character (default "1"). */
  outfits?: Record<string, string>;
}

export interface Converted {
  state: SceneState;
  zone: ZoneChunk;
  characters: CharacterAsset[];
  images: string[];                   // every image asset id the frame needs
  meshes: string[];                   // every mesh asset id the frame needs
}

// ---------------------------------------------------------------- helpers

const rgb = (c: number[] | null | undefined): RGB => (c ? [c[0], c[1], c[2]] : [255, 255, 255]);
const v3 = (v: number[]): Vec3 => [v[0], v[1], v[2]];
const cfr = (v: number[]): CFrame => orthonormalize(v as unknown as CFrame);

/** Normalise any Roblox content URL to rbxassetid://N; empty -> null. */
export function assetId(s: string | null | undefined): string | null {
  if (!s) return null;
  const m = /(?:id=|rbxassetid:\/\/)(\d+)/.exec(s);
  return m ? `rbxassetid://${m[1]}` : s.trim() || null;
}

function shapeOf(p: DumpPart): { shape: PartShape; approx?: string } {
  const sp = p.special;
  if (sp) {
    if (sp.cls === 'CylinderMesh') return { shape: 'cylinderY' };
    if (sp.cls === 'BlockMesh') return { shape: 'box' };
    if (sp.type === 'Head') return { shape: 'head' };
    if (sp.type === 'Wedge') return { shape: 'wedge' };
    if (sp.type === 'Sphere') return { shape: 'ball' };
    if (sp.type === 'Cylinder') return { shape: 'cylinder' };
    if (sp.type === 'Brick') return { shape: 'box' };
    if (sp.type === 'FileMesh' && sp.mesh) return { shape: 'mesh' };
  }
  switch (p.cls) {
    case 'WedgePart': return { shape: 'wedge' };
    case 'CornerWedgePart': return { shape: 'cornerwedge' };
    case 'TrussPart': return { shape: 'truss' };
    case 'MeshPart': return p.mesh ? { shape: 'mesh' } : { shape: 'box', approx: 'MeshPart без MeshId' };
    case 'UnionOperation': case 'IntersectOperation': case 'NegateOperation': case 'PartOperation':
      return { shape: 'box', approx: 'объединение без сетки, нарисован ящиком' };
  }
  if (p.shape === 'Ball') return { shape: 'ball' };
  if (p.shape === 'Cylinder') return { shape: 'cylinder' };
  if (p.shape === 'Wedge') return { shape: 'wedge' };
  if (p.shape === 'CornerWedge') return { shape: 'cornerwedge' };
  return { shape: 'box' };
}

function partRecord(p: DumpPart): PartRecord {
  const { shape, approx } = shapeOf(p);
  const r: PartRecord = {
    path: p.path, cls: p.cls, shape, cf: cfr(p.cf), size: v3(p.size), color: rgb(p.color), material: p.mat,
    transparency: p.tr ?? 0, reflectance: p.refl ?? 0, castShadow: p.cast !== false,
  };
  if (approx) r.approx = approx;
  const sp = p.special;
  if (shape === 'mesh') {
    if (p.cls === 'MeshPart' && p.mesh) {
      const ms = p.msize ?? p.size;
      r.mesh = { id: assetId(p.mesh)!, scale: [p.size[0] / ms[0], p.size[1] / ms[1], p.size[2] / ms[2]], offset: [0, 0, 0] };
      r.textureId = assetId(p.tex) ?? undefined;
    } else if (sp?.mesh) {
      r.mesh = { id: assetId(sp.mesh)!, scale: v3(sp.scale), offset: v3(sp.offset) };
      r.textureId = assetId(sp.tex) ?? undefined;
    }
  } else if (sp && (shape === 'head' || shape === 'wedge' || shape === 'ball' || shape === 'cylinder') && sp.cls === 'SpecialMesh') {
    // SpecialMesh primitives scale the part size by Scale
    r.size = [p.size[0] * sp.scale[0], p.size[1] * sp.scale[1], p.size[2] * sp.scale[2]];
    if (shape === 'head') r.size = [sp.scale[0], sp.scale[1], sp.scale[2]]; // head mesh: Scale in head units, part size ignored
  } else if (sp && sp.cls === 'CylinderMesh') {
    r.size = [p.size[0] * sp.scale[0], p.size[1] * sp.scale[1], p.size[2] * sp.scale[2]];
  }
  if (sp?.vcolor && sp.vcolor.some((x) => Math.abs(x - 1) > 1e-3)) r.vertexColor = v3(sp.vcolor.map((x) => Math.min(x, 1e3)));
  const decals: DecalRecord[] = [];
  for (const d of p.decals ?? []) {
    const image = assetId(d.tex);
    if (!image) continue;
    const rec: DecalRecord = { kind: d.cls === 'Texture' ? 'texture' : 'decal', face: d.face as FaceName, image, color: rgb(d.color), transparency: d.tr ?? 0 };
    if (d.cls === 'Texture') { rec.studsPerTile = [d.su ?? 2, d.sv ?? 2]; rec.offset = [d.ou ?? 0, d.ov ?? 0]; }
    decals.push(rec);
  }
  if (decals.length) r.decals = decals;
  if (p.gui?.length) r.gui = p.gui.map((g): GuiRecord => ({
    face: g.face as FaceName, text: g.text ?? null, fg: g.fg ? rgb(g.fg) : null, bg: g.bg ? rgb(g.bg) : null, font: g.font ?? null,
    stroke: g.stroke ? { px: g.stroke[0], color: rgb(g.stroke[1]) } : null, pixelsPerStud: g.ppu, lit: g.light > 0,
  }));
  return r;
}

/** Studio camera -> camera of the delivered frame. */
export function convertCamera(cam: Dump['camera'], capture: ConvertOptions['capture'] = 'rolled-landscape'): CameraState {
  const s = cfr(cam.cf);
  const [vw, vh] = cam.vp;
  if (capture === 'portrait' || vh >= vw) return { cf: s, fovY: cam.fov };
  // transpose=2 turns the picture 90 degrees counter-clockwise: delivered up = Studio right, delivered right = -Studio up.
  // Studio FieldOfView is vertical across vh; the delivered frame is vertical across vw (the crop only trims width).
  const right: Vec3 = [-s[4], -s[7], -s[10]];
  const up: Vec3 = [s[3], s[6], s[9]];
  const back: Vec3 = [s[5], s[8], s[11]];
  const cf: CFrame = [s[0], s[1], s[2], right[0], up[0], back[0], right[1], up[1], back[1], right[2], up[2], back[2]];
  const fovY = 2 * Math.atan(Math.tan((cam.fov * Math.PI) / 360) * (vw / vh)) * (180 / Math.PI);
  return { cf, fovY };
}

const num = (x: unknown, d = 0): number => (typeof x === 'number' && Number.isFinite(x) ? x : d);
const arr = (x: unknown): number[] | null => (Array.isArray(x) ? (x as number[]) : null);

export function convertLight(li: Dump['lighting']): LightState {
  const fx = li.effects ?? [];
  const sky = fx.find((e) => e.cls === 'Sky');
  const atm = fx.find((e) => e.cls === 'Atmosphere');
  const bloom = fx.find((e) => e.cls === 'BloomEffect' && e.enabled !== false);
  const ccs = fx.filter((e) => e.cls === 'ColorCorrectionEffect' && e.enabled === true && !/flash/i.test(String(e.name)));
  const flash = fx.find((e) => e.cls === 'ColorCorrectionEffect' && /flash/i.test(String(e.name)));
  const out: LightState = {
    preset: 'studio-dump',
    sunDirection: v3(li.sun),
    brightness: num(li.Brightness, 2),
    ambient: rgb(arr(li.Ambient)),
    outdoorAmbient: rgb(arr(li.OutdoorAmbient)),
    exposure: num(li.ExposureCompensation),
    envDiffuse: num(li.EnvironmentDiffuseScale),
    envSpecular: num(li.EnvironmentSpecularScale),
    shadowSoftness: num(li.ShadowSoftness, 0.2),
    clockTime: num(li.ClockTime, 14),
    colorCorrection: ccs.map((e) => ({ brightness: num(e.Brightness), contrast: num(e.Contrast), saturation: num(e.Saturation), tint: rgb(arr(e.TintColor)) })),
  };
  if (sky) {
    const id = (k: string) => assetId(sky[k] as string) ?? '';
    out.sky = { bk: id('SkyboxBk'), dn: id('SkyboxDn'), ft: id('SkyboxFt'), lf: id('SkyboxLf'), rt: id('SkyboxRt'), up: id('SkyboxUp'), sun: id('SunTextureId') };
  }
  if (atm) out.atmosphere = { density: num(atm.Density), offset: num(atm.Offset), color: rgb(arr(atm.Color)), decay: rgb(arr(atm.Decay)), glare: num(atm.Glare), haze: num(atm.Haze) };
  if (bloom) out.bloom = { intensity: num(bloom.Intensity), size: num(bloom.Size), threshold: num(bloom.Threshold) };
  if (flash && flash.enabled === true) out.flash = Math.max(0, num(flash.Brightness));
  return out;
}

function fxKind(name: string): FxKind {
  const n = name.toLowerCase();
  if (/cash|bill|money|coin/.test(n)) return 'money';
  if (/fire|flame/.test(n)) return 'fire';
  if (/smoke|dust/.test(n)) return 'smoke';
  if (/spark/.test(n)) return 'sparks';
  if (/confetti/.test(n)) return 'confetti';
  if (/shock|wave|ring/.test(n)) return 'shockwave';
  return 'flash';
}

const lastName = (path: string) => path.slice(path.lastIndexOf('.') + 1);

function r6PartOf(path: string, model: string): R6Part | null {
  const rest = path.slice(model.length + 1);
  return (R6_PARTS as readonly string[]).includes(rest) ? (rest as R6Part) : null;
}

// ---------------------------------------------------------------- main conversion

export function convertDump(d: Dump, o: ConvertOptions): Converted {
  const fps = o.fps ?? 30;
  const zoneParts: PartRecord[] = [];
  const byChar = new Map<string, DumpPart[]>();
  const labels: LabelState[] = [];
  const props: PropState[] = [];
  const fxGroups = new Map<string, PartRecord[]>();
  for (const p of d.parts) {
    if (p.char) {
      const list = byChar.get(p.char) ?? [];
      list.push(p);
      byChar.set(p.char, list);
      continue;
    }
    if (p.path.includes('.ShotFX.')) {
      const name = lastName(p.path);
      const g = p.gui?.find((x) => x.text);
      if (g && /^Tag_/.test(name)) {
        labels.push({
          id: name, text: g.text ?? '', cf: cfr(p.cf), size: v3(p.size),
          style: { font: g.font ?? 'GothamBlack', fg: rgb(g.fg), bg: rgb(g.bg), stroke: g.stroke ? { px: g.stroke[0], color: rgb(g.stroke[1]) } : undefined, pixelsPerStud: g.ppu, lit: g.light > 0 },
          faces: (p.gui ?? []).filter((x) => x.text).map((x) => x.face as 'Front' | 'Back'),
          visible: true,
        });
      } else if (/^Prop_/.test(name)) {
        props.push({ id: name, asset: 'part', cf: cfr(p.cf), part: partRecord(p), visible: true });
      } else {
        const list = fxGroups.get(name) ?? [];
        list.push(partRecord(p));
        fxGroups.set(name, list);
      }
      continue;
    }
    zoneParts.push(partRecord(p));
  }

  const characters: CharacterAsset[] = [];
  const actors: ActorState[] = [];
  for (const [model, parts] of byChar) {
    const modelName = lastName(model);
    const r6: Partial<Record<R6Part, DumpPart>> = {};
    const accessories: DumpPart[] = [];
    for (const p of parts) {
      const part = r6PartOf(p.path, model);
      if (part) r6[part] = p;
      else if (/Accessory|Handle|Hat|Hair/i.test(p.path)) accessories.push(p);
    }
    const torso = r6.Torso;
    if (!torso) continue;
    const scale = torso.size[1] / 2;
    const cfs: Partial<Record<R6Part, CFrame>> = {};
    for (const k of R6_PARTS) if (r6[k]) cfs[k] = cfr(r6[k]!.cf);
    const { root, joints } = solveJoints(cfs, scale);
    const head = r6.Head;
    const faceDecal = head?.decals?.find((x) => x.face === 'Front' && x.tex);
    const face = assetId(faceDecal?.tex) ?? 'none';
    const charId = o.characters?.[modelName] ?? modelName.toLowerCase();
    const outfitId = o.outfits?.[modelName] ?? '1';
    const clothes = d.chars[model] ?? {};
    const bodyColors = Object.fromEntries(R6_PARTS.map((k) => [k, rgb(r6[k]?.color ?? [245, 205, 48])])) as Record<R6Part, RGB>;
    const headScale: Vec3 = head?.special?.type === 'Head' ? v3(head.special.scale) : [1.25, 1.25, 1.25];
    const headCf = cfs.Head;
    const acc = headCf ? accessories.map((p) => {
      const rec = partRecord(p);
      // handle relative to the head, divided by the rig scale so the asset is stored at scale 1
      const rel = relative(headCf, rec.cf, scale);
      return {
        name: p.path.split('.').find((s) => s.startsWith('Accessory')) ?? lastName(p.path),
        attach: 'Head' as R6Part, offset: rel, size: [rec.size[0] / scale, rec.size[1] / scale, rec.size[2] / scale] as Vec3,
        mesh: rec.mesh ? { ...rec.mesh, scale: [rec.mesh.scale[0] / scale, rec.mesh.scale[1] / scale, rec.mesh.scale[2] / scale] as Vec3 } : null,
        textureId: rec.textureId ?? null, color: rec.color, material: rec.material,
      };
    }) : [];
    characters.push({
      id: charId, name: modelName, rig: 'R6', bodyColors,
      head: { kind: 'classic', scale: headScale },
      faces: face !== 'none' ? { [face]: face } : {}, defaultFace: face,
      outfits: {
        [outfitId]: {
          shirt: clothes.shirt ? { image: assetId(clothes.shirt)!, color: rgb(clothes.shirtColor) } : null,
          pants: clothes.pants ? { image: assetId(clothes.pants)!, color: rgb(clothes.pantsColor) } : null,
          tshirt: assetId(torso.decals?.find((x) => x.face === 'Front')?.tex) ?? null,
          accessories: acc,
        },
      },
    });
    // finished part CFrames as the core hands them over: exact whatever Motor6D offsets the library body uses
    actors.push({ id: modelName, character: charId, outfit: outfitId, root, scale, joints, face, visible: true, parts: cfs } as ActorState);
  }

  const fx: FxState[] = [...fxGroups].map(([name, instances], i) => ({
    id: `${name}-${i}`, kind: fxKind(name), cf: instances[0].cf, age: 0, seed: i, params: {}, instances,
  }));

  const state: SceneState = {
    version: 1, t: d.t, frame: Math.round(d.t * fps), fps, shot: String(d.shot), zone: o.zone,
    camera: convertCamera(d.camera, o.capture), actors, props, labels, fx, light: convertLight(d.lighting),
  };
  const zone: ZoneChunk = { id: o.zone, source: { place: o.place }, bounds: bounds(zoneParts), parts: zoneParts };
  const images = new Set<string>(), meshes = new Set<string>();
  const visit = (r: PartRecord) => {
    if (r.mesh) meshes.add(r.mesh.id);
    if (r.textureId) images.add(r.textureId);
    for (const dc of r.decals ?? []) images.add(dc.image);
  };
  zoneParts.forEach(visit); props.forEach((p) => p.part && visit(p.part)); fx.forEach((f) => f.instances?.forEach(visit));
  for (const ch of characters) {
    Object.values(ch.faces).forEach((x) => images.add(x));
    for (const of of Object.values(ch.outfits)) {
      if (of.shirt) images.add(of.shirt.image);
      if (of.pants) images.add(of.pants.image);
      if (of.tshirt) images.add(of.tshirt);
      for (const a of of.accessories) { if (a.mesh) meshes.add(a.mesh.id); if (a.textureId) images.add(a.textureId); }
    }
  }
  const sky = state.light.sky;
  if (sky) for (const k of ['bk', 'dn', 'ft', 'lf', 'rt', 'up'] as const) if (sky[k]) images.add(sky[k]);
  return { state, zone, characters, images: [...images].sort(), meshes: [...meshes].sort() };
}

function relative(base: CFrame, x: CFrame, scale: number): CFrame {
  // base^-1 * x with the translation divided by the rig scale
  const dx = x[0] - base[0], dy = x[1] - base[1], dz = x[2] - base[2];
  const b = base;
  const px = (b[3] * dx + b[6] * dy + b[9] * dz) / scale;
  const py = (b[4] * dx + b[7] * dy + b[10] * dz) / scale;
  const pz = (b[5] * dx + b[8] * dy + b[11] * dz) / scale;
  const r = (i: number, j: number) => b[3 + i] * x[3 + j] + b[6 + i] * x[6 + j] + b[9 + i] * x[9 + j];
  return [px, py, pz, r(0, 0), r(0, 1), r(0, 2), r(1, 0), r(1, 1), r(1, 2), r(2, 0), r(2, 1), r(2, 2)];
}

export function bounds(parts: PartRecord[]): { min: Vec3; max: Vec3 } {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) {
    const r = Math.hypot(p.size[0], p.size[1], p.size[2]) / 2;
    for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], p.cf[k] - r); mx[k] = Math.max(mx[k], p.cf[k] + r); }
  }
  if (!parts.length) return { min: [0, 0, 0], max: [0, 0, 0] };
  return { min: v3(mn), max: v3(mx) };
}
