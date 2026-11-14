// Library from the hub place file (.rbxl) without Studio: zone chunks (every visible part of Workspace, split by the
// warehouse zones), the zones' lights, the place lighting as a preset, and the cast (WH.Actors role__outfit models with
// clothing, faces by emotion from WH.Data, accessories). Images and meshes are only listed here; their pixels and
// triangles come from Studio (screen capture, glTF export) or Studio content.

import { orthonormalize, type CFrame, type Vec3 } from './cframe.ts';
import type { AccessoryAsset, CharacterAsset, DecalRecord, FaceName, GuiRecord, LightState, Outfit, PartRecord, PartShape, R6Part, RGB, ZoneChunk } from './contract.ts';
import { R6_PARTS } from './contract.ts';
import { cframeOf, type Inst, type Place } from './rbxl.ts';
import { assetId, bounds } from './studio-dump.ts';
import { embeddedUnion } from './unions.ts';

export const MATERIALS: Record<number, string> = {
  256: 'Plastic', 272: 'SmoothPlastic', 288: 'Neon', 512: 'Wood', 528: 'WoodPlanks', 784: 'Marble', 788: 'Basalt', 800: 'Slate',
  804: 'CrackedLava', 816: 'Concrete', 832: 'Granite', 836: 'Pavement', 848: 'Brick', 864: 'Pebble', 880: 'Cobblestone',
  1040: 'CorrodedMetal', 1056: 'DiamondPlate', 1072: 'Foil', 1088: 'Metal', 1280: 'Grass', 1284: 'LeafyGrass', 1296: 'Sand',
  1312: 'Fabric', 1328: 'Snow', 1344: 'Rock', 1360: 'Sandstone', 1376: 'Asphalt', 1392: 'Mud', 1536: 'Ice', 1552: 'Glacier',
  1568: 'Glass', 1584: 'ForceField', 2304: 'Cardboard', 2305: 'Carpet', 2306: 'CeramicTiles', 2307: 'ClayRoofTiles',
  2308: 'RoofShingles', 2309: 'Leather', 2310: 'Plaster', 2311: 'Rubber',
};
const FACES: FaceName[] = ['Right', 'Top', 'Back', 'Left', 'Bottom', 'Front'];
const BASEPARTS = new Set(['Part', 'MeshPart', 'WedgePart', 'CornerWedgePart', 'TrussPart', 'UnionOperation', 'IntersectOperation', 'NegateOperation', 'Seat', 'SpawnLocation', 'VehicleSeat', 'PartOperation']);

export interface LightRecord { kind: 'point' | 'spot' | 'surface'; cf: CFrame; size: Vec3; face?: FaceName; color: RGB; brightness: number; range: number; angle?: number; shadows: boolean; path: string }
export interface ZoneCam { pos: Vec3; look: Vec3; fov: number }
/** A warehouse mark of a zone (WH.Data marks, and seats as Seat_1, Seat_2, ... in their order, as catalog.json names them). */
export interface ZoneMark { pos: Vec3; yaw: number }
export interface ZoneIndexEntry { id: string; chunk: string; center: Vec3; bounds: { min: Vec3; max: Vec3 }; parts: number; ru?: string; kind?: string; light?: string; cams?: Record<string, ZoneCam>; marks?: Record<string, ZoneMark> }

type V = number[];
const num = (x: unknown, d = 0) => (typeof x === 'number' && Number.isFinite(x) ? x : d);
const c3 = (x: unknown): RGB => (Array.isArray(x) ? [Math.round(num(x[0]) * 255), Math.round(num(x[1]) * 255), Math.round(num(x[2]) * 255)] : [255, 255, 255]);
const u8 = (x: unknown): RGB => (Array.isArray(x) ? [num(x[0]), num(x[1]), num(x[2])] : [163, 162, 165]);
const v3 = (x: unknown, d: Vec3 = [1, 1, 1]): Vec3 => (Array.isArray(x) ? [num(x[0]), num(x[1]), num(x[2])] : d);

