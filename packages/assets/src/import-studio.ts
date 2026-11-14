// Bring the Studio session results into the library: meshes from the glTF export (clones at the origin named SX_<n>,
// map file from studio_assets.py) normalised to Roblox mesh units with the scale the library records use, their
// embedded textures, and the captured images.
//
//   node packages/assets/src/import-studio.ts --lib LIB [--gltf DIR/hub-export.glb --map DIR/hub-export-map.json] [--images DIR] [--materials DIR]

import fs from 'node:fs';
import path from 'node:path';
import type { CharacterAsset, MeshUse, ZoneChunk } from './contract.ts';
import { parseGlb } from './gltf.ts';
import { decodePng, encodePng, toRgb } from './png.ts';
import { libraryKey } from './keys.ts';
import { writeManifest } from './manifest.ts';
import { inside } from './safe-path.ts';
import { listCacheMeshes, readCacheMesh } from './studio-cache.ts';
import { applySeparated, cachedUnions, expandUnions, unionBuilds, useUnionBuilds, type SeparatedUnion, type UnionTree } from './unions.ts';

interface MapItem { name: string; key: string; path: string; size?: number[]; meshSize?: number[]; cls?: string }

/** How a library record uses each mesh: scale and offset, and the texture it carries. */
export function meshUses(lib: string): Map<string, { use: MeshUse; textureId: string | null }> {
  const uses = new Map<string, { use: MeshUse; textureId: string | null }>();
  const zd = path.join(lib, 'zones');
  for (const f of fs.existsSync(zd) ? fs.readdirSync(zd) : []) {
    if (!f.endsWith('.json') || f.endsWith('.lights.json') || f.startsWith('index')) continue;
    const z = JSON.parse(fs.readFileSync(path.join(zd, f), 'utf8')) as ZoneChunk;
    for (const p of z.parts ?? []) if (p.mesh && !uses.has(p.mesh.id)) uses.set(p.mesh.id, { use: p.mesh, textureId: p.textureId ?? null });
  }
  const cd = path.join(lib, 'characters');
  for (const f of fs.existsSync(cd) ? fs.readdirSync(cd) : []) {
    const c = JSON.parse(fs.readFileSync(path.join(cd, f), 'utf8')) as CharacterAsset;
    for (const o of Object.values(c.outfits)) for (const a of o.accessories) if (a.mesh && !uses.has(a.mesh.id)) uses.set(a.mesh.id, { use: a.mesh, textureId: a.textureId });
  }
  return uses;
}

