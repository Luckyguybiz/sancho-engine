// The store of a series of cartoons (ADR 0012, decision 41): everything a next video starts from is kept in one folder
// and is read from there, never retyped. `series.json`: the heroes (the skin, the voice with its settings, the colour
// of the words, the manner of the gestures), the places and the things of the world, the looks of the words on the
// screen, the sounds by their names, the music with its mood and licence, how a stage is set. `episodes.json`: every
// episode with what was measured on it, so a video is compared with a video. `remarks.json`: what the owner said about
// a video, each remark with the rule of the standard or the check that catches it from now on.
import fs from 'node:fs';
import path from 'node:path';
import { STANDARD, type Measured } from './standard.ts';
import { STYLES } from './gestures.ts';

export interface HeroVoice { id: string; name?: string; spare?: string; model: string; stability: number; similarity: number }
export interface Hero {
  /** the character of the library (its body and its faces) */
  role: string; outfit?: number;
  /** a skin of the series' own instead of the painted one: a file of the folder `skins` */
  skin?: string;
  /** the colour of the hero's words on the screen */
  color: string;
  voice?: HeroVoice;
  /** how the hero moves when it talks and listens: a manner of gestures.ts */
  gestures: string;
  note?: string;
}
export interface Track { title: string; file: string; mood: string; author: string; license: string; credit: string }
export interface Series {
  id: string; title: string; channel?: string;
  format: { width: number; height: number; fps: number; masterFps?: number };
  heroes: Record<string, Hero>;
  /** the places of the world, each a description of a scene for the library builder (a file of the folder `world`) */
  /** `tour`: the sheet of the walk round a place (eight sides, from above, from inside), a path from the folder of the
   *  series; `legacy`: a place of the first film that was never walked round (it is finished before it is used again) */
  places: Record<string, { file: string; note: string; tour?: string; legacy?: boolean }>;
  /** the looks of the words on the screen, by their use */
  captions: Record<string, { what: string; where: string; color?: string }>;
  /** the sounds by their names: a file of the game's own sounds (beside the folder of the copy), or of a catalogue */
  sounds: Record<string, string>;
  music: Track[];
  /** how a stage of the series is set (the options of the stager) */
  stage: { motion?: number; swing?: number; breath?: number; lineAt?: number; rules?: boolean; tight?: boolean };
  /** where the takes of the voices, the copy of the game's sounds and the music are, when not beside */
  folders?: { voice?: string; sounds?: string; music?: string };
}
export interface EpisodePart { id: string; file?: string; date: string; seconds?: number; shots?: number; plan?: string; measured: Measured[] }
export interface EpisodeRecord { id: string; title: string; folder: string; status: string; created: string; script?: string; parts: EpisodePart[]; note?: string }
export interface Remark { date: string; who: string; about: string; words: string; rules: string[]; note?: string }

const read = <T>(file: string, empty: T): T => (fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as T) : empty);
const write = (file: string, v: unknown) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(v, null, 1) + '\n'); };

export const loadSeries = (dir: string): Series => {
  const file = path.join(dir, 'series.json');
  if (!fs.existsSync(file)) throw new Error(`в папке ${dir} нет series.json: это не хранилище серии`);
  return JSON.parse(fs.readFileSync(file, 'utf8')) as Series;
};
export const loadEpisodes = (dir: string): EpisodeRecord[] => read(path.join(dir, 'episodes.json'), [] as EpisodeRecord[]);
export const loadRemarks = (dir: string): Remark[] => read(path.join(dir, 'remarks.json'), [] as Remark[]);

/** What a store of a series lacks: a hero without a manner or a voice, a file that is named and is not there, a remark
 *  of the owner that no rule of the standard catches. */
