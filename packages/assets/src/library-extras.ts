// The engine's own additions to a library, applied after the project data (coordinator 15 Nov; audit К-4):
// - material constants (material-tune.json) into materials/index.json: gain per channel and contrast the page applies;
// - poses the scripts of 13 Nov needed (poses-extra.json) into poses/engine-poses.json; a project pose of the same name wins;
// - synonyms of emotion names (face-aliases.json): a character's own face of the emotion the synonym names, else the
//   warehouse face of that key, so a plan that writes `shock` gets the horror face instead of stopping on a gap (4.2,
//   build 13-27 of granny-loud on 15 Nov); a name a character or the warehouse already has is never replaced;
// - part overrides of a zone (zone-overrides.json): material or colour where the place differs from the Gneef look on purpose;
// - accessories moved on their part (accessory-overrides.json): granny's glasses sat under the eyes of most faces;
// - the acceptance reference, the transcripts of the reference videos and media's reference table (refs/), so an
//   installed program checks 1.2 and 2.5 without the source tree.
//
//   node packages/assets/src/library-extras.ts --lib DIR --project DIR [--transcripts DIR] [--ref-table FILE]
//   (then manifest and `pack.ts lock DIR`)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = (f: string) => path.join(HERE, '..', f);
const readJson = <T>(p: string): T => JSON.parse(fs.readFileSync(p, 'utf8')) as T;
const writeJson = (p: string, v: unknown) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v, null, 1) + '\n'); };
const own = (o: Record<string, unknown>) => Object.entries(o).filter(([k]) => !k.startsWith('_'));

/** project path of the acceptance reference (Gneef IbGoMtWk6-0) */
export const REFERENCE_VIDEO = 'research/refs-video/IbGoMtWk6-0.mp4';

/** one part by its path (and size), or with `match` every part of that material and colour, `count` of them */
export interface ZoneOverride { zone: string; path?: string; size?: number[]; match?: { material: string; color: number[] }; count?: number; material?: string; color?: number[]; why: string }
/** an accessory of a character moved in the frame of the part it is attached to, studs at scale 1 */
export interface AccessoryOverride { character: string; accessory: string; move: number[]; why: string }

export interface ExtrasReport { materials: string[]; poses: string[]; faces: string[]; parts: string[]; accessories: string[]; refs: string[] }

export interface ExtrasOptions {
  /** project root (the reference video) */
  project: string;
  /** folder of the reference transcripts (gates/tools/ref_transcripts.py writes .cache/refs of the source tree) */
  transcripts?: string;
  /** media's reference table with the corridors of 1.2 (packages/schema/data/reference-corridors.json): kept under the same name */
  refTable?: string;
  /** the data files, default the ones of this package */
  data?: { materialTune?: string; poses?: string; faceAliases?: string; zoneOverrides?: string; accessoryOverrides?: string };
}