function shapeOf(x: Inst): { shape: PartShape; mesh?: Inst; approx?: string } {
  const sm = x.children.find((c) => c.cls === 'SpecialMesh' || c.cls === 'BlockMesh' || c.cls === 'CylinderMesh');
  if (sm) {
    if (sm.cls === 'CylinderMesh') return { shape: 'cylinderY', mesh: sm };
    if (sm.cls === 'BlockMesh') return { shape: 'box', mesh: sm };
    const t = num(sm.props.MeshType);
    if (t === 0) return { shape: 'head', mesh: sm };
    if (t === 2) return { shape: 'wedge', mesh: sm };
    if (t === 3) return { shape: 'ball', mesh: sm };
    if (t === 4) return { shape: 'cylinder', mesh: sm };
    if (t === 5 && sm.props.MeshId) return { shape: 'mesh', mesh: sm };
    if (t === 6) return { shape: 'box', mesh: sm };
  }
  switch (x.cls) {
    case 'WedgePart': return { shape: 'wedge' };
    case 'CornerWedgePart': return { shape: 'cornerwedge' };
    case 'TrussPart': return { shape: 'truss' };
    case 'MeshPart': return x.props.MeshId ? { shape: 'mesh' } : { shape: 'box', approx: 'MeshPart без MeshId' };
    case 'UnionOperation': case 'IntersectOperation': case 'NegateOperation': case 'PartOperation': return { shape: 'box', approx: 'union' };
  }
  const s = num(x.props.shape, 1);
  return { shape: s === 0 ? 'ball' : s === 2 ? 'cylinder' : s === 3 ? 'wedge' : s === 4 ? 'cornerwedge' : 'box' };
}

