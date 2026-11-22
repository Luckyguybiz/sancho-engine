// Студия мультфильма: просмотрщик проекта серии (ADR 0013). Только читает: серия, эпизоды, акты, планы, кадры
// просмотра, проверки, сценарий, дубли голоса, библиотека мира. Риг героя и вид места рисует тот же код, каким рисует
// движок (packages/render/src/browser, World), а позу и место ставит тот же код ядра (evaluate), что и render-blocky.
//
//   node packages/backends/own/tools/cartoon-studio.ts SERIES_DIR [--port N] [--lib BLOCKY_LIB]
//   node packages/backends/own/tools/cartoon-studio.ts SERIES_DIR --snap OUT_DIR name=#/route [name=#/route ...]
//
// Сервер слушает только 127.0.0.1 и отвечает только своей странице (точный Host). Данные читаются заново при каждом
// запросе: эпизод в работе, планы переснимают. Пути на экран идут от папки проекта, никогда целиком.

import fs from 'node:fs';
import http from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluate, resolveEpisode, type EvalContext, type PoseLibrary, type RigMetrics, type Rules, type WarehouseProp } from '@sancho/core';
import type { CastEntry, Episode, LightState, SceneState, ShotSpec } from '@sancho/schema';
import { libraryKey } from '@sancho/assets/keys';
import { beamAt, type Beam } from '../src/beam.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENGINE = path.resolve(HERE, '../../../..');
const STUDIO_DIR = path.join(HERE, 'studio');
const RENDER_SRC = path.join(ENGINE, 'packages/render/src');
const ASSETS_SRC = path.join(ENGINE, 'packages/assets/src');
const SCHEMA_SRC = path.join(ENGINE, 'packages/schema/src');
const THREE_ROOT = path.join(ENGINE, 'node_modules/three');
export const DEFAULT_LIB = path.join(ENGINE, '.cache/blocky/ep01/library');

type Json = Record<string, unknown>;
const readJson = <T = Json>(f: string): T => JSON.parse(fs.readFileSync(f, 'utf8')) as T;
const tryJson = <T = Json>(f: string): T | null => { try { return readJson<T>(f); } catch { return null; } };
const r3 = (x: number) => Math.round(x * 1000) / 1000;

// ---------------------------------------------------------------- пути на экран

/** Путь для экрана: от корня проекта (папки, где лежит серия), иначе имя файла. Домашняя папка не показывается. */
export function shownPath(p: string, root: string): string {
  const rel = path.relative(root, p);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel.split(path.sep).join('/') : path.basename(p);
}

// ---------------------------------------------------------------- объектив и крупность

/** Крупность плана по его объективу: имя установки камеры или «свой» (глаз и цель заданы точками). */
export function lensOf(cam: Json | undefined): string {
  if (!cam) return '?';
  if (typeof cam.rig === 'string') return cam.rig;
  if (Array.isArray(cam.eye)) return 'point';
  return '?';
}

// ---------------------------------------------------------------- таблица проверки

export interface CheckRow { measure: string; norm: string; ref: string; value: string; ok: boolean | null }
/** check-*.txt: строки сводки до таблицы и строки таблицы стандарта (мерка, норма, референс, значение, выполнено). */
export function parseCheck(text: string): { head: string[]; rows: CheckRow[] } {
  const head: string[] = [], rows: CheckRow[] = [];
  for (const line of text.split('\n')) {
    if (!line.startsWith('|')) { if (line.trim() && !rows.length) head.push(line.trim()); continue; }
    const c = line.split('|').slice(1, -1).map((x) => x.trim());
    if (c.length < 5 || c[0] === 'Мерка' || /^-+$/.test(c[0])) continue;
    rows.push({ measure: c[0], norm: c[1], ref: c[2], value: c[3], ok: c[4] === 'да' ? true : c[4] === 'нет' ? false : null });
  }
  return { head, rows };
}

// ---------------------------------------------------------------- строки постановки шага

/** Строки постановки шага из make-act-N.mjs: от st.step('ID') до следующего шага (или до звука и записи акта). `mark`
 *  отмечает строки, где стоят числа глаза объектива плана (так находится сам план среди планов шага). */
