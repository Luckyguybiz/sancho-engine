// Library manifest from what is on disk: every file except manifest.json, with SHA256 and size; source and export
// method survive from the previous manifest for files that did not change. Run after any library build.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Manifest, ManifestEntry } from './contract.ts';

const KIND: Record<string, ManifestEntry['kind']> = { zones: 'zone', characters: 'character', images: 'image', meshes: 'mesh', fonts: 'font', states: 'state', lighting: 'zone', props: 'prop', luts: 'lut', poses: 'data', cast: 'data', warehouse: 'data', catalog: 'data', audio: 'audio', refs: 'data' };

export function writeManifest(lib: string, extra: Record<string, { source?: string; how?: string }> = {}, created = '2026-11-13T00:00:00Z'): Manifest {
  const prev = new Map<string, ManifestEntry>();
  const mf = path.join(lib, 'manifest.json');
  if (fs.existsSync(mf)) for (const e of (JSON.parse(fs.readFileSync(mf, 'utf8')) as Manifest).entries) prev.set(e.path, e);
  const entries: ManifestEntry[] = [];
  const walk = (dir: string) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(dir, f.name);
      const rel = path.relative(lib, p).split(path.sep).join('/');
      if (f.isDirectory()) { walk(p); continue; }
      if (rel === 'manifest.json' || f.name.startsWith('.') || /\.part-\d+/.test(f.name)) continue;
      const buf = fs.readFileSync(p);
      const sha256 = createHash('sha256').update(buf).digest('hex');
      const old = prev.get(rel);
      const meta = extra[rel] ?? (old && old.sha256 === sha256 ? { source: old.source, how: old.how } : {});
      entries.push({ path: rel, sha256, bytes: buf.length, kind: KIND[rel.split('/')[0]] ?? 'zone', ...(meta.source ? { source: meta.source } : {}), ...(meta.how ? { how: meta.how } : {}) });
    }
  };
  walk(lib);
  // meshes/index.json: stems of every library mesh, so the renderer knows what exists without a request per mesh
  const md = path.join(lib, 'meshes');
  if (fs.existsSync(md)) {
    const stems = fs.readdirSync(md).filter((f) => f.endsWith('.json') && f !== 'index.json' && f !== 'unavailable.json').map((f) => f.slice(0, -5)).sort();
    const body = JSON.stringify(stems);
    const idx = path.join(md, 'index.json');
    if (!fs.existsSync(idx) || fs.readFileSync(idx, 'utf8') !== body) {
      fs.writeFileSync(idx, body);
      return writeManifest(lib, extra, created);
    }
  }
  const m: Manifest = { version: 1, created, entries };
  fs.writeFileSync(mf, JSON.stringify(m, null, 1) + '\n');
  return m;
}

if (import.meta.main) {
  const m = writeManifest(process.argv[2]);
  console.log(`${m.entries.length} файлов, ${(m.entries.reduce((s, e) => s + e.bytes, 0) / 1e6).toFixed(1)} МБ`);
}