export function importGltf(lib: string, glbFile: string, mapFile: string): { meshes: number; textures: number; units: number; skipped: string[] } {
  const map = JSON.parse(fs.readFileSync(mapFile, 'utf8')) as { items: Record<string, MapItem> };
  const nodes = parseGlb(fs.readFileSync(glbFile));
  const uses = meshUses(lib);
  const byName = new Map<string, typeof nodes>();
  for (const n of nodes) {
    const sx = n.path.find((p) => /^SX_\d+$/.test(p));
    if (sx) byName.set(sx, [...(byName.get(sx) ?? []), n]);
  }
  // export units: exported extent over the clone's Size (Studio may write metres)
  const ratios: number[] = [];
  for (const [name, ns] of byName) {
    const it = map.items[name];
    if (!it?.size || it.cls !== 'Part') continue;
    const ext = extent(ns.flatMap((n) => n.primitives.map((p) => p.positions)));
    for (let k = 0; k < 3; k++) if (it.size[k] > 0.5 && ext[k] > 1e-4) ratios.push(ext[k] / it.size[k]);
  }
  ratios.sort((a, b) => a - b);
  const units = ratios.length ? ratios[Math.floor(ratios.length / 2)] : 1;
  let meshes = 0, textures = 0;
  const skipped: string[] = [];
  fs.mkdirSync(path.join(lib, 'meshes'), { recursive: true });
  for (const [name, ns] of byName) {
    const it = map.items[name];
    const u = uses.get(it?.key);
    if (!it || !u) { skipped.push(name); continue; }
    const prims = ns.flatMap((n) => n.primitives);
    const nv = prims.reduce((s, p) => s + p.positions.length / 3, 0);
    const positions = new Float32Array(nv * 3), normals = new Float32Array(nv * 3), uvs = new Float32Array(nv * 2);
    const indices: number[] = [];
    let o = 0;
    const [sx, sy, sz] = u.use.scale, [ox, oy, oz] = u.use.offset;
    for (const p of prims) {
      const n = p.positions.length / 3;
      for (let k = 0; k < n; k++) {
        positions[(o + k) * 3] = (p.positions[k * 3] / units - ox) / (sx || 1);
        positions[(o + k) * 3 + 1] = (p.positions[k * 3 + 1] / units - oy) / (sy || 1);
        positions[(o + k) * 3 + 2] = (p.positions[k * 3 + 2] / units - oz) / (sz || 1);
        if (p.normals) for (let c = 0; c < 3; c++) normals[(o + k) * 3 + c] = p.normals[k * 3 + c];
        // glTF UVs have v down like Roblox meshes; the browser loader flips v for both
        if (p.uvs) { uvs[(o + k) * 2] = p.uvs[k * 2]; uvs[(o + k) * 2 + 1] = p.uvs[k * 2 + 1]; }
      }
      for (const i of p.indices) indices.push(i + o);
      o += n;
      if (p.image && u.textureId) {
        const ext = p.image.mime.includes('jpeg') ? 'jpg' : 'png';
        const f = inside(lib, `images/${libraryKey(u.textureId)}.${ext}`);
        if (!fs.existsSync(f.replace(/\.jpg$/, '.png'))) { fs.writeFileSync(f, p.image.data); textures++; }
      }
    }
    const r = (a: Float32Array) => Array.from(a, (x) => Math.round(x * 1e5) / 1e5);
    fs.writeFileSync(inside(lib, `meshes/${libraryKey(it.key)}.json`), JSON.stringify({ id: it.key, source: 'studio-gltf', positions: r(positions), normals: prims.every((p) => p.normals) ? r(normals) : null, uvs: prims.every((p) => p.uvs) ? r(uvs) : null, indices }));
    meshes++;
  }
  return { meshes, textures, units, skipped };
}

function extent(arrs: Float32Array[]): number[] {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const a of arrs) for (let k = 0; k < a.length; k += 3) for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], a[k + c]); mx[c] = Math.max(mx[c], a[k + c]); }
  return mx.map((x, c) => x - mn[c]);
}

export function importImages(lib: string, dir: string): number {
  let n = 0;
  fs.mkdirSync(path.join(lib, 'images'), { recursive: true });
  for (const f of fs.readdirSync(dir)) {
    if (!/^[A-Za-z0-9_.-]+\.png$/.test(f)) continue;
    const dest = inside(lib, `images/${libraryKey(f.slice(0, -4))}.png`);
    const src = fs.readFileSync(path.join(dir, f));
    if (fs.existsSync(dest) && fs.readFileSync(dest).equals(src)) continue;
    fs.writeFileSync(dest, src);
    n++;
  }
  return n;
}

