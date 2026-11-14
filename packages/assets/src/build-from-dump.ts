// Library from Studio frame dumps (export_scene.py output: frame-T.json files plus assets/img-*.png): zone chunk
// (union of the parts seen in all frames), character assets, SceneStates, images, meshes (Studio content and Studio
// download cache), fonts, and a manifest with SHA256. Repeatable: same inputs give byte-identical files.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { CharacterAsset, Manifest, ManifestEntry, PartRecord, SceneState, ZoneChunk } from './contract.ts';
import { studioResources } from '@sancho/platform';
import { parseMesh, type ParsedMesh } from './roblox-mesh.ts';
import { readCacheMesh } from './studio-cache.ts';
import { inside, safeId } from './safe-path.ts';
import { bounds, convertDump, type ConvertOptions, type Dump } from './studio-dump.ts';

export interface BuildOptions extends Omit<ConvertOptions, 'zone'> {
  dumpDir: string;
  out: string;              // library root
  zone: string;             // zone id (file name safe)
  stateSet: string;         // states/<stateSet>/
  /** rbxassetid -> Studio cache key, for meshes matched by bounding box. */
  meshCache?: Record<string, string>;
  fonts?: Record<string, string>; // file name in Studio content/fonts -> library name
  createdAt?: string;       // fixed for reproducible manifests
  overwriteCharacters?: boolean;
}

export interface BuildReport { states: string[]; images: { copied: string[]; missing: string[] }; meshes: { written: string[]; missing: string[] }; zoneParts: number; manifest: string }

const json = (x: unknown) => JSON.stringify(x, null, 1) + '\n';

