// The library against the warehouse catalog (library/warehouse/catalog.json): every zone with its cameras and marks
// (seats as Seat_1, Seat_2, ...), every role with its outfits and emotion faces, every face of the catalog with its
// image, every prop with its meshes. A gap is an error of the library build (DEFECTS D4, requirement 4.2), never a
// stand-in at render time. Poses live in the engine's pose library, not here: pass their ids to check them too.

import fs from 'node:fs';
import path from 'node:path';
import { libraryKey } from './keys.ts';

export interface WarehouseCatalog {
  zones: { id: string; cameras?: { id: string }[]; marks?: { id: string }[] }[];
  roles: { id: string; outfits?: string[]; faces?: Record<string, string> }[];
  outfits?: { id: string; role: string }[];
  faces: { id: string }[];
  poses?: { id: string }[];
  props: { id: string }[];
}

interface ZoneEntry { id: string; chunk: string; cams?: Record<string, unknown>; marks?: Record<string, unknown> }
interface MeshUse { id: string }
interface Part { mesh?: MeshUse; textureId?: string | null }
interface Character { outfits: Record<string, unknown>; faces: Record<string, string> }

const readJson = <T>(p: string): T => JSON.parse(fs.readFileSync(p, 'utf8')) as T;

/** Problems of the library against the catalog, one line each with 4.2; empty when everything is there. */
export function checkLibrary(lib: string, cat: WarehouseCatalog, o: { poses?: Iterable<string> } = {}): string[] {
  const out: string[] = [];
  const miss = (what: string) => out.push(`4.2: ${what}`);
  const exists = (rel: string) => fs.existsSync(path.join(lib, rel));
  const index = exists('library.json') ? readJson<{ zoneIndex?: string }>(path.join(lib, 'library.json')) : null;
  const zones = index?.zoneIndex && exists(index.zoneIndex) ? readJson<ZoneEntry[]>(path.join(lib, index.zoneIndex)) : null;
  if (!zones && cat.zones.length) miss(index ? `нет индекса зон ${index.zoneIndex ?? '(library.json без zoneIndex)'}` : 'нет library.json');
  for (const z of cat.zones) {
    const e = zones?.find((x) => x.id === z.id);
    if (!e) { if (zones) miss(`зоны ${z.id} нет в индексе`); continue; }
    if (!exists(`zones/${e.chunk}.json`)) miss(`зона ${z.id}: нет файла zones/${e.chunk}.json`);
    for (const c of z.cameras ?? []) if (!e.cams?.[c.id]) miss(`зона ${z.id}: нет камеры ${c.id}`);
    for (const m of z.marks ?? []) if (!e.marks?.[m.id]) miss(`зона ${z.id}: нет метки ${m.id}`);
  }
  const meshes = exists('meshes/index.json') ? new Set(readJson<string[]>(path.join(lib, 'meshes/index.json'))) : new Set<string>();
  // meshes Roblox cannot load are not drawn in Studio either: not a gap of the library
  if (exists('meshes/unavailable.json')) for (const id of readJson<string[]>(path.join(lib, 'meshes/unavailable.json'))) meshes.add(libraryKey(id));
  const hasImage = (id: string) => exists(`images/${libraryKey(id)}.png`);
  const table = exists('faces.json') ? readJson<Record<string, string>>(path.join(lib, 'faces.json')) : null;
  if (!table && (cat.faces.length || cat.roles.some((r) => r.faces))) miss('нет faces.json');
  for (const f of cat.faces) {
    const tex = table?.[f.id];
    if (!tex) { if (table) miss(`лица ${f.id} нет в faces.json`); continue; }
    if (!hasImage(tex)) miss(`лицо ${f.id}: нет картинки ${tex}`);
  }
  for (const r of cat.roles) {
    if (!exists(`characters/${r.id}.json`)) { miss(`персонажа ${r.id} нет`); continue; }
    const c = readJson<Character>(path.join(lib, `characters/${r.id}.json`));
    for (const o of r.outfits ?? []) {
      const n = o.startsWith(`${r.id}__`) ? o.slice(r.id.length + 2) : o;
      if (!c.outfits[n]) miss(`персонаж ${r.id}: нет наряда ${o}`);
    }
    for (const [emo, key] of Object.entries(r.faces ?? {})) {
      const want = table?.[key];
      if (!c.faces[emo]) miss(`персонаж ${r.id}: нет лица для ${emo}`);
      else if (want && c.faces[emo] !== want) miss(`персонаж ${r.id}: лицо ${emo} ${c.faces[emo]} вместо ${key} (${want})`);
    }
  }
  for (const p of cat.props) {
    if (!exists(`props/${p.id}.json`)) { miss(`предмета ${p.id} нет`); continue; }
    const parts = readJson<{ parts: Part[] }>(path.join(lib, `props/${p.id}.json`)).parts;
    const lost = [...new Set(parts.filter((x) => x.mesh && !meshes.has(libraryKey(x.mesh.id))).map((x) => x.mesh!.id))];
    if (lost.length) miss(`предмет ${p.id}: нет сеток ${lost.length} (${lost.slice(0, 3).join(', ')}${lost.length > 3 ? ', ...' : ''})`);
    const noImg = [...new Set(parts.filter((x) => x.textureId && !hasImage(x.textureId)).map((x) => x.textureId!))];
    if (noImg.length) miss(`предмет ${p.id}: нет текстур ${noImg.length} (${noImg.slice(0, 3).join(', ')})`);
  }
  if (o.poses) {
    const have = new Set(o.poses);
    for (const p of cat.poses ?? []) if (!have.has(p.id)) miss(`позы ${p.id} нет в библиотеке поз движка`);
  }
  return out;
}

if (import.meta.main) {
  const [lib, catalog] = process.argv.slice(2);
  if (!lib || !catalog) { console.log('catalog-check.ts LIB CATALOG.json'); process.exit(2); }
  const problems = checkLibrary(lib, readJson<WarehouseCatalog>(catalog));
  for (const p of problems) console.log(p);
  console.log(problems.length ? `проблем: ${problems.length}` : 'библиотека сходится с каталогом');
  process.exit(problems.length ? 1 : 0);
}