export function partFromInst(x: Inst): PartRecord | null {
  const cf0 = cframeOf(x.props.CFrame);
  const size = x.props.size ?? x.props.Size;
  if (!cf0 || !Array.isArray(size)) return null;
  const cf = orthonormalize(cf0 as unknown as CFrame);
  const { shape, mesh, approx } = shapeOf(x);
  const r: PartRecord = {
    path: x.path(), cls: x.cls, shape, cf, size: v3(size), color: u8(x.props.Color3uint8), material: MATERIALS[num(x.props.Material, 256)] ?? 'Plastic',
    transparency: num(x.props.Transparency), reflectance: num(x.props.Reflectance), castShadow: x.props.CastShadow !== false,
  };
  if (approx === 'union') {
    r.approx = `union ${x.props.AssetId ?? ''}`.trim();
    const init = v3(x.props.InitialSize, r.size);
    r.mesh = { id: unionKey(r), scale: [r.size[0] / (init[0] || 1), r.size[1] / (init[1] || 1), r.size[2] / (init[2] || 1)], offset: [0, 0, 0] };
  }
  else if (approx) r.approx = approx;
  if (shape === 'mesh') {
    if (x.cls === 'MeshPart') {
      const ms = v3(x.props.InitialSize, r.size);
      r.mesh = { id: assetId(String(x.props.MeshId))!, scale: [r.size[0] / (ms[0] || 1), r.size[1] / (ms[1] || 1), r.size[2] / (ms[2] || 1)], offset: [0, 0, 0] };
      const t = assetId(String(x.props.TextureID ?? ''));
      if (t) r.textureId = t;
    } else if (mesh) {
      r.mesh = { id: assetId(String(mesh.props.MeshId))!, scale: v3(mesh.props.Scale), offset: v3(mesh.props.Offset, [0, 0, 0]) };
      const t = assetId(String(mesh.props.TextureId ?? ''));
      if (t) r.textureId = t;
    }
  } else if (mesh && mesh.cls === 'SpecialMesh') {
    const s = v3(mesh.props.Scale);
    r.size = shape === 'head' ? s : [r.size[0] * s[0], r.size[1] * s[1], r.size[2] * s[2]];
  } else if (mesh && mesh.cls === 'CylinderMesh') {
    const s = v3(mesh.props.Scale);
    r.size = [r.size[0] * s[0], r.size[1] * s[1], r.size[2] * s[2]];
  }
  if (mesh && Array.isArray(mesh.props.VertexColor)) {
    const vc = v3(mesh.props.VertexColor);
    if (vc.some((k) => Math.abs(k - 1) > 1e-3)) r.vertexColor = vc;
  }
  const decals: DecalRecord[] = [];
  const gui: GuiRecord[] = [];
  for (const c of x.children) {
    if (c.cls === 'Decal' || c.cls === 'Texture') {
      const image = assetId(String(c.props.Texture ?? ''));
      if (!image) continue;
      const d: DecalRecord = { kind: c.cls === 'Texture' ? 'texture' : 'decal', face: FACES[num(c.props.Face, 5)] ?? 'Front', image, color: c3(c.props.Color3), transparency: num(c.props.Transparency) };
      if (c.cls === 'Texture') { d.studsPerTile = [num(c.props.StudsPerTileU, 2), num(c.props.StudsPerTileV, 2)]; d.offset = [num(c.props.OffsetStudsU), num(c.props.OffsetStudsV)]; }
      decals.push(d);
    } else if (c.cls === 'SurfaceGui' && c.props.Enabled !== false) {
      const lab = [...c.descendants()].find((k) => (k.cls === 'TextLabel' || k.cls === 'TextButton') && k.props.Visible !== false && String(k.props.Text ?? '').trim());
      const fr = [...c.descendants()].find((k) => k.cls === 'Frame' && num(k.props.BackgroundTransparency, 0) < 0.99);
      gui.push({
        face: FACES[num(c.props.Face, 5)] ?? 'Front', text: lab ? String(lab.props.Text) : null, fg: lab ? c3(lab.props.TextColor3) : null,
        bg: fr ? c3(fr.props.BackgroundColor3) : lab && num(lab.props.BackgroundTransparency, 1) < 0.99 ? c3(lab.props.BackgroundColor3) : null,
        font: null, stroke: null, pixelsPerStud: num(c.props.PixelsPerStud, 50), lit: num(c.props.LightInfluence, 1) > 0,
      });
    }
  }
  if (decals.length) r.decals = decals;
  if (gui.some((g) => g.text)) r.gui = gui.filter((g) => g.text);
  return r;
}

function lightsOf(x: Inst, cf: CFrame, size: Vec3): LightRecord[] {
  const out: LightRecord[] = [];
  for (const c of x.children) {
    if (c.props.Enabled === false) continue;
    const base = { cf, size, color: c3(c.props.Color), brightness: num(c.props.Brightness, 1), range: num(c.props.Range, 16), shadows: !!c.props.Shadows, path: c.path() };
    if (c.cls === 'PointLight') out.push({ kind: 'point', ...base });
    else if (c.cls === 'SpotLight') out.push({ kind: 'spot', ...base, face: FACES[num(c.props.Face, 5)], angle: num(c.props.Angle, 90) });
    else if (c.cls === 'SurfaceLight') out.push({ kind: 'surface', ...base, face: FACES[num(c.props.Face, 5)], angle: num(c.props.Angle, 90) });
  }
  return out;
}

function isCharacter(m: Inst | null): boolean {
  for (let x = m; x; x = x.parent) if (x.cls === 'Model' && x.children.some((c) => c.cls === 'Humanoid')) return true;
  return false;
}

/** Every face of the warehouse by key (w_..., roar, tired) -> texture id: the renderer resolves any face name with it. */
export function faceTable(data: Record<string, any>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, f] of Object.entries((data.faces ?? {}) as Record<string, { texture?: string }>)) {
    const t = f.texture ? assetId(String(f.texture).trim()) : null;
    if (t) out[k] = t;
  }
  return out;
}