export function stagingLines(src: string, stepId: string, mark: number[] | null = null): { from: number; lines: { n: number; text: string; hit: boolean }[] } | null {
  const all = src.split('\n');
  const esc = stepId.replace(/\./g, '\\.');
  const start = all.findIndex((l) => new RegExp(`\\.step\\(\\s*['"]${esc}['"]`).test(l));
  if (start < 0) return null;
  let end = all.length;
  for (let i = start + 1; i < all.length; i++) {
    if (/\.step\(\s*['"]/.test(all[i]) || /^\/\/ -{8,}/.test(all[i]) || /^const plan = /.test(all[i])) { end = i; break; }
  }
  // комментарии и общие предметы прямо перед шагом относятся к нему
  let from = start;
  while (from > 0 && /^\s*\/\//.test(all[from - 1]) && !/^\/\/ [=-]{8,}/.test(all[from - 1])) from--;
  // глаз записан числами в любом виде (7 и 7.0): сравниваются значения
  const hit = (l: string) => {
    const m = mark && /eye:\s*\[([^\]]*)\]/.exec(l);
    if (!m) return false;
    const v = m[1].split(',').map((x) => Number(x.trim()));
    return v.length === mark!.length && v.every((x, i) => Math.abs(x - mark![i]) < 1e-9);
  };
  return { from: from + 1, lines: all.slice(from, end).map((text, i) => ({ n: from + i + 1, text, hit: hit(text) })) };
}

// ---------------------------------------------------------------- серия

interface SeriesJson { id: string; title: string; channel?: string; format?: Json; heroes: Record<string, Json & { role: string; color: string; voice: Json }>; places: Record<string, Json & { file: string; note?: string; tour?: string; legacy?: boolean }>; music?: Json[]; folders: { voice: string; sounds: string; music: string } }
interface EpisodeEntry { id: string; title: string; folder: string; status?: string; created?: string; script?: string; parts?: (Json & { id: string; measured?: { id: string; value: string; ok: boolean }[] })[] }

export function loadSeries(seriesDir: string): { series: SeriesJson; episodes: EpisodeEntry[]; root: string } {
  const f = path.join(seriesDir, 'series.json');
  if (!fs.existsSync(f)) throw new Error(`в папке ${path.basename(seriesDir)} нет series.json: это не папка серии`);
  return { series: readJson<SeriesJson>(f), episodes: tryJson<EpisodeEntry[]>(path.join(seriesDir, 'episodes.json')) ?? [], root: path.dirname(path.resolve(seriesDir)) };
}

/** Экран серии: герои (скин из библиотеки, цвет, голос без его ключа), места с листами обхода, эпизоды с мерками. */
export function seriesView(seriesDir: string, lib: string) {
  const { series, episodes, root } = loadSeries(seriesDir);
  const heroes = Object.entries(series.heroes).map(([name, h]) => {
    const skin = path.join(lib, 'images', `${libraryKey(`blocky/skin-${h.role}`)}.png`);
    const v = h.voice as Json;
    return {
      name, role: h.role, color: h.color, note: h.note ?? '', gestures: h.gestures ?? '',
      skin: fs.existsSync(skin) ? `/lib/images/${path.basename(skin)}` : null,
      voice: { name: String(v.name ?? ''), model: String(v.model ?? ''), stability: v.stability, similarity: v.similarity },
    };
  });
  const places = Object.entries(series.places).map(([id, p]) => {
    const tour = p.tour ? path.resolve(seriesDir, p.tour) : null;
    return { id, note: p.note ?? '', legacy: !!p.legacy, file: `world/${p.file}`, tour: tour && fs.existsSync(tour) ? `/proj/${shownPath(tour, root)}` : null };
  });
  const eps = episodes.map((e) => {
    const parts = (e.parts ?? []).map((p) => ({ id: p.id, date: p.date, seconds: p.seconds, shots: p.shots, ok: (p.measured ?? []).filter((m) => m.ok).length, all: (p.measured ?? []).length, misses: (p.measured ?? []).filter((m) => !m.ok).map((m) => `${m.id}: ${m.value}`) }));
    return { id: e.id, title: e.title, status: e.status ?? '', created: e.created ?? '', acts: fs.existsSync(e.folder) ? actDirs(e.folder).length : 0, parts };
  });
  const remarks = tryJson<Json[]>(path.join(seriesDir, 'remarks.json')) ?? [];
  return { title: series.title, channel: series.channel ?? '', format: series.format ?? {}, heroes, places, episodes: eps, remarks: remarks.length };
}

// ---------------------------------------------------------------- эпизод

function actDirs(epDir: string): number[] {
  return fs.readdirSync(epDir).map((d) => /^act-(\d+)$/.exec(d)).filter((m): m is RegExpExecArray => !!m && fs.existsSync(path.join(epDir, m[0], `plan-act-${m[1]}.json`))).map((m) => Number(m[1])).sort((a, b) => a - b);
}

interface PlanShot { dur: number; at: number[]; light?: string; actors: Record<string, Json & { place?: number[]; pose?: string; face?: string; act?: Json[]; wear?: Json[]; props?: Json[] }>; cam: Json; fx?: Json[]; props?: Json[]; [k: string]: unknown }
interface PlanLine { t: number; who: string; text: string; voice?: string; dur?: number; stop?: number; sub?: boolean }
interface Plan { id: string; fps: number; shots: PlanShot[]; lines?: PlanLine[]; captions?: { t0: number; t1: number; text: string; color: string; at?: string }[]; audio?: { music?: { t: number; file: string | null; from?: number }[] | Json; cues?: { t: number; file: string; gain?: number }[] }; accept?: { gap: string; why: string }[]; _steps?: { id: string; t: number }[]; _notes?: string[]; cast?: Record<string, CastEntry> }

export function findEpisode(seriesDir: string, id: string): { entry: EpisodeEntry; dir: string } {
  const { episodes } = loadSeries(seriesDir);
  const entry = episodes.find((e) => e.id === id);
  if (!entry) throw new Error(`в реестре серии нет эпизода ${id}`);
  if (!fs.existsSync(entry.folder)) throw new Error(`папки эпизода ${id} нет на диске`);
  return { entry, dir: entry.folder };
}

/** Длина реплики: по дублю (файл с временами рядом с wav), иначе оценка по числу букв (так её оценивает рендер). */
function lineSeconds(l: PlanLine): { seconds: number; take: boolean } {
  if (l.dur) return { seconds: l.dur, take: false };
  const meta = l.voice ? tryJson<{ seconds?: number }>(l.voice.replace(/\.wav$/, '.json')) : null;
  const s = meta?.seconds ?? Math.min(4.2, Math.max(1.2, 0.5 + 0.06 * l.text.length));
  return { seconds: l.stop !== undefined ? Math.min(s, l.stop) : s, take: !!meta?.seconds };
}

/** Кадры просмотра акта (act-N/stills/tSS_CC.png, середина плана): для каждого плана ближайший к его середине. */
export function stillsOfAct(names: string[], starts: number[], durs: number[]): (string | null)[] {
  const times = names.map((n) => { const m = /^t(\d+)_(\d+)\.png$/.exec(n); return m ? { n, t: Number(`${m[1]}.${m[2]}`) } : null; }).filter((x): x is { n: string; t: number } => !!x);
  return starts.map((t0, i) => {
    const mid = t0 + durs[i] / 2;
    let best: { n: string; d: number } | null = null;
    for (const s of times) if (s.t >= t0 - 1e-6 && s.t < t0 + durs[i] + 1e-6) { const d = Math.abs(s.t - mid); if (!best || d < best.d) best = { n: s.n, d }; }
    return best?.n ?? null;
  });
}

export function readActs(epDir: string) {
  return actDirs(epDir).map((n) => {
    const dir = path.join(epDir, `act-${n}`);
    const plan = readJson<Plan>(path.join(dir, `plan-act-${n}.json`));
    const starts: number[] = [];
    let t = 0;
    for (const s of plan.shots) { starts.push(t); t = Math.round((t + s.dur) * 1e9) / 1e9; }
    const checkFile = path.join(dir, `check-act-${n}.txt`);
    const stillsDir = path.join(dir, 'stills');
    const stillNames = fs.existsSync(stillsDir) ? fs.readdirSync(stillsDir).filter((f) => f.endsWith('.png')).sort() : [];
    return { n, dir, plan, starts, seconds: t, check: fs.existsSync(checkFile) ? parseCheck(fs.readFileSync(checkFile, 'utf8')) : null, stills: stillsOfAct(stillNames, starts, plan.shots.map((s) => s.dur)), stillCount: stillNames.length };
  });
}

/** Шаг сценария, в котором начинается план: последний шаг с началом не позже начала плана. */
export function stepAt(steps: { id: string; t: number }[] | undefined, t: number): string | null {
  let id: string | null = null;
  for (const s of steps ?? []) if (s.t <= t + 1e-6) id = s.id;
  return id;
}

/** Экран эпизода: акты с их мерками и раскладка всего эпизода по времени (акты подряд, как их склеивает merge-acts). */
export function episodeView(seriesDir: string, id: string) {
  const { entry, dir } = findEpisode(seriesDir, id);
  const { series, root } = loadSeries(seriesDir);
  const script = tryJson<{ title?: string; version?: number; acts?: Json[]; steps?: Json[] }>(path.join(dir, 'script.json'));
  const acts = readActs(dir);
  const shots: Json[] = [], lines: Json[] = [], music: Json[] = [], cues: Json[] = [], captions: Json[] = [], steps: Json[] = [];
  let t0 = 0;
  const soundsRoot = series.folders.sounds;
  for (const a of acts) {
    a.plan.shots.forEach((s, i) => shots.push({ act: a.n, i: i + 1, t: r3(t0 + a.starts[i]), dur: s.dur, lens: lensOf(s.cam), on: s.cam?.on ?? null, actors: Object.keys(s.actors), step: stepAt(a.plan._steps, a.starts[i]), still: !!a.stills[i] }));
    for (const l of a.plan.lines ?? []) { const d = lineSeconds(l); lines.push({ act: a.n, t: r3(t0 + l.t), dur: r3(d.seconds), take: d.take, who: l.who, text: l.text }); }
    const tracks = Array.isArray(a.plan.audio?.music) ? (a.plan.audio!.music as { t: number; file: string | null }[]) : [];
    for (const m of tracks) music.push({ act: a.n, t: r3(t0 + (m.t ?? 0)), title: m.file ? path.basename(m.file).replace(/\.[^.]+$/, '') : null });
    for (const c of a.plan.audio?.cues ?? []) cues.push({ act: a.n, t: r3(t0 + c.t), name: shownPath(c.file, soundsRoot).replace(/\.ogg$/, '') });
    for (const c of a.plan.captions ?? []) captions.push({ act: a.n, t0: r3(t0 + c.t0), t1: r3(t0 + c.t1), text: c.text, color: c.color, top: c.at === 'top' });
    for (const s of a.plan._steps ?? []) steps.push({ act: a.n, id: s.id, t: r3(t0 + s.t) });
    t0 += a.seconds;
  }
  // эффекты: каждый эффект плана в своё время (t от начала плана)
  const fx: Json[] = [];
  let k = 0;
  for (const a of acts) for (const s of a.plan.shots) { const st = shots[k++].t as number; for (const f of s.fx ?? []) if (typeof f.t === 'number') fx.push({ t: r3(st + (f.t as number)), type: f.type }); }
  for (let j = 1; j < music.length; j++) if (music[j].title && music[j].title === music[j - 1].title && music[j].act !== music[j - 1].act) music[j].cont = true;
  return {
    id: entry.id, title: entry.title, status: entry.status ?? '', script: script ? { title: script.title ?? '', version: script.version ?? null, acts: script.acts ?? [] } : null,
    folder: shownPath(dir, root), seconds: r3(t0),
    acts: acts.map((a) => ({ n: a.n, shots: a.plan.shots.length, seconds: r3(a.seconds), lines: (a.plan.lines ?? []).length, stills: a.stillCount, shotsWithStill: a.stills.filter(Boolean).length, check: a.check, plan: shownPath(path.join(a.dir, `plan-act-${a.n}.json`), root) })),
    colors: Object.fromEntries(Object.entries(series.heroes).map(([k, h]) => [k, h.color])),
    timeline: { shots, lines, music, cues, captions, steps, fx },
  };
}

/** Экран плана: запись плана, кадр, шаг сценария с репликами и дублями, строки постановки, принятые случаи проверки. */
export function shotView(seriesDir: string, id: string, act: number, n: number) {
  const { dir } = findEpisode(seriesDir, id);
  const { series, root } = loadSeries(seriesDir);
  const a = readActs(dir).find((x) => x.n === act);
  if (!a) throw new Error(`в эпизоде ${id} нет акта ${act}`);
  const shot = a.plan.shots[n - 1];
  if (!shot) throw new Error(`в акте ${act} нет плана ${n} (всего ${a.plan.shots.length})`);
  const t0 = a.starts[n - 1], t1 = t0 + shot.dur;
  const stepId = stepAt(a.plan._steps, t0);
  const script = tryJson<{ steps?: (Json & { id: string })[] }>(path.join(dir, 'script.json'));
  const step = stepId ? script?.steps?.find((s) => s.id === stepId) ?? null : null;
  const makeFile = path.join(a.dir, `make-act-${act}.mjs`);
  const eye = Array.isArray(shot.cam?.eye) ? (shot.cam.eye as number[]) : null;
  const staging = stepId && fs.existsSync(makeFile) ? stagingLines(fs.readFileSync(makeFile, 'utf8'), stepId, eye) : null;
  const lines = (a.plan.lines ?? []).filter((l) => l.t >= t0 - 1e-6 && l.t < t1 - 1e-6).map((l) => {
    const d = lineSeconds(l);
    const has = !!l.voice && fs.existsSync(l.voice);
    return { t: r3(l.t - t0), who: l.who, text: l.text, seconds: r3(d.seconds), voice: has ? `/proj/${shownPath(l.voice!, root)}` : null, missing: !!l.voice && !has };
  });
  const accept = (a.plan.accept ?? []).filter((x) => stepId && x.gap.endsWith(`@step ${stepId}`));
  const notes = (a.plan._notes ?? []).filter((x) => new RegExp(`^план ${n}:`).test(x));
  const { actors, cam, fx, props, ...rest } = shot;
  const stepsOfAct = (a.plan._steps ?? []).map((s) => s.id);
  return {
    episode: id, act, n, of: a.plan.shots.length, t0: r3(t0), dur: shot.dur, lens: lensOf(cam), step: stepId, stepIndex: stepId ? stepsOfAct.indexOf(stepId) : -1,
    still: a.stills[n - 1] ? `/proj/${shownPath(path.join(a.dir, 'stills', a.stills[n - 1]!), root)}` : null,
    stillsDir: shownPath(path.join(a.dir, 'stills'), root),
    // кадр снят раньше последней записи плана акта: план могли поправить после съёмки кадров
    stillOlder: a.stills[n - 1] ? fs.statSync(path.join(a.dir, 'stills', a.stills[n - 1]!)).mtimeMs < fs.statSync(path.join(a.dir, `plan-act-${act}.json`)).mtimeMs : false,
    record: { ...rest, cam, actors, fx: fx ?? [], props: props ?? [] },
    scriptStep: step, lines, staging: staging ? { file: shownPath(makeFile, root), ...staging } : null, accept, notes,
    colors: Object.fromEntries(Object.entries(series.heroes).map(([k, h]) => [k, h.color])),
    prev: n > 1 ? n - 1 : null, next: n < a.plan.shots.length ? n + 1 : null,
  };
}

// ---------------------------------------------------------------- риг и место: то же ядро, что у render-blocky

const RULES = { hook: { seconds: 0, min_orbit: 0, physical_poses: [] }, crowd: { min_actors: 99 } } as unknown as Rules;
const strip = (o: Json) => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith('_')));

export function libraryPoses(lib: string): Record<string, Json> {
  const files = ['poses/poses.json', 'poses/engine-poses.json', 'poses/blocky-poses.json'].map((f) => path.join(lib, f)).filter((f) => fs.existsSync(f));
  if (!files.length) throw new Error('в библиотеке нет поз (poses/*.json)');
  return Object.assign({}, ...files.map((f) => strip(readJson(f)))) as Record<string, Json>;
}

/** Состояние одного мгновения по одному плану (место, актёры, предметы, объектив) кодом ядра. */
export function stateOf(lib: string, cast: Record<string, CastEntry>, shot: PlanShot, t = 0): SceneState {
  const episode: Episode = {
    schema: 'sancho-episode/1', id: 'studio', fps: 30, start: 0, end: Math.max(0.5, shot.dur), lead: 0, hide: [], audio: {}, rules: false, hookCheck: false,
    words: [{ i: 0, word: 'shot1', start: 0, end: 0.1 }], cast,
    shots: [{ ...(({ dur: _d, light: _l, beam: _b, fx: _f, ...s }) => s)(shot), w: 0 } as unknown as ShotSpec],
  } as Episode;
  const resolved = resolveEpisode(episode, RULES);
  if (resolved.errors.length) throw new Error(`состояние не сходится: ${resolved.errors.join('; ')}`);
  if (!fs.existsSync(path.join(lib, 'rigs.json'))) throw new Error('в библиотеке нет rigs.json');
  const ctx: EvalContext = {
    episode, resolved, poses: libraryPoses(lib) as unknown as PoseLibrary,
    rigs: readJson<{ actors: Record<string, RigMetrics> }>(path.join(lib, 'rigs.json')).actors,
    whProps: readJson<{ props: Record<string, WarehouseProp> }>(path.join(lib, 'props/metrics.json')).props,
    frame: { top: 0, head_target: 0.2, hero_target: 0.3 },
  };
  const u = Math.min(t, Math.max(0, shot.dur - 1e-3));
  const s = evaluate(ctx, u);
  // свет плана и луч солнца плана, как их кладёт render-blocky (lit)
  const lf = path.join(lib, 'lighting', `${shot.light ?? 'blocky-day'}.json`);
  if (shot.light && !fs.existsSync(lf)) throw new Error(`в библиотеке нет света ${shot.light} (lighting/${shot.light}.json)`);
  const light = fs.existsSync(lf) ? readJson<LightState>(lf) : s.light;
  const beam = shot.beam ? beamAt(shot.beam as unknown as Beam, shot.at, u) : null;
  return { ...s, light: beam ? ({ ...light, beam } as LightState) : light };
}

/** Экран рига: герой стоит в позе с лицом, состояние ядра, углы позы из библиотеки, лица героя. Без места: на небе.
 *  С `pose2` рядом стоит второй такой же герой во второй позе (две позы одним кадром движка). */
export function rigView(seriesDir: string, lib: string, hero: string, pose: string, face: string, pose2?: string, face2?: string) {
  const { series } = loadSeries(seriesDir);
  const h = series.heroes[hero];
  if (!h) throw new Error(`в серии нет героя ${hero}`);
  if (!fs.existsSync(lib)) throw new Error('библиотеки мира нет: соберите её (prep/build-lib.sh эпизода)');
  const poses = libraryPoses(lib);
  for (const p of [pose, pose2]) if (p && !poses[p]) throw new Error(`в библиотеке нет позы ${p}`);
  const ch = tryJson<{ faces: Record<string, string>; defaultFace?: string; extras?: Json[] }>(path.join(lib, 'characters', `${h.role}.json`));
  if (!ch) throw new Error(`в библиотеке нет героя ${h.role} (characters/${h.role}.json)`);
  const faces = [...new Set(Object.keys(ch.faces).map((k) => k.split('.')[0]))].sort();
  const entry = { role: h.role, outfit: (h.outfit as number) ?? 1 } as CastEntry, second = `${hero} 2`;
  const cast: Record<string, CastEntry> = pose2 ? { [hero]: entry, [second]: entry } : { [hero]: entry };
  const faceOf = (f: string | undefined) => (f && faces.includes(f) ? f : (ch.defaultFace ?? 'calm'));
  const actors: PlanShot['actors'] = pose2
    ? { [hero]: { place: [-2.35, 0, 180], pose, face: faceOf(face) }, [second]: { place: [2.35, 0, 180], pose: pose2, face: faceOf(face2) } }
    : { [hero]: { place: [0, 0, 180], pose, face: faceOf(face) } };
  const shot: PlanShot = { dur: 1, at: [0, 0, 0, 0], actors, cam: { on: hero, eye: [0, 4, 16], look: [0, 3, 0], fov: 40, auto: false } };
  const state = stateOf(lib, cast, shot, 0.9);
  const sources = ['poses/poses.json', 'poses/engine-poses.json', 'poses/blocky-poses.json'];
  const sourceOf = (p: string) => sources.filter((f) => { const j = tryJson(path.join(lib, f)); return j && p in j; }).pop() ?? '';
  const list = Object.entries(poses).map(([id, p]) => ({ id, use: String(p.use ?? ''), group: String(p.group ?? '') })).sort((a, b) => a.id.localeCompare(b.id));
  const shown = [{ pose, face: faceOf(face) }, ...(pose2 ? [{ pose: pose2, face: faceOf(face2) }] : [])].map((x) => ({ ...x, data: poses[x.pose], source: sourceOf(x.pose) }));
  return { hero, role: h.role, color: h.color, shown, faces, poses: list, state: { ...state, zone: 'none' } };
}

/** Экран места: описание места серии, лист обхода, предметы места и мгновение первого плана эпизода в этом месте. */
export function worldView(seriesDir: string, lib: string, episodeId: string, place: string) {
  const { series, root } = loadSeries(seriesDir);
  const p = series.places[place];
  if (!p) throw new Error(`в серии нет места ${place}`);
  const wf = path.join(seriesDir, 'world', p.file);
  const w = tryJson<{ _doc?: string; offset?: number[]; props?: Record<string, unknown>; lights?: unknown[]; steps?: unknown[] }>(wf);
  const zones = tryJson<{ id: string; center: number[]; bounds: { min: number[]; max: number[] }; parts: number }[]>(path.join(lib, 'zones/index.json')) ?? [];
  const zone = zones.find((z) => z.id === place) ?? null;
  const tours = p.tour ? [path.resolve(seriesDir, p.tour)] : [];
  if (p.tour) { const sunset = path.resolve(seriesDir, p.tour).replace(/\.jpg$/, '-sunset.jpg'); if (fs.existsSync(sunset)) tours.push(sunset); }
  // первый план эпизода, снятый в этом месте (центр зоны внутри места): его актёры и предметы
  let first: { act: number; n: number; state: SceneState; props: number; actors: string[]; wear: boolean } | null = null;
  const used = new Map<string, number>();
  try {
    const { dir } = findEpisode(seriesDir, episodeId);
    for (const a of readActs(dir)) a.plan.shots.forEach((s, i) => {
      if (!zone || !inZone(s.at, zone.bounds)) return;
      for (const pr of s.props ?? []) used.set(String(pr.kind), (used.get(String(pr.kind)) ?? 0) + 1);
      if (!first) {
        const st = stateOf(lib, a.plan.cast ?? {}, s, 0);
        first = { act: a.n, n: i + 1, state: st, props: (s.props ?? []).length, actors: Object.keys(s.actors), wear: Object.values(s.actors).some((x) => (x.wear ?? []).length > 0) };
      }
    });
  } catch { /* эпизода нет: место без плана */ }
  return {
    id: place, note: p.note ?? '', doc: w?._doc ?? '', file: shownPath(wf, root), legacy: !!p.legacy,
    tours: tours.filter((f) => fs.existsSync(f)).map((f) => `/proj/${shownPath(f, root)}`),
    zone, own: Object.keys(w?.props ?? {}), lights: (w?.lights ?? []).length, buildSteps: (w?.steps ?? []).length,
    used: [...used.entries()].sort((x, y) => y[1] - x[1]).map(([kind, shots]) => ({ kind, shots })),
    first,
  };
}

function inZone(at: number[] | undefined, b: { min: number[]; max: number[] }): boolean {
  const x = at?.[0] ?? 0, z = at?.[2] ?? 0;
  return x >= b.min[0] && x <= b.max[0] && z >= b.min[2] && z <= b.max[2];
}

// ---------------------------------------------------------------- сервер

const MIME: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8', '.ts': 'text/javascript; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ttf': 'font/ttf', '.wasm': 'application/wasm', '.bin': 'application/octet-stream',
};
/** что страница может взять из папки проекта: картинки и звук */
const PROJECT_FILES = new Set(['.png', '.jpg', '.wav', '.mp3']);

