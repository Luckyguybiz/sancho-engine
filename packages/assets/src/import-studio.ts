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

/** Material samples (studio_assets.py materials): colour map divided by the white SmoothPlastic sample, 16 studs a tile. */
export function importMaterials(lib: string, dir: string): string[] {
  const refFile = path.join(dir, 'SmoothPlastic.png');
  if (!fs.existsSync(refFile)) throw new Error('нет образца SmoothPlastic для нормировки');
  const ref = toRgb(decodePng(fs.readFileSync(refFile)));
  const mean = [0, 0, 0];
  for (let i = 0; i < ref.data.length; i += 3) for (let c = 0; c < 3; c++) mean[c] += ref.data[i + c];
  for (let c = 0; c < 3; c++) mean[c] /= ref.data.length / 3;
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'materials.json'), 'utf8')) as { studs: number };
  const index: Record<string, { studs: number }> = {};
  fs.mkdirSync(path.join(lib, 'materials'), { recursive: true });
  for (const f of fs.readdirSync(dir)) {
    const m = /^([A-Za-z]+)\.png$/.exec(f);
    if (!m || m[1] === 'SmoothPlastic') continue;
    const img = toRgb(decodePng(fs.readFileSync(path.join(dir, f))));
    const out = new Uint8Array(img.data.length);
    for (let i = 0; i < img.data.length; i += 3) for (let c = 0; c < 3; c++) out[i + c] = Math.min(255, Math.round((img.data[i + c] / Math.max(1, mean[c])) * 255));
    fs.writeFileSync(inside(lib, `materials/${m[1]}.png`), encodePng({ width: img.width, height: img.height, channels: 3, data: out }));
    index[m[1]] = { studs: meta.studs };
  }
  fs.writeFileSync(inside(lib, 'materials/index.json'), JSON.stringify(index, null, 1) + '\n');
  return Object.keys(index);
}

if (import.meta.main) {
  const arg = (k: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : undefined; };
  const lib = arg('--lib');
  if (!lib) throw new Error('нужен --lib');
  const out: Record<string, unknown> = {};
  if (arg('--gltf')) out.gltf = importGltf(lib, arg('--gltf')!, arg('--map')!);
  if (arg('--images')) out.images = importImages(lib, arg('--images')!);
  if (arg('--materials')) out.materials = importMaterials(lib, arg('--materials')!);
  writeManifest(lib);
  console.log(JSON.stringify(out, null, 1));
}