/** Warehouse props (ServerStorage.WH.Props): parts relative to the model pivot, at the model's current scale. */
export interface PropAsset { id: string; parts: PartRecord[] }

function exportProps(place: Place): PropAsset[] {
  const lib = place.roots.find((r) => r.name === 'ServerStorage')?.child('WH')?.child('Props');
  const out: PropAsset[] = [];
  for (const m of lib?.children ?? []) {
    if (!/^[A-Za-z0-9_]+$/.test(m.name)) continue;
    const parts = [...m.descendants()].filter((x) => BASEPARTS.has(x.cls)).map((x) => ({ x, r: partFromInst(x) })).filter((q) => q.r && q.r.transparency < 0.999);
    if (!parts.length) continue;
    const wp = m.props.WorldPivotData;
    let pivot = cframeOf(wp as never);
    if (!pivot) { const pp = m.props.PrimaryPart; const prim = typeof pp === 'number' ? place.insts.get(pp) : null; pivot = cframeOf(prim?.props.CFrame); }
    if (!pivot) pivot = cframeOf(parts[0].x.props.CFrame);
    const P = orthonormalize(pivot as unknown as CFrame);
    out.push({ id: m.name, parts: parts.map(({ r }) => ({ ...r!, cf: relative(P, r!.cf), path: r!.path })) });
  }
  return out;
}

export interface HubExport {
  chunks: ZoneChunk[];
  lights: Record<string, LightRecord[]>;
  index: ZoneIndexEntry[];
  lighting: LightState;
  characters: CharacterAsset[];
  props: PropAsset[];
  faces: Record<string, string>;
  images: string[];
  meshes: string[];
  unions: string[];
  /** one instance per mesh id and per union asset, to clone for the Studio glTF export */
  sources: { meshes: Record<string, string>; unions: Record<string, string> };
  skipped: { characters: number; hidden: number; parked: number };
}

function whData(place: Place): Record<string, any> {
  const wh = place.roots.find((r) => r.name === 'ServerStorage')?.child('WH');
  const src = String(wh?.child('Data')?.props.Source ?? '');
  const a = src.indexOf('[==['), b = src.lastIndexOf(']==]');
  return a >= 0 && b > a ? JSON.parse(src.slice(a + 4, b)) : {};
}