/** Meshes by MeshSize (studio_assets.py meshsizes): the Studio cache entry with the same bounding box is the asset. */
export async function importCacheMeshes(lib: string, sizesFile: string): Promise<{ written: number; ambiguous: string[]; missing: string[] }> {
  const sizes = JSON.parse(fs.readFileSync(sizesFile, 'utf8')) as Record<string, number[] | string>;
  const cache = await listCacheMeshes(0);
  const missing: string[] = [], ambiguous: string[] = [];
  let written = 0;
  fs.mkdirSync(path.join(lib, 'meshes'), { recursive: true });
  for (const [id, s] of Object.entries(sizes)) {
    if (!Array.isArray(s) || id.startsWith('union:')) { if (!id.startsWith('union:')) missing.push(id); continue; }
    const tol = (a: number, b: number) => Math.abs(a - b) <= 1e-3 * Math.max(1, Math.abs(b));
    const hits = cache.filter((m) => m.size.every((v, k) => tol(v, s[k])));
    if (!hits.length) { missing.push(id); continue; }
    // the same mesh is often cached twice (versions 4 and 7): prefer the newest format, then the most triangles
    const keys = new Set(hits.map((h) => `${h.verts}|${h.tris}`));
    if (keys.size > 1) ambiguous.push(id);
    // plain formats (2.x to 5.x) keep the LOD order; prefer them over Draco (6.x, 7.x) copies of the same mesh
    const rank = (v: string) => (parseFloat(v) < 6 ? 1 : 0);
    const best = hits.sort((a, b) => (rank(b.version) - rank(a.version)) || (b.tris - a.tris))[0];
    const m = await readCacheMesh(best.key);
    const r = (a: Float32Array | null) => (a ? Array.from(a, (x) => Math.round(x * 1e5) / 1e5) : null);
    fs.writeFileSync(inside(lib, `meshes/${libraryKey(id)}.json`), JSON.stringify({ id, source: `studio-cache:${best.key}`, version: m.version, min: m.min, max: m.max, positions: r(m.positions), normals: r(m.normals), uvs: r(m.uvs), indices: Array.from(m.indices) }));
    written++;
  }
  // meshes Roblox itself fails to load (deleted or blocked assets): Studio draws nothing there, nor does the renderer
  const unavailable = Object.entries(sizes).filter(([id, s]) => !id.startsWith('union:') && typeof s === 'string' && /Failed to load mesh asset/i.test(s)).map(([id]) => id).sort();
  fs.writeFileSync(inside(lib, 'meshes/unavailable.json'), JSON.stringify(unavailable));
  return { written, ambiguous, missing: missing.filter((m) => !unavailable.includes(m)) };
}

/** A tile that repeats without a seam: the sample blended with itself shifted by half a tile, the shifted copy taking
 *  over towards the edges (it is continuous across the wrap there) and the sample itself in the middle. A capture of
 *  a fixed number of studs is not one period of every Roblox material (grass: the edges of an 8-stud capture differed
 *  as much as two far columns), so without this a tiled floor shows lines. */
export function makeSeamless(data: Uint8Array, W: number, H: number): Uint8Array {
  const out = new Uint8Array(data.length);
  const f = (t: number) => Math.sin(Math.PI * t);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const w = f((x + 0.5) / W) * f((y + 0.5) / H);
    const si = (((y + H / 2) % H) * W + ((x + W / 2) % W)) * 3, di = (y * W + x) * 3;
    for (let c = 0; c < 3; c++) out[di + c] = Math.round(w * data[di + c] + (1 - w) * data[si + c]);
  }
  return out;
}

/** Material samples (studio_assets.py materials): colour map divided by the white SmoothPlastic sample, `studs` studs a
 *  tile (materials.json); a capture under 16 studs is made seamless. The index keeps the materials not in this capture. */