export function addLibraryExtras(lib: string, o: ExtrasOptions): ExtrasReport {
  const r: ExtrasReport = { materials: [], poses: [], faces: [], parts: [], accessories: [], refs: [] };
  const d = { materialTune: DATA('material-tune.json'), poses: DATA('poses-extra.json'), faceAliases: DATA('face-aliases.json'), zoneOverrides: DATA('zone-overrides.json'), accessoryOverrides: DATA('accessory-overrides.json'), ...o.data };

  // material constants
  const mi = path.join(lib, 'materials', 'index.json');
  if (fs.existsSync(d.materialTune)) {
    if (!fs.existsSync(mi)) throw new Error('4.2: у библиотеки нет materials/index.json, поправкам материалов некуда лечь');
    const index = readJson<Record<string, Record<string, unknown>>>(mi);
    for (const [name, tune] of own(readJson(d.materialTune))) {
      if (!index[name]) throw new Error(`поправка материала ${name}: в библиотеке нет его карты`);
      index[name] = { ...index[name], ...(tune as Record<string, unknown>) };
      r.materials.push(name);
    }
    writeJson(mi, index);
  }

  // poses: the project's pose of the same name wins
  const ep = path.join(lib, 'poses', 'engine-poses.json'), wp = path.join(lib, 'poses', 'poses.json');
  if (fs.existsSync(d.poses)) {
    if (!fs.existsSync(ep)) throw new Error('4.2: у библиотеки нет poses/engine-poses.json (данные проекта кладутся раньше)');
    const engine = readJson<Record<string, unknown>>(ep), wh = fs.existsSync(wp) ? readJson<Record<string, unknown>>(wp) : {};
    for (const [name, pose] of own(readJson(d.poses))) if (!(name in engine) && !(name in wh)) { engine[name] = pose; r.poses.push(name); }
    writeJson(ep, engine);
  }

  // synonyms of emotion names
  if (fs.existsSync(d.faceAliases)) {
    const aliases = own(readJson<Record<string, string>>(d.faceAliases)) as [string, string][];
    const ff = path.join(lib, 'faces.json');
    const table = fs.existsSync(ff) ? readJson<Record<string, string>>(ff) : {};
    for (const [alias, target] of aliases) if (!table[alias] && table[target]) { table[alias] = table[target]; r.faces.push(`*/${alias}`); }
    if (fs.existsSync(ff)) writeJson(ff, table);
    const cdir = path.join(lib, 'characters');
    for (const f of fs.existsSync(cdir) ? fs.readdirSync(cdir).filter((x) => x.endsWith('.json')).sort() : []) {
      const c = readJson<{ id: string; faces: Record<string, string> }>(path.join(cdir, f));
      let n = 0;
      for (const [alias, target] of aliases) if (!c.faces[alias] && c.faces[target]) { c.faces[alias] = c.faces[target]; n++; }
      if (n) { writeJson(path.join(cdir, f), c); r.faces.push(`${c.id}: ${n}`); }
    }
  }

  // part overrides of a zone
  if (fs.existsSync(d.zoneOverrides)) {
    const list = readJson<{ overrides: ZoneOverride[] }>(d.zoneOverrides).overrides;
    for (const ov of list) {
      const files = fs.readdirSync(path.join(lib, 'zones')).filter((f) => f.endsWith(`-${ov.zone}.json`) && !f.endsWith('.lights.json'));
      if (!files.length) throw new Error(`правка зоны ${ov.zone}: такой зоны в библиотеке нет`);
      for (const f of files) {
        const z = readJson<{ parts: { path: string; size: number[]; material: string; color: number[] }[] }>(path.join(lib, 'zones', f));
        const m = ov.match;
        const hit = m
          ? z.parts.filter((p) => p.material === m.material && p.color.length === 3 && p.color.every((v, i) => v === m.color[i]))
          : z.parts.filter((p) => !!ov.path && p.path.endsWith(ov.path) && (!ov.size || ov.size.every((v, i) => Math.abs(v - p.size[i]) < 0.01)));
        const want = m ? ov.count : 1;
        if (want === undefined) throw new Error(`правка зоны ${ov.zone}: у правки по материалу и цвету нужен count`);
        if (hit.length !== want) throw new Error(`правка зоны ${ov.zone}: ${m ? `деталей ${m.material} ${m.color.join(',')}` : `деталь ${ov.path}`} нашлась ${hit.length} раз вместо ${want}`);
        for (const p of hit) { if (ov.material) p.material = ov.material; if (ov.color) p.color = ov.color; }
        fs.writeFileSync(path.join(lib, 'zones', f), JSON.stringify(z));
        r.parts.push(`${f}: ${m ? `${m.material} ${m.color.join(',')} ×${hit.length}` : ov.path}`);
      }
    }
  }

  // accessories moved on their part (every outfit that wears them)
  if (fs.existsSync(d.accessoryOverrides)) {
    for (const ov of readJson<{ overrides: AccessoryOverride[] }>(d.accessoryOverrides).overrides) {
      if (!/^[A-Za-z0-9_]+$/.test(ov.character)) throw new Error(`правка аксессуара: неверное имя персонажа ${ov.character}`);
      const f = path.join(lib, 'characters', `${ov.character}.json`);
      if (!fs.existsSync(f)) throw new Error(`правка аксессуара: персонажа ${ov.character} в библиотеке нет`);
      const c = readJson<{ outfits: Record<string, { accessories: { name: string; offset: number[] }[] }> }>(f);
      let n = 0;
      for (const o of Object.values(c.outfits)) for (const a of o.accessories) if (a.name === ov.accessory) { for (let k = 0; k < 3; k++) a.offset[k] += ov.move[k] ?? 0; n++; }
      if (!n) throw new Error(`правка аксессуара: у ${ov.character} нет аксессуара «${ov.accessory}»`);
      writeJson(f, c);
      r.accessories.push(`${ov.character}/${ov.accessory}: ${n}`);
    }
  }

  // acceptance reference, transcripts, reference table
  const refs = path.join(lib, 'refs');
  const ref = path.join(o.project, REFERENCE_VIDEO);
  if (!fs.existsSync(ref)) throw new Error(`4.2: нет эталона приёмки ${ref}`);
  fs.mkdirSync(path.join(refs, 'transcripts'), { recursive: true });
  fs.copyFileSync(ref, path.join(refs, 'reference.mp4'));
  r.refs.push('refs/reference.mp4');
  if (o.transcripts) {
    const list = fs.readdirSync(o.transcripts).filter((f) => f.endsWith('.json')).sort();
    if (!list.length) throw new Error(`4.2: в ${o.transcripts} нет транскриптов образцов`);
    for (const f of list) {
      const t = fs.readFileSync(path.join(o.transcripts, f), 'utf8');
      JSON.parse(t);
      fs.writeFileSync(path.join(refs, 'transcripts', f), t);
      r.refs.push(`refs/transcripts/${f}`);
    }
  }
  if (o.refTable) { fs.copyFileSync(o.refTable, path.join(refs, 'reference-corridors.json')); r.refs.push('refs/reference-corridors.json'); }
  return r;
}

if (import.meta.main) {
  const arg = (n: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : undefined; };
  const lib = arg('--lib'), project = arg('--project');
  if (!lib || !project) { console.log('library-extras.ts --lib DIR --project DIR [--transcripts DIR] [--ref-table FILE]'); process.exit(2); }
  const r = addLibraryExtras(path.resolve(lib), { project: path.resolve(project), transcripts: arg('--transcripts'), refTable: arg('--ref-table') });
  console.log(`материалы: ${r.materials.join(', ') || 'нет'}\nаксессуары: ${r.accessories.join(', ') || 'нет'}\nпозы: ${r.poses.join(', ') || 'нет'}\nсинонимы лиц: ${r.faces.length}\nправки зон: ${r.parts.join('; ') || 'нет'}\nэталон: ${r.refs.length} файлов`);
}