export function exportHub(place: Place, o: { place: string; prefix: string; emotions?: Record<string, string> }): HubExport {
  const data = whData(place);
  const zoneCenters: [string, Vec3][] = Object.entries((data.zones ?? {}) as Record<string, { origin?: number[] }>)
    .filter(([, z]) => Array.isArray(z.origin)).map(([k, z]) => [k, v3(z.origin)]);
  const ws = place.roots.find((r) => r.name === 'Workspace');
  if (!ws) throw new Error('в файле нет Workspace');
  const chunks = new Map<string, PartRecord[]>(), lights = new Map<string, LightRecord[]>();
  const skipped = { characters: 0, hidden: 0, parked: 0 };
  const nearest = (p: number[]): string => {
    let best = 'misc', bd = 900 * 900;
    for (const [k, c] of zoneCenters) { const d = (p[0] - c[0]) ** 2 + (p[2] - c[2]) ** 2; if (d < bd) { bd = d; best = k; } }
    // the city of the hook stands around the origin (City_v003), apart from the warehouse zones
    if (best === 'misc' && Math.abs(p[0]) < 1500 && Math.abs(p[2]) < 1500) best = 'city-v003';
    return best;
  };
  for (const x of ws.descendants()) {
    if (!BASEPARTS.has(x.cls)) continue;
    if (x.ancestor('Camera') || isCharacter(x.parent)) { skipped.characters++; continue; }
    const r = partFromInst(x);
    if (!r) continue;
    if (r.cf[1] < -400) { skipped.parked++; continue; }
    const z = nearest(r.cf as unknown as number[]);
    const ls = lightsOf(x, r.cf, r.size);
    if (ls.length) lights.set(z, [...(lights.get(z) ?? []), ...ls]);
    if (r.transparency >= 0.999 && !r.decals && !r.gui) { skipped.hidden++; continue; }
    const ops = r.approx?.startsWith('union') ? embeddedUnion(x, r) : null;
    chunks.set(z, [...(chunks.get(z) ?? []), ...(ops ?? [r])]);
  }
  const outChunks: ZoneChunk[] = [], index: ZoneIndexEntry[] = [];
  for (const [z, parts] of [...chunks].sort((a, b) => a[0].localeCompare(b[0]))) {
    parts.sort((a, b) => (a.path ?? '').localeCompare(b.path ?? '') || a.cf[0] - b.cf[0] || a.cf[1] - b.cf[1] || a.cf[2] - b.cf[2]);
    const id = `${o.prefix}-${z}`;
    const bd = bounds(parts);
    outChunks.push({ id, source: { place: o.place }, bounds: bd, parts });
    const center = zoneCenters.find(([k]) => k === z)?.[1] ?? [(bd.min[0] + bd.max[0]) / 2, 0, (bd.min[2] + bd.max[2]) / 2] as Vec3;
    type RawMark = { pos: number[]; yaw?: number };
    const zd = (data.zones ?? {})[z] as { ru?: string; kind?: string; light?: string; cams?: Record<string, { pos: number[]; look: number[]; fov: number }>; marks?: Record<string, RawMark>; seats?: RawMark[] } | undefined;
    const cams = zd?.cams ? Object.fromEntries(Object.entries(zd.cams).map(([k, c]) => [k, { pos: v3(c.pos), look: v3(c.look), fov: num(c.fov, 50) }])) : undefined;
    const mark = (m: RawMark): ZoneMark => ({ pos: v3(m.pos), yaw: num(m.yaw, 0) });
    const marks = zd?.marks || zd?.seats ? Object.fromEntries([
      ...Object.entries(zd.marks ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([k, m]) => [k, mark(m)] as const),
      ...(zd.seats ?? []).map((m, i) => [`Seat_${i + 1}`, mark(m)] as const),
    ]) : undefined;
    index.push({ id: z, chunk: id, center, bounds: bd, parts: parts.length, ...(zd?.ru ? { ru: zd.ru } : {}), ...(zd?.kind ? { kind: zd.kind } : {}), ...(zd?.light ? { light: zd.light } : {}), ...(cams ? { cams } : {}), ...(marks ? { marks } : {}) });
  }
  // lighting preset from the place
  const L = place.roots.find((r) => r.name === 'Lighting')!;
  const kid = (cls: string) => L.children.find((c) => c.cls === cls);
  const sky = kid('Sky'), atm = kid('Atmosphere');
  const bloom = L.children.find((c) => c.cls === 'BloomEffect' && c.props.Enabled !== false);
  const lighting: LightState = {
    preset: `${o.prefix}-place`, sunDirection: sunDirection(String(L.props.TimeOfDay ?? '14:00:00'), num(L.props.GeographicLatitude, 41.7)),
    brightness: num(L.props.Brightness, 2), ambient: c3(L.props.Ambient), outdoorAmbient: c3(L.props.OutdoorAmbient), exposure: num(L.props.ExposureCompensation),
    envDiffuse: num(L.props.EnvironmentDiffuseScale), envSpecular: num(L.props.EnvironmentSpecularScale), shadowSoftness: num(L.props.ShadowSoftness, 0.2),
    clockTime: clock(String(L.props.TimeOfDay ?? '14:00:00')),
    colorCorrection: L.children.filter((c) => c.cls === 'ColorCorrectionEffect' && c.props.Enabled === true && !/flash/i.test(c.name))
      .map((c) => ({ brightness: num(c.props.Brightness), contrast: num(c.props.Contrast), saturation: num(c.props.Saturation), tint: c3(c.props.TintColor) })),
  };
  if (sky) {
    const id = (k: string) => assetId(String(sky.props[k] ?? '')) ?? '';
    lighting.sky = { bk: id('SkyboxBk'), dn: id('SkyboxDn'), ft: id('SkyboxFt'), lf: id('SkyboxLf'), rt: id('SkyboxRt'), up: id('SkyboxUp'), sun: id('SunTextureId') };
  }
  if (atm) lighting.atmosphere = { density: num(atm.props.Density), offset: num(atm.props.Offset), color: c3(atm.props.Color), decay: c3(atm.props.Decay), glare: num(atm.props.Glare), haze: num(atm.props.Haze) };
  if (bloom) lighting.bloom = { intensity: num(bloom.props.Intensity), size: num(bloom.props.Size), threshold: num(bloom.props.Threshold) };
  const images = new Set<string>();
  const characters = exportCast(place, data, o.emotions ?? {});
  const props = exportProps(place);
  const faces = faceTable(data);
  Object.values(faces).forEach((x) => images.add(x));
  const meshes = new Set<string>(), unions = new Set<string>();
  const sources = { meshes: {} as Record<string, string>, unions: {} as Record<string, string> };
  const visit = (r: PartRecord) => {
    if (r.mesh && !r.mesh.id.startsWith('union:')) { meshes.add(r.mesh.id); if (r.path) sources.meshes[r.mesh.id] ??= r.path; }
    if (r.textureId) images.add(r.textureId);
    for (const d of r.decals ?? []) images.add(d.image);
    if (r.approx?.startsWith('union') && r.path) { const key = unionKey(r); unions.add(key); sources.unions[key] ??= r.path; }
  };
  for (const c of outChunks) c.parts.forEach(visit);
  for (const p of props) p.parts.forEach(visit);
  for (const ch of characters) {
    Object.values(ch.faces).forEach((x) => images.add(x));
    for (const of of Object.values(ch.outfits)) {
      if (of.shirt) images.add(of.shirt.image);
      if (of.pants) images.add(of.pants.image);
      if (of.tshirt) images.add(of.tshirt);
      for (const a of of.accessories) {
        if (a.mesh) { meshes.add(a.mesh.id); const src = (a as AccessoryAsset & { source?: string }).source; if (src) sources.meshes[a.mesh.id] ??= src; }
        if (a.textureId) images.add(a.textureId);
      }
    }
  }
  if (lighting.sky) for (const k of ['bk', 'dn', 'ft', 'lf', 'rt', 'up'] as const) if (lighting.sky[k]) images.add(lighting.sky[k]);
  return {
    chunks: outChunks, lights: Object.fromEntries([...lights].map(([k, v]) => [`${o.prefix}-${k}`, v])), index, lighting, characters, props, faces,
    images: [...images].sort(), meshes: [...meshes].sort(), unions: [...unions].sort(), sources, skipped,
  };
}