export function importMaterials(lib: string, dir: string): string[] {
  const refFile = path.join(dir, 'SmoothPlastic.png');
  if (!fs.existsSync(refFile)) throw new Error('нет образца SmoothPlastic для нормировки');
  const ref = toRgb(decodePng(fs.readFileSync(refFile)));
  const mean = [0, 0, 0];
  for (let i = 0; i < ref.data.length; i += 3) for (let c = 0; c < 3; c++) mean[c] += ref.data[i + c];
  for (let c = 0; c < 3; c++) mean[c] /= ref.data.length / 3;
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'materials.json'), 'utf8')) as { studs: number };
  const indexFile = path.join(lib, 'materials', 'index.json');
  const index: Record<string, { studs: number }> = fs.existsSync(indexFile) ? JSON.parse(fs.readFileSync(indexFile, 'utf8')) as Record<string, { studs: number }> : {};
  const taken: string[] = [];
  fs.mkdirSync(path.join(lib, 'materials'), { recursive: true });
  for (const f of fs.readdirSync(dir)) {
    const m = /^([A-Za-z]+)\.png$/.exec(f);
    if (!m || m[1] === 'SmoothPlastic') continue;
    const img = toRgb(decodePng(fs.readFileSync(path.join(dir, f))));
    // the top-view sample comes with brick courses along the image height; turn it a quarter so that walls (side
    // projections, image x horizontal) get horizontal courses like Studio
    const W = img.width, H = img.height, out = new Uint8Array(img.data.length);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const si = (x * W + (W - 1 - y)) * 3, di = (y * W + x) * 3;
      for (let c = 0; c < 3; c++) out[di + c] = Math.min(255, Math.round((img.data[si + c] / Math.max(1, mean[c])) * 255));
    }
    const data = meta.studs < 16 ? makeSeamless(out, W, H) : out;
    fs.writeFileSync(inside(lib, `materials/${m[1]}.png`), encodePng({ width: img.width, height: img.height, channels: 3, data }));
    index[m[1]] = { studs: meta.studs };
    taken.push(m[1]);
  }
  fs.writeFileSync(inside(lib, 'materials/index.json'), JSON.stringify(Object.fromEntries(Object.entries(index).sort(([a], [b]) => a.localeCompare(b))), null, 1) + '\n');
  return taken;
}