export function checkSeries(dir: string): string[] {
  const s = loadSeries(dir), out: string[] = [];
  for (const [id, h] of Object.entries(s.heroes)) {
    if (!STYLES[h.gestures]) out.push(`герой ${id}: манеры жестов «${h.gestures}» нет (есть: ${Object.keys(STYLES).join(', ')})`);
    if (!h.voice?.id) out.push(`герой ${id}: нет голоса`);
    if (h.skin && !fs.existsSync(path.join(dir, 'skins', h.skin))) out.push(`герой ${id}: нет файла скина skins/${h.skin}`);
    if (!/^#[0-9a-f]{6}$/i.test(h.color)) out.push(`герой ${id}: цвет слов «${h.color}» не цвет`);
  }
  for (const [id, p] of Object.entries(s.places)) {
    if (!fs.existsSync(path.join(dir, 'world', p.file))) out.push(`место ${id}: нет файла world/${p.file}`);
    // a place is finished when it was walked round and the sheet of the walk lies by it (the standard, `place finished`)
    if (p.tour ? !fs.existsSync(path.resolve(dir, p.tour)) : !p.legacy) out.push(`место ${id}: нет листа обхода${p.tour ? ` ${p.tour}` : ''} (правило «место закончено»)`);
  }
  const musicDir = s.folders?.music ?? path.join(dir, 'music');
  for (const t of s.music) {
    if (!fs.existsSync(path.join(musicDir, t.file))) out.push(`музыка «${t.title}»: нет файла ${t.file}`);
    if (!t.license || !t.credit) out.push(`музыка «${t.title}»: нет лицензии или подписи для описания`);
  }
  const known = new Set(STANDARD.map((r) => r.id));
  for (const r of loadRemarks(dir)) {
    if (!r.rules.length) out.push(`замечание ${r.date} «${r.words}»: ни одно правило стандарта его не ловит`);
    for (const id of r.rules) if (!known.has(id)) out.push(`замечание ${r.date} «${r.words}»: правила «${id}» в стандарте нет`);
  }
  const ids = new Set<string>();
  for (const e of loadEpisodes(dir)) { if (ids.has(e.id)) out.push(`эпизод ${e.id} записан дважды`); ids.add(e.id); }
  return out;
}

/** A new episode from the template of the series: its folder with the script to fill and the staging to write, and its
 *  line in the registry. */
export function newEpisode(dir: string, id: string, title: string, o: { date: string; into?: string }): EpisodeRecord {
  const s = loadSeries(dir), list = loadEpisodes(dir);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new Error(`имя эпизода «${id}»: строчные латинские буквы, цифры и дефис`);
  if (list.some((e) => e.id === id)) throw new Error(`эпизод ${id} уже есть в серии`);
  const folder = path.resolve(o.into ?? path.join(dir, 'episodes', id)), tpl = path.join(dir, 'template');
  if (fs.existsSync(folder) && fs.readdirSync(folder).length) throw new Error(`папка ${folder} не пуста`);
  fs.mkdirSync(folder, { recursive: true });
  const fill = (text: string) => text.replaceAll('{{id}}', id).replaceAll('{{title}}', title).replaceAll('{{series}}', path.resolve(dir)).replaceAll('{{date}}', o.date);
  // the template goes over whole, its folders too (the tools of a publication lie in one); the names of the episode
  // are filled into every text file, a file that is not text is copied as it is
  const copy = (from: string, to: string): void => {
    for (const f of fs.readdirSync(from)) {
      const a = path.join(from, f), b = path.join(to, f);
      if (fs.statSync(a).isDirectory()) { fs.mkdirSync(b, { recursive: true }); copy(a, b); }
      else if (/\.(mjs|ts|js|json|md|txt|swift)$/.test(f)) fs.writeFileSync(b, fill(fs.readFileSync(a, 'utf8')));
      else fs.copyFileSync(a, b);
    }
  };
  if (fs.existsSync(tpl)) copy(tpl, folder);
  if (!fs.existsSync(path.join(folder, 'script.json'))) {
    write(path.join(folder, 'script.json'), { id, title, version: 1, length: [600, 660], speakers: Object.fromEntries(Object.entries(s.heroes).map(([k, h]) => [k, h.role])),
      acts: [{ id: 'hook', title: 'Хук', from: 0, to: 12, hook: true }], scenes: [{ id: 'hook', title: 'Хук', act: 'hook', seconds: 12 }], steps: [], music: [] });
  }
  const rec: EpisodeRecord = { id, title, folder, status: 'сценарий', created: o.date, parts: [] };
  write(path.join(dir, 'episodes.json'), [...list, rec]);
  return rec;
}

/** What was measured on a part of an episode (an act, the whole video) goes into the registry: the last measure of a
 *  part replaces the one before it. */
export function recordPart(dir: string, episode: string, part: EpisodePart, o: { status?: string } = {}): void {
  const list = loadEpisodes(dir), e = list.find((x) => x.id === episode);
  if (!e) throw new Error(`эпизода ${episode} нет в серии`);
  e.parts = [...e.parts.filter((p) => p.id !== part.id), part];
  if (o.status) e.status = o.status;
  write(path.join(dir, 'episodes.json'), list);
}

/** One table of a series: a rule, its norm, the reference, and what every named part of every episode shows. */
export function seriesTable(dir: string, o: { parts?: string[] } = {}): string {
  const cols = loadEpisodes(dir).flatMap((e) => e.parts.filter((p) => !o.parts || o.parts.includes(`${e.id}/${p.id}`)).map((p) => ({ name: `${e.id} · ${p.id}`, by: new Map(p.measured.map((m) => [m.id, m])) })));
  const rows = STANDARD.filter((r) => cols.some((c) => c.by.has(r.id))).map((r) => `| ${r.what} | ${r.norm} | ${r.ref ?? ''} | ${cols.map((c) => { const m = c.by.get(r.id); return m ? `${m.value}${m.ok === false ? ' (НЕТ)' : ''}` : ''; }).join(' | ')} |`);
  return [`| Мерка | Норма | Референс | ${cols.map((c) => c.name).join(' | ')} |`, `|---|---|---|${cols.map(() => '---|').join('')}`, ...rows].join('\n');
}

/** The journal of the owner's remarks as a table: every remark beside what catches it now. */
export function remarksTable(dir: string): string {
  const by = new Map(STANDARD.map((r) => [r.id, r]));
  return ['| Когда | О чём | Слова | Что теперь ловит |', '|---|---|---|---|', ...loadRemarks(dir).map((r) => `| ${r.date} | ${r.about} | «${r.words}» | ${r.rules.map((id) => by.get(id)?.what ?? `нет правила ${id}`).join('; ')} |`)].join('\n');
}