/** Unions share geometry by their CSG asset; the library mesh key is that asset id, or the part path without one. */
export function unionKey(r: PartRecord): string {
  const id = /id=(\d+)/.exec(r.approx ?? '')?.[1];
  return id ? `union:${id}` : `union:${r.path}`;
}

function clock(t: string): number { const [h, m, s] = t.split(':').map(Number); return (h || 0) + (m || 0) / 60 + (s || 0) / 3600; }

/** Sun direction from TimeOfDay and GeographicLatitude: hour angle on a circle tilted by latitude with a fixed
 *  declination of 21 degrees, which reproduces Lighting:GetSunDirection() of the hub (13:48, 30 deg) within 0.03.
 *  A measured direction from a Studio dump overrides it when available. */
export function sunDirection(timeOfDay: string, latitude: number): Vec3 {
  const t = clock(timeOfDay);
  const lat = (latitude * Math.PI) / 180, dec = (21 * Math.PI) / 180;
  const ha = ((t - 12) / 24) * 2 * Math.PI;
  const x = -Math.sin(ha) * Math.cos(dec);
  const y = Math.cos(ha) * Math.cos(lat) * Math.cos(dec) + Math.sin(lat) * Math.sin(dec);
  const z = Math.cos(ha) * Math.sin(lat) * Math.cos(dec) - Math.cos(lat) * Math.sin(dec);
  const n = Math.hypot(x, y, z);
  return [x / n, y / n, z / n];
}