if (import.meta.main) {
  const arg = (k: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : undefined; };
  const lib = arg('--lib');
  if (!lib) throw new Error('нужен --lib');
  const out: Record<string, unknown> = {};
  if (arg('--gltf')) out.gltf = importGltf(lib, arg('--gltf')!, arg('--map')!);
  if (arg('--images')) out.images = importImages(lib, arg('--images')!);
  if (arg('--materials')) out.materials = importMaterials(lib, arg('--materials')!);
  if (arg('--meshsizes')) out.meshes = await importCacheMeshes(lib, arg('--meshsizes')!);
  if (process.argv.includes('--unions')) {
    const defs = cachedUnions();
    const res: Record<string, unknown> = { cached: defs.length };
    const zd = path.join(lib, 'zones');
    for (const f of fs.readdirSync(zd)) {
      if (!/^hub-v003-[a-z0-9_-]+\.json$/.test(f) || f.endsWith('.lights.json') || f === 'hub-v003-hook.json') continue;
      const z = JSON.parse(fs.readFileSync(path.join(zd, f), 'utf8')) as ZoneChunk;
      const r = expandUnions(z, defs);
      if (r.replaced) fs.writeFileSync(path.join(zd, f), JSON.stringify(z));
      res[f] = r;
    }
    out.unions = res;
  }
  if (arg('--separated')) {
    // unions separated in Studio (studio_assets.py separate): zone chunks by position, props by size
    const seps = JSON.parse(fs.readFileSync(arg('--separated')!, 'utf8')) as SeparatedUnion[];
    const res: Record<string, unknown> = {};
    const zd = path.join(lib, 'zones');
    for (const f of fs.readdirSync(zd)) {
      if (!/^hub-v003-[a-z0-9_-]+\.json$/.test(f) || f.endsWith('.lights.json')) continue;
      const z = JSON.parse(fs.readFileSync(path.join(zd, f), 'utf8')) as ZoneChunk;
      const r = applySeparated(z.parts, seps, 'position');
      if (r.replaced) { z.parts = r.parts; fs.writeFileSync(path.join(zd, f), JSON.stringify(z)); }
      res[f] = { replaced: r.replaced, left: r.left };
    }
    const pd = path.join(lib, 'props');
    for (const f of fs.existsSync(pd) ? fs.readdirSync(pd).filter((x) => x.endsWith('.json')) : []) {
      const d = JSON.parse(fs.readFileSync(path.join(pd, f), 'utf8')) as { parts: ZoneChunk['parts'] };
      const r = applySeparated(d.parts, seps, 'size');
      if (r.replaced) { d.parts = r.parts; fs.writeFileSync(path.join(pd, f), JSON.stringify(d)); }
      if (r.replaced || r.left) res[`props/${f}`] = { replaced: r.replaced, left: r.left };
    }
    out.separated = res;
  }
  if (arg('--csg')) {
    // CSG trees of unions from Studio: evaluated here into meshes with the colour of every operand (holes cut)
    const trees = JSON.parse(fs.readFileSync(arg('--csg')!, 'utf8')) as UnionTree[];
    const made = unionBuilds(trees);
    const r6 = (a: number[]) => a.map((v) => Math.round(v * 1e4) / 1e4);
    let meshes = 0, tris = 0;
    for (const b of made) for (const pc of b.pieces) {
      if (!pc.mesh) continue;
      const m = pc.mesh, p = m.positions;
      const min = [0, 1, 2].map((k) => Math.min(...p.filter((_, i) => i % 3 === k))), max = [0, 1, 2].map((k) => Math.max(...p.filter((_, i) => i % 3 === k)));
      fs.writeFileSync(inside(lib, `meshes/${libraryKey(m.id)}.json`), JSON.stringify({ id: m.id, source: 'studio-csg', min, max, positions: r6(p), normals: r6(m.normals), uvs: null, colors: m.colors ? r6(m.colors) : null, indices: m.indices }));
      meshes++; tris += m.indices.length / 3;
    }
    const res: Record<string, unknown> = { trees: trees.length, unions: made.length, meshes, tris };
    const zd = path.join(lib, 'zones');
    for (const f of fs.readdirSync(zd)) {
      if (!/^hub-v003-[a-z0-9_-]+\.json$/.test(f) || f.endsWith('.lights.json')) continue;
      const z = JSON.parse(fs.readFileSync(path.join(zd, f), 'utf8')) as ZoneChunk;
      const r = useUnionBuilds(z.parts, made, 'position');
      if (r.replaced) { z.parts = r.parts; fs.writeFileSync(path.join(zd, f), JSON.stringify(z)); res[f] = r.replaced; }
    }
    const pd = path.join(lib, 'props');
    for (const f of fs.existsSync(pd) ? fs.readdirSync(pd).filter((x) => x.endsWith('.json')) : []) {
      const d = JSON.parse(fs.readFileSync(path.join(pd, f), 'utf8')) as { parts: ZoneChunk['parts'] };
      const r = useUnionBuilds(d.parts, made, 'size');
      if (r.replaced) { d.parts = r.parts; fs.writeFileSync(path.join(pd, f), JSON.stringify(d)); res[`props/${f}`] = r.replaced; }
    }
    out.csg = res;
  }
  if (arg('--accepted')) {
    // approximations accepted by name with a reason (packages/assets/accepted-approximations.json): drawn as boxes,
    // not a gap; anything else that is approximate stays a gap
    const items = (JSON.parse(fs.readFileSync(arg('--accepted')!, 'utf8')) as { items: { path: string; reason: string }[] }).items;
    const why = new Map(items.map((x) => [x.path, x.reason]));
    const res: Record<string, number> = {};
    const zd = path.join(lib, 'zones');
    for (const f of fs.readdirSync(zd)) {
      if (!/^hub-v003-[a-z0-9_-]+\.json$/.test(f) || f.endsWith('.lights.json')) continue;
      const z = JSON.parse(fs.readFileSync(path.join(zd, f), 'utf8')) as ZoneChunk;
      let n = 0;
      for (const p of z.parts) if (p.path && why.has(p.path) && p.approx && !p.approx.startsWith('accepted') && p.approx !== 'union operand') { p.approx = `accepted: ${why.get(p.path)}`; n++; }
      if (n) { fs.writeFileSync(path.join(zd, f), JSON.stringify(z)); res[f] = n; }
    }
    out.accepted = res;
  }
  writeManifest(lib);
  console.log(JSON.stringify(out, null, 1));
}
