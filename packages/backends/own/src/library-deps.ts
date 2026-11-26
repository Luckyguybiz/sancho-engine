// What of a library a shot draws with (26 Nov 2026). The key of a segment took the whole manifest of the library: one
// new prop changed the key of every shot of the film, and a library rebuilt for a dolphin drew the whole beach again
// (19 parts). Here a shot depends on the files it can show: its zone, its characters, its props, the pictures and
// meshes they name, what its states name themselves, and the few files every frame reads.
//
// The atlas of a world of blocks is one picture for every mesh: a new tile changes the file, not the cells of the old
// tiles (atlasLayout keeps them). A mesh drawn with the atlas depends on the cells its own uv fall into, not on the
// file: the cells are read from the mesh once and kept beside the segments by the mesh's hash.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SceneState } from '@sancho/schema';
import { libraryKey } from '@sancho/assets/keys';
import { decodePng } from '@sancho/assets/png';

/** assets the page asks for by itself, whatever the states name (world.ts, character.ts) */
export const PAGE_ASSETS: readonly string[] = ['blocky/ui/sun', 'blocky/ui/moon', 'rbxasset://avatar/heads/head.mesh'];
/** the one picture of every mesh of blocks (blocky-library.ts) */
const ATLAS = 'blocky/atlas';
/** folders whose files belong to someone: a zone, a character, a prop, a picture or a mesh one of them names. Every
 *  other file of the library is read by every frame (library.json, rigs, lighting, fonts, materials). Poses and the
 *  props' metrics are read by the states alone: the states are in the key themselves. */
const FAMILY = /^(images|meshes|characters|props|zones|poses)\//;
const CELL = 32;
/** how a state's zone is told from its other names */
export const ZONE = 'zone:';
/** the page of the words font and what names it (fonts/words.json, fonts/<name>.json, fonts/<name>.png, the log of its
 *  build; tools/font-page.ts): the words are drawn from it into pictures of the frame's size by the tool, and the key of a
 *  shot takes the bytes of those pictures (`words` of a segment). A font page added to a library or drawn again changes
 *  the shots with words, by their pictures, and no other shot (the beach, 26 Nov 2026: three titles in 628 shots, and
 *  the font of the series added to its library would have made every one of them old). The font files the page loads
 *  (`fonts` of a job: .ttf, .otf) are read by every frame as before. */
const WORDS_PAGE = /^fonts\/(?!.*\.(ttf|otf|woff2?)$)/i;

export interface LibraryDeps {
  /** the text for the key of a shot: the files it draws with and their hashes, by the names its states carry */
  of(names: Iterable<string>): string;
  /** the same text as it was while the page of the words font was among the files of every frame: the key a segment
   *  was kept under before, to take it over. Equal to `of` in a library without that page. */
  was(names: Iterable<string>): string;
}

/** every name of an asset a state carries: the zone, the characters and their faces, the props (and the parts they
 *  bring), the effects, the light and its sky */
export function stateNames(s: SceneState, into: Set<string>): void {
  // (the zone of a state under a name of its own kind: a state of a plan names its place by its coordinates, `at:0,0,0`,
  // and the page then shows every chunk near the lens; taken as a plain name it stood for no file at all, and a change
  // of the world changed no key: the beach, 26 Nov 2026, posts taken out of the world stayed in three shots)
  into.add(`${ZONE}${s.zone}`);
  for (const a of s.actors) { into.add(a.character); into.add(a.face); }
  const walk = (v: unknown): void => {
    if (typeof v === 'string') into.add(v);
    else if (Array.isArray(v)) { if (typeof v[0] !== 'number') for (const x of v) walk(x); }
    else if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x);
  };
  for (const p of s.props) { into.add(p.asset); if (p.part) walk(p.part); }
  for (const f of s.fx) { into.add(f.kind); if (f.instances) walk(f.instances); }
  for (const l of s.labels) into.add(l.style.font);
  walk(s.light);
}

/** the cells of the atlas the uv of a mesh fall into (`"uvs":[u,v,...]` of its file, read as bytes: the mesh of a zone
 *  is hundreds of megabytes), sorted */