function inside(root: string, rel: string): string | null {
  if (rel.includes('\\') || rel.includes('\0')) return null;
  const f = path.resolve(root, '.' + path.posix.normalize('/' + rel));
  const r = path.relative(root, f);
  return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)) ? f : null;
}

const stripped = new Map<string, { mtime: number; code: string }>();
function serveTs(file: string): string {
  const st = fs.statSync(file), c = stripped.get(file);
  if (c && c.mtime === st.mtimeMs) return c.code;
  const code = stripTypeScriptTypes(fs.readFileSync(file, 'utf8'), { mode: 'strip' });
  stripped.set(file, { mtime: st.mtimeMs, code });
  return code;
}

export async function startStudio(o: { series: string; lib: string; port?: number; episode?: string }): Promise<{ url: string; close(): Promise<void> }> {
  const seriesDir = path.resolve(o.series), lib = path.resolve(o.lib);
  const { root, episodes } = loadSeries(seriesDir);
  const episode = o.episode ?? episodes[episodes.length - 1]?.id ?? '';
  let host = '';
  const mounts: [string, string, boolean][] = [
    ['/studio/', STUDIO_DIR, false], ['/src/', RENDER_SRC, false], ['/pkg/assets/', ASSETS_SRC, false], ['/pkg/schema/', SCHEMA_SRC, false],
    ['/vendor/three/', THREE_ROOT, false], ['/lib/', lib, false], ['/proj/', root, true],
  ];
  const api: Record<string, (q: URLSearchParams) => unknown> = {
    '/api/series': () => ({ ...seriesView(seriesDir, lib), episode, library: fs.existsSync(lib) }),
    '/api/episode': (q) => episodeView(seriesDir, q.get('id') ?? episode),
    '/api/shot': (q) => shotView(seriesDir, q.get('id') ?? episode, Number(q.get('act')), Number(q.get('n'))),
    '/api/rig': (q) => rigView(seriesDir, lib, q.get('hero') ?? 'JJ', q.get('pose') ?? 'stand_neutral', q.get('face') ?? 'calm', q.get('pose2') || undefined, q.get('face2') || undefined),
    '/api/world': (q) => worldView(seriesDir, lib, q.get('id') ?? episode, q.get('place') ?? 'castle'),
  };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://127.0.0.1');
    const origin = req.headers.origin;
    if (req.headers.host !== host || (origin && origin !== `http://${host}`) || req.method !== 'GET') { res.writeHead(403).end(); return; }
    const nostore = { 'cache-control': 'no-store' };
    if (u.pathname === '/' || u.pathname === '/index.html') { res.writeHead(200, { 'content-type': MIME['.html'], ...nostore }); fs.createReadStream(path.join(STUDIO_DIR, 'index.html')).pipe(res); return; }
    const fn = api[u.pathname];
    if (fn) {
      try { res.writeHead(200, { 'content-type': MIME['.json'], ...nostore }).end(JSON.stringify(fn(u.searchParams))); }
      catch (e) { res.writeHead(404, { 'content-type': MIME['.json'], ...nostore }).end(JSON.stringify({ error: (e as Error).message })); }
      return;
    }
    for (const [prefix, base, project] of mounts) {
      if (!u.pathname.startsWith(prefix)) continue;
      let f = inside(base, decodeURIComponent(u.pathname.slice(prefix.length)));
      if (f && !project && !fs.existsSync(f) && fs.existsSync(f + '.ts')) f += '.ts';
      if (!f || !fs.existsSync(f) || !fs.statSync(f).isFile()) break;
      const ext = path.extname(f);
      if (project && !PROJECT_FILES.has(ext)) break;
      const headers = { 'content-type': MIME[ext] ?? 'application/octet-stream', ...nostore };
      if (ext === '.ts') { res.writeHead(200, headers).end(serveTs(f)); return; }
      res.writeHead(200, headers);
      fs.createReadStream(f).pipe(res);
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('нет ' + u.pathname);
  });
  await new Promise<void>((r) => server.listen(o.port ?? 0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  host = `127.0.0.1:${port}`;
  return { url: `http://${host}`, close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }) };
}

