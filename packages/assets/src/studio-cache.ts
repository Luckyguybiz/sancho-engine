// Meshes from Roblox Studio's own download cache, read-only. The cache keys bodies by CDN hash, not by asset id, so a
// mesh is matched to its asset by shape (bounding box from MeshPart.MeshSize) and by when Studio last touched it.

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { meshBody, parseMesh, type ParsedMesh } from './roblox-mesh.ts';
import { robloxStorage } from './platform.ts';

export interface CacheMesh { key: string; atime: number; version: string; verts: number; tris: number; size: [number, number, number]; min: [number, number, number] }

function rows(): { key: string; atime: number; body: Buffer }[] {
  const st = robloxStorage();
  if (!st || !fs.existsSync(st.db)) return [];
  const db = new DatabaseSync(st.db, { readOnly: true });
  const out: { key: string; atime: number; body: Buffer }[] = [];
  try {
    const dirs = fs.existsSync(st.dir) ? fs.readdirSync(st.dir) : [];
    for (const r of db.prepare('select hex(id) as id, content, atime from files').all() as { id: string; content: Uint8Array | null; atime: number }[]) {
      let buf: Buffer | null = r.content ? Buffer.from(r.content) : null;
      if (!buf) {
        const f = dirs.map((d) => path.join(st.dir, d, r.id.toLowerCase())).find((p) => fs.existsSync(p));
        if (f) buf = fs.readFileSync(f);
      }
      const body = buf && meshBody(buf);
      if (body) out.push({ key: r.id.toLowerCase(), atime: r.atime, body });
    }
  } finally {
    db.close();
  }
  return out;
}

export async function listCacheMeshes(since = 0): Promise<CacheMesh[]> {
  const res: CacheMesh[] = [];
  for (const r of rows()) {
    if (r.atime < since) continue;
    try {
      const m = await parseMesh(r.body);
      res.push({ key: r.key, atime: r.atime, version: m.version, verts: m.positions.length / 3, tris: m.indices.length / 3,
        size: [m.max[0] - m.min[0], m.max[1] - m.min[1], m.max[2] - m.min[2]], min: m.min });
    } catch { /* not a mesh we read */ }
  }
  return res.sort((a, b) => b.atime - a.atime);
}

export async function readCacheMesh(key: string): Promise<ParsedMesh> {
  const r = rows().find((x) => x.key === key.toLowerCase());
  if (!r) throw new Error(`в кэше Studio нет ${key}`);
  return parseMesh(r.body);
}

/** Best cache entry for a mesh whose MeshSize is known (tolerance in studs). */
export function matchBySize(list: CacheMesh[], size: [number, number, number], tol = 0.01): CacheMesh[] {
  return list.filter((m) => m.size.every((s, k) => Math.abs(s - size[k]) <= tol * Math.max(1, size[k])));
}