export function meshCells(file: string, atlasSize: number): number[] {
  const buf = fs.readFileSync(file), from = buf.indexOf('"uvs":[');
  if (from < 0) return [];
  const per = Math.floor(atlasSize / CELL), cells = new Set<number>();
  let i = from + 7, n = 0, u = 0;
  for (;;) {
    // one number: digits, a point, an exponent, a sign
    let j = i;
    while (j < buf.length) { const c = buf[j]; if (c === 44 || c === 93) break; j++; }
    if (j > i) {
      const v = Number(buf.toString('latin1', i, j));
      if (n % 2 === 0) u = v; else cells.add(Math.min(per - 1, Math.max(0, Math.floor((v * atlasSize) / CELL))) * per + Math.min(per - 1, Math.max(0, Math.floor((u * atlasSize) / CELL))));
      n++;
    }
    if (j >= buf.length || buf[j] === 93) break;
    i = j + 1;
  }
  return [...cells].sort((a, b) => a - b);
}

/** What the shots of a library depend on. `keep`: a folder for what is read from big meshes once (beside the segment
 *  cache). Null when the library has no manifest of entries: the caller keys by the whole manifest as before. */
export function libraryDeps(library: string, keep?: string): LibraryDeps | null {
  let entries: { path?: string; sha256?: string }[];
  try { entries = (JSON.parse(fs.readFileSync(path.join(library, 'manifest.json'), 'utf8')) as { entries?: { path?: string; sha256?: string }[] }).entries ?? []; } catch { return null; }
  if (!entries.length || entries.some((e) => typeof e.path !== 'string' || typeof e.sha256 !== 'string')) return null;
  const sha = new Map(entries.map((e) => [e.path as string, e.sha256 as string]));
  const atlasPath = `images/${libraryKey(ATLAS)}.png`;
  const assets = (id: string): string[] => {
    if (!id || id.length > 300) return [];
    const k = libraryKey(id);
    // (meshes/index.json lists the meshes there are: a name of the library, not of a mesh)
    return [`images/${k}.png`, `meshes/${k}.json`, ...(id.startsWith('materials/') ? [`${id}.png`] : [])].filter((p) => sha.has(p) && p !== 'meshes/index.json');
  };
  /** a file and what it names: pictures, meshes, and the meshes it draws with the atlas */
  interface Root { files: Set<string>; atlasMeshes: Set<string> }
  /** a zone's file carries the hash of the whole scene it was built from (`source`: where it came from, nothing the
   *  page draws): any prop of the scene changed it. Its own hash here is of what it holds without that. */
  const own = new Map<string, string>();
  const memo = new Map<string, Root>();
  const root = (p: string): Root => {
    let r = memo.get(p);
    if (r) return r;
    r = { files: new Set([p]), atlasMeshes: new Set() };
    memo.set(p, r);
    const f = path.join(library, p);
    // (a mesh names nothing; a light volume and a table of solids are numbers)
    if (p.endsWith('.json') && !p.startsWith('meshes/') && !/\.(light|solid)\.json$/.test(p) && fs.existsSync(f) && fs.statSync(f).size < 64e6) {
      let j: unknown = null;
      try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* not a JSON to read names from */ }
      if (/^zones\/[^/]+\.json$/.test(p) && j && typeof j === 'object' && !Array.isArray(j) && 'source' in j) own.set(p, createHash('sha256').update(JSON.stringify({ ...(j as object), source: null })).digest('hex'));
      const walk = (v: unknown): void => {
        if (typeof v === 'string') { for (const a of assets(v)) r!.files.add(a); return; }
        if (Array.isArray(v)) { if (typeof v[0] !== 'number') for (const x of v) walk(x); return; }
        if (!v || typeof v !== 'object') return;
        const o = v as Record<string, unknown>, mesh = (o.mesh as { id?: unknown } | undefined)?.id;
        // a part of blocks: its mesh with the atlas (the cells of the mesh, not the atlas's file)
        if (typeof mesh === 'string' && o.textureId === ATLAS && sha.has(`meshes/${libraryKey(mesh)}.json`)) {
          r!.atlasMeshes.add(`meshes/${libraryKey(mesh)}.json`);
          for (const [k, x] of Object.entries(o)) if (k !== 'textureId') walk(x);
          return;
        }
        for (const x of Object.values(o)) walk(x);
      };
      walk(j);
    }
    return r;
  };
  const alwaysWas = [...sha.keys()].filter((p) => !FAMILY.test(p) && p !== 'manifest.json').concat(['zones/index.json', 'meshes/unavailable.json'].filter((p) => sha.has(p)), PAGE_ASSETS.flatMap(assets));
  const always = alwaysWas.filter((p) => !WORDS_PAGE.test(p));
  /** the files a name of a state stands for */
  const namedMemo = new Map<string, string[]>();
  const named = (name: string): string[] => { let v = namedMemo.get(name); if (!v) { v = namedOf(name); namedMemo.set(name, v); } return v; };
  // the chunks of the library (zones/index.json): a zone named by its id or its chunk is that chunk; any other name of a
  // zone but `none` is a place, and the page shows the chunks near the lens: every chunk of the library stands for it
  // (more than the page shows only in a library of zones far apart, and then a shot is redrawn once too often, never
  // once too seldom)
  let chunks: { id?: string; chunk?: string }[] = [];
  try { const j = JSON.parse(fs.readFileSync(path.join(library, 'zones', 'index.json'), 'utf8')) as unknown; if (Array.isArray(j)) chunks = j as { id?: string; chunk?: string }[]; } catch { /* a library without zones */ }
  const zoneFiles = (zone: string): string[] => {
    if (zone === 'none') return [];
    const named1 = chunks.find((z) => z.id === zone || z.chunk === zone);
    const of = (chunk: string) => { const pre = `zones/${encodeURIComponent(chunk)}.`; return [...sha.keys()].filter((p) => p.startsWith(pre)); };
    if (named1) return of(String(named1.chunk ?? named1.id));
    return chunks.length ? chunks.flatMap((z) => of(String(z.chunk ?? z.id))) : of(zone);
  };
  const namedOf = (name: string): string[] => {
    if (!name || name.length > 300) return [];
    if (name.startsWith(ZONE)) return zoneFiles(name.slice(ZONE.length));
    const out = assets(name), kind = name.replace(/^wh:/, '');
    if (/^[A-Za-z0-9_.-]+$/.test(name) && sha.has(`characters/${name}.json`)) out.push(`characters/${name}.json`);
    if (/^[A-Za-z0-9_]+$/.test(kind) && sha.has(`props/${kind}.json`)) out.push(`props/${kind}.json`);
    const zone = `zones/${encodeURIComponent(name)}.`;
    for (const p of sha.keys()) if (p.startsWith(zone)) out.push(p);
    return out;
  };
  // the atlas: its cells by their own pixels
  let atlas: { size: number; data: Uint8Array } | null | undefined;
  const cellText = new Map<string, string>();
  const atlasOf = (mesh: string): string => {
    let t = cellText.get(mesh);
    if (t !== undefined) return t;
    if (atlas === undefined) {
      try { const img = decodePng(fs.readFileSync(path.join(library, atlasPath))); atlas = img.channels === 4 && img.width === img.height ? { size: img.width, data: img.data } : null; } catch { atlas = null; }
    }
    if (!atlas) { t = `whole ${sha.get(atlasPath) ?? 'none'}`; cellText.set(mesh, t); return t; }
    const side = keep ? path.join(keep, `${sha.get(mesh)}-${atlas.size}.json`) : '';
    let cells: number[] | null = null;
    if (side && fs.existsSync(side)) { try { cells = JSON.parse(fs.readFileSync(side, 'utf8')) as number[]; } catch { cells = null; } }
    if (!cells) {
      cells = meshCells(path.join(library, mesh), atlas.size);
      if (side) { try { fs.mkdirSync(keep!, { recursive: true }); fs.writeFileSync(side, JSON.stringify(cells)); } catch { /* read again next time */ } }
    }
    const h = createHash('sha256'), per = Math.floor(atlas.size / CELL);
    for (const c of cells) {
      const x0 = (c % per) * CELL, y0 = Math.floor(c / per) * CELL;
      h.update(String(c));
      for (let y = 0; y < CELL; y++) h.update(atlas.data.subarray(((y0 + y) * atlas.size + x0) * 4, ((y0 + y) * atlas.size + x0 + CELL) * 4));
    }
    t = `${cells.length} ${h.digest('hex').slice(0, 16)}`;
    cellText.set(mesh, t);
    return t;
  };
  const text = (names: Iterable<string>, every: readonly string[]): string => {
      const files = new Set<string>(), meshes = new Set<string>();
      const take = (p: string) => { const r = root(p); for (const f of r.files) files.add(f); for (const m of r.atlasMeshes) meshes.add(m); };
      for (const p of every) take(p);
      for (const n of names) for (const p of named(n)) take(p);
      // (a file named again by one already taken: a character's picture, a prop's mesh)
      for (let grew = true; grew;) { grew = false; for (const f of [...files]) if (!memo.has(f)) { take(f); grew = true; } }
      const lines = [...files].sort().map((f) => `${f} ${own.get(f) ?? sha.get(f) ?? ''}`);
      for (const m of [...meshes].sort()) lines.push(`atlas ${m} ${atlasOf(m)}`);
      return createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 24);
  };
  return { of: (names) => text(names, always), was: (names) => (always.length === alwaysWas.length ? text(names, always) : text([...names], alwaysWas)) };
}