function writeIfChanged(file: string, data: string | Uint8Array): void {
  if (path.basename(file).startsWith('..')) throw new Error(`недопустимое имя файла ${file}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const buf = typeof data === 'string' ? Buffer.from(data) : Buffer.from(data);
  if (fs.existsSync(file) && fs.readFileSync(file).equals(buf)) return;
  fs.writeFileSync(file, buf);
}

import { libraryKey as numericKey } from './keys.ts';
export { numericKey };

function meshJson(id: string, m: ParsedMesh): string {
  const r = (a: Float32Array | null) => (a ? Array.from(a, (x) => Math.round(x * 1e5) / 1e5) : null);
  return JSON.stringify({ id, version: m.version, min: m.min, max: m.max, positions: r(m.positions), normals: r(m.normals), uvs: r(m.uvs), indices: Array.from(m.indices) });
}

const partKey = (p: PartRecord) => `${p.path}|${p.cf.slice(0, 3).map((x) => x.toFixed(3)).join(',')}`;

export async function buildFromDumps(o: BuildOptions): Promise<BuildReport> {
  const files = fs.readdirSync(o.dumpDir).filter((f) => /^frame-[\d.]+\.json$/.test(f)).sort((a, b) => parseFloat(a.slice(6)) - parseFloat(b.slice(6)));
  if (!files.length) throw new Error(`в ${o.dumpDir} нет frame-*.json`);
  const zoneParts = new Map<string, PartRecord>();
  const characters = new Map<string, CharacterAsset>();
  const images = new Set<string>(), meshes = new Set<string>();
  const states: string[] = [];
  const entries: ManifestEntry[] = [];
  const add = (rel: string, kind: ManifestEntry['kind'], source?: string, how?: string) => {
    const buf = fs.readFileSync(path.join(o.out, rel));
    entries.push({ path: rel, sha256: createHash('sha256').update(buf).digest('hex'), bytes: buf.length, kind, ...(source ? { source } : {}), ...(how ? { how } : {}) });
  };
  for (const f of files) {
    const d = JSON.parse(fs.readFileSync(path.join(o.dumpDir, f), 'utf8')) as Dump;
    const c = convertDump(d, { ...o, zone: o.zone });
    for (const p of c.zone.parts) zoneParts.set(partKey(p), p);
    for (const ch of c.characters) {
      const prev = characters.get(ch.id);
      if (prev) Object.assign(prev.faces, ch.faces); else characters.set(ch.id, ch);
    }
    c.images.forEach((x) => images.add(x));
    c.meshes.forEach((x) => meshes.add(x));
    const rel = `states/${safeId(o.stateSet, 'набора')}/${f.replace(/^frame-/, 'state-')}`;
    writeIfChanged(inside(o.out, rel), json(c.state satisfies SceneState));
    states.push(rel);
    add(rel, 'state', path.join(o.dumpDir, f), 'dump');
  }
  const parts = [...zoneParts.values()].sort((a, b) => (a.path ?? '').localeCompare(b.path ?? '') || a.cf[0] - b.cf[0] || a.cf[1] - b.cf[1] || a.cf[2] - b.cf[2]);
  const zone: ZoneChunk = { id: o.zone, source: { place: o.place, dump: o.dumpDir }, bounds: bounds(parts), parts };
  const zoneRel = `zones/${safeId(o.zone, 'зоны')}.json`;
  writeIfChanged(path.join(o.out, zoneRel), JSON.stringify(zone));
  add(zoneRel, 'zone', o.place, 'dump');
  for (const ch of characters.values()) {
    const rel = `characters/${safeId(ch.id, 'персонажа')}.json`;
    if (fs.existsSync(path.join(o.out, rel)) && !o.overwriteCharacters) continue; // the hub export is the fuller record
    writeIfChanged(path.join(o.out, rel), json(ch));
    add(rel, 'character', undefined, 'dump');
  }
  // images exported by export_scene.py (EditableImage) or capture_images.py (screen capture)
  const copied: string[] = [], missingImg: string[] = [];
  for (const id of [...images].sort()) {
    const key = numericKey(id);
    const src = path.join(o.dumpDir, 'assets', `img-${key}.png`);
    const rel = `images/${key}.png`;
    if (!fs.existsSync(src)) { missingImg.push(id); continue; }
    writeIfChanged(path.join(o.out, rel), fs.readFileSync(src));
    add(rel, 'image', id, 'studio');
    copied.push(id);
  }
  // meshes: classic head from Studio content, the rest from the Studio download cache by a known key
  const written: string[] = [], missingMesh: string[] = [];
  const res = studioResources();
  const wanted = ['rbxasset://avatar/heads/head.mesh', ...[...meshes].sort()];
  for (const id of wanted) {
    const rel = `meshes/${numericKey(id)}.json`;
    try {
      let m: ParsedMesh;
      let how: string;
      if (id.startsWith('rbxasset://')) {
        if (!res) throw new Error('нет папки Studio');
        m = await parseMesh(fs.readFileSync(path.join(res, 'content', id.slice('rbxasset://'.length))));
        how = 'studio-content';
      } else if (o.meshCache?.[id]) {
        m = await readCacheMesh(o.meshCache[id]);
        how = `studio-cache:${o.meshCache[id]}`;
      } else throw new Error('нет ключа кэша');
      writeIfChanged(path.join(o.out, rel), meshJson(id, m));
      add(rel, 'mesh', id, how);
      written.push(id);
    } catch {
      missingMesh.push(id);
    }
  }
  for (const [file, name] of Object.entries(o.fonts ?? {})) {
    if (!res) break;
    const src = path.join(res, 'content', 'fonts', file);
    if (!fs.existsSync(src)) continue;
    const rel = `fonts/${name}`;
    writeIfChanged(path.join(o.out, rel), fs.readFileSync(src));
    add(rel, 'font', `rbxasset://fonts/${file}`, 'studio-content');
  }
  const manifest: Manifest = { version: 1, created: o.createdAt ?? '2026-11-13T00:00:00Z', entries: entries.sort((a, b) => a.path.localeCompare(b.path)) };
  const mrel = 'manifest.json';
  writeIfChanged(path.join(o.out, mrel), json(manifest));
  return { states, images: { copied, missing: missingImg }, meshes: { written, missing: missingMesh }, zoneParts: parts.length, manifest: mrel };
}