/** Снимки окна студии страницей хоста рендера (тот же Chrome без окна, каким рисует движок, или окно собранной
 *  программы), 1920x1080: name=#/маршрут -> OUT_DIR/name.png. Страница сама говорит, что экран готов
 *  (document.body.dataset.ready равен маршруту). */
async function snap(url: string, out: string, routes: [string, string][]): Promise<void> {
  await import('@sancho/render/node/chrome');
  const { renderHost } = await import('@sancho/render/node/host');
  const page = await renderHost().open({ width: 1920, height: 1080 });
  try {
    fs.mkdirSync(out, { recursive: true });
    let first = true;
    for (const [name, route] of routes) {
      // первый экран загружается целиком, дальше меняется только маршрут (страница и World остаются)
      if (first) { await page.goto(`${url}/${route}`); first = false; } else await page.evaluate(`void (location.hash = ${JSON.stringify(route)})`);
      let state = '';
      for (let i = 0; i < 1200 && !/^(ready|error)/.test(state); i++) {
        await new Promise((r) => setTimeout(r, 100));
        state = await page.evaluate<string>(`(document.body && document.body.dataset.ready === ${JSON.stringify(route)} ? 'ready' : '') + (document.body && document.body.dataset.error ? 'error ' + document.body.dataset.error : '')`).catch(() => '');
      }
      await new Promise((r) => setTimeout(r, 400));
      fs.writeFileSync(path.join(out, `${name}.png`), await page.capture({ width: 1920, height: 1080, format: 'png' }));
      console.log(`${name}.png ${state || 'не дождался готовности'}`);
    }
  } finally { await page.close(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2);
  const opt = (k: string) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  const series = a[0];
  if (!series || series.startsWith('--')) { console.log('cartoon-studio.ts ПАПКА_СЕРИИ [--port N] [--lib БИБЛИОТЕКА] [--episode ID] [--snap ПАПКА имя=#/маршрут ...]'); process.exit(2); }
  const s = await startStudio({ series, lib: opt('--lib') ?? DEFAULT_LIB, port: opt('--port') ? Number(opt('--port')) : undefined, episode: opt('--episode') });
  const snapDir = opt('--snap');
  if (snapDir) {
    const routes = a.slice(a.indexOf('--snap') + 2).filter((x) => /^[\w-]+=#\//.test(x)).map((x) => [x.slice(0, x.indexOf('=')), x.slice(x.indexOf('=') + 1)] as [string, string]);
    try { await snap(s.url, path.resolve(snapDir), routes); } finally { await s.close(); }
  } else console.log(`Студия мультфильма: ${s.url}`);
}