function exportCast(place: Place, data: Record<string, any>, emotions: Record<string, string>): CharacterAsset[] {
  const wh = place.roots.find((r) => r.name === 'ServerStorage')?.child('WH');
  const models = wh?.child('Actors')?.children ?? [];
  const faceTex = (key: string): string | null => {
    const f = data.faces?.[key];
    return f?.texture ? assetId(String(f.texture).trim()) : null;
  };
  const out: CharacterAsset[] = [];
  // the ten heroes from WH.Data.characters plus every other dressed actor of the warehouse (extras: baker, jogger, ...)
  const defs: Record<string, { name?: string; faces?: Record<string, string> }> = { ...(data.characters ?? {}) };
  for (const m of models) { const r = m.name.replace(/__[^_]+$/, ''); if (/^[A-Za-z0-9_]+$/.test(r)) defs[r] ??= { name: r }; }
  for (const [role, def] of Object.entries(defs)) {
    const outfits: Record<string, Outfit> = {};
    let body: Inst | null = null;
    for (const m of models.filter((x) => x.name.startsWith(role + '__'))) {
      const id = m.name.slice(role.length + 2);
      body ??= m;
      outfits[id] = outfitOf(m);
    }
    if (!body) continue;
    const part = (n: string) => body!.child(n);
    const bc = body.children.find((c) => c.cls === 'BodyColors');
    const color = (p: R6Part, key: string): RGB => (bc ? c3(bc.props[key]) : u8(part(p)?.props.Color3uint8));
    const bodyColors: Record<R6Part, RGB> = {
      Head: color('Head', 'HeadColor3'), Torso: color('Torso', 'TorsoColor3'), 'Left Arm': color('Left Arm', 'LeftArmColor3'),
      'Right Arm': color('Right Arm', 'RightArmColor3'), 'Left Leg': color('Left Leg', 'LeftLegColor3'), 'Right Leg': color('Right Leg', 'RightLegColor3'),
    };
    const headMesh = part('Head')?.children.find((c) => c.cls === 'SpecialMesh');
    const faces: Record<string, string> = {};
    for (const [emo, key] of Object.entries({ ...emotions, ...(def.faces ?? {}) })) { const t = faceTex(key); if (t) faces[emo] = t; }
    const own = assetId(String(part('Head')?.children.find((c) => c.cls === 'Decal')?.props.Texture ?? ''));
    const asset: CharacterAsset & { bodySizes: Record<R6Part, Vec3> } = {
      id: role, name: def.name ?? role, rig: 'R6', bodyColors,
      head: headMesh && num(headMesh.props.MeshType) === 5 && headMesh.props.MeshId
        ? { kind: 'mesh', mesh: { id: assetId(String(headMesh.props.MeshId))!, scale: v3(headMesh.props.Scale), offset: [0, 0, 0] }, textureId: assetId(String(headMesh.props.TextureId ?? '')) }
        : { kind: 'classic', scale: v3(headMesh?.props.Scale, [1.25, 1.25, 1.25]) },
      faces, defaultFace: faces.calm ? 'calm' : own ?? 'calm',
      outfits,
      bodySizes: Object.fromEntries(R6_PARTS.map((p) => [p, v3(part(p)?.props.size, p === 'Torso' ? [2, 2, 1] : p === 'Head' ? [2, 1, 1] : [1, 2, 1])])) as Record<R6Part, Vec3>,
    };
    if (own && !Object.values(faces).includes(own)) asset.faces.own = own;
    const motors = motorsOf(body);
    if (Object.keys(motors).length) (asset as CharacterAsset & { motors?: typeof motors }).motors = motors;
    out.push(asset);
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

/** C0 and C1 of the body's Motor6Ds (Root under HumanoidRootPart, the rest under Torso). */
function motorsOf(body: Inst): Partial<Record<string, { c0: CFrame; c1: CFrame }>> {
  const out: Partial<Record<string, { c0: CFrame; c1: CFrame }>> = {};
  const names: Record<string, string> = { RootJoint: 'Root', Neck: 'Neck', 'Left Shoulder': 'Left Shoulder', 'Right Shoulder': 'Right Shoulder', 'Left Hip': 'Left Hip', 'Right Hip': 'Right Hip' };
  for (const holder of [body.child('HumanoidRootPart'), body.child('Torso')]) {
    for (const m of holder?.children ?? []) {
      if (m.cls !== 'Motor6D' || !names[m.name]) continue;
      const c0 = cframeOf(m.props.C0), c1 = cframeOf(m.props.C1);
      if (c0 && c1) out[names[m.name]] = { c0: c0 as unknown as CFrame, c1: c1 as unknown as CFrame };
    }
  }
  return out;
}

function outfitOf(m: Inst): Outfit {
  const shirt = m.children.find((c) => c.cls === 'Shirt'), pants = m.children.find((c) => c.cls === 'Pants'), tee = m.children.find((c) => c.cls === 'ShirtGraphic');
  const accessories: AccessoryAsset[] = [];
  for (const acc of m.children.filter((c) => c.cls === 'Accessory' || c.cls === 'Hat')) {
    const h = acc.child('Handle');
    if (!h) continue;
    const hcf = cframeOf(h.props.CFrame);
    // attach to the body part that holds the same-named attachment
    const att = h.children.find((c) => c.cls === 'Attachment');
    let attach: R6Part = 'Head';
    if (att) for (const p of R6_PARTS) if (m.child(p)?.child(att.name)) { attach = p; break; }
    const pcf = cframeOf(m.child(attach)?.props.CFrame);
    if (!hcf || !pcf) continue;
    const rec = partFromInst(h);
    if (!rec) continue;
    const base = orthonormalize(pcf as unknown as CFrame), hc = orthonormalize(hcf as unknown as CFrame);
    accessories.push({
      name: acc.name, attach, offset: relative(base, hc), size: rec.size,
      mesh: rec.mesh ?? null, textureId: rec.textureId ?? null, color: rec.color, material: rec.material,
      source: h.path(),
    } as AccessoryAsset);
  }
  return {
    shirt: shirt ? { image: assetId(String(shirt.props.ShirtTemplate ?? ''))!, color: c3(shirt.props.Color3) } : null,
    pants: pants ? { image: assetId(String(pants.props.PantsTemplate ?? ''))!, color: c3(pants.props.Color3) } : null,
    tshirt: tee ? assetId(String(tee.props.Graphic ?? '')) : null,
    accessories,
  };
}

function relative(base: CFrame, x: CFrame): CFrame {
  const dx = x[0] - base[0], dy = x[1] - base[1], dz = x[2] - base[2], b = base;
  const r = (i: number, j: number) => b[3 + i] * x[3 + j] + b[6 + i] * x[6 + j] + b[9 + i] * x[9 + j];
  return [b[3] * dx + b[6] * dy + b[9] * dz, b[4] * dx + b[7] * dy + b[10] * dz, b[5] * dx + b[8] * dy + b[11] * dz,
    r(0, 0), r(0, 1), r(0, 2), r(1, 0), r(1, 1), r(1, 2), r(2, 0), r(2, 1), r(2, 2)];
}

export type { V };
