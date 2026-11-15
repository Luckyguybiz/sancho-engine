// «Ролики»: the episodes of the working folder with what each has (script, voice, plan, build, release) and the step
// that comes next. Read from the files a build leaves (script.json, engine/voice-ep, plan files, build-log*.json,
// gates-*.json, drafts/, release/): nothing is loaded or computed, so the list is instant and never starts a job.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type StepState = 'ok' | 'none' | 'bad' | 'part';
export interface Step { key: 'script' | 'voice' | 'plan' | 'build' | 'release'; name: string; state: StepState; detail: string }
export interface VideoFile { file: string; name: string; kind: 'release' | 'draft'; bytes: number; at: string }
export interface Variant {
  /** pipeline id: "<episode>", "<episode>:director", "<episode>/<plan>" */
  id: string;
  label: string;
  steps: Step[];
  /** the newest video of this variant, when there is one */
  latest: VideoFile | null;
  videos: number;
  next: { action: 'voice' | 'plan' | 'build' | 'watch' | 'publish'; text: string };
  /** the review's last word on the newest video (engine/review.json), when it has one */
  review: 'accepted' | 'returned' | null;
  /** when the variant was built last (its build log) */
  built: string | null;
  /** its newest video that begins with the first shot: the key and the time of the hook frame's source */
  hook: { key: string; at: string } | null;
}
export interface EpisodeRow {
  episode: string; title: string; variants: Variant[];
  /** the length of the episode by its voice, seconds (null: no voice yet, or the voice is set in the plan) */
  seconds: number | null;
  /** the last thing done with the episode, by its files */
  last: { at: string; what: string } | null;
  /** the variant whose newest video gives the hook frame (thumb?id=...), with a key that changes with that video */
  hook: { id: string; key: string } | null;
}

const readJson = <T>(f: string): T | null => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) as T; } catch { return null; } };
const mp4s = (dir: string): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith('.mp4') && !n.includes('.tmp')).map((n) => path.join(dir, n)) : []);
const VARIANT = /^(.*?):([a-z][a-z0-9-]*)$/;

/** the episode folder of a pipeline id and whether it is a script episode */
export function episodeDirOf(ws: string, id: string): { dir: string; script: boolean } | null {
  const root = path.join(ws, 'episodes');
  const base = VARIANT.exec(id)?.[1] ?? id;
  if (base.split('/').some((p) => !p || p === '.' || p === '..')) return null;
  if (fs.existsSync(path.join(root, base, 'script.json'))) return { dir: path.join(root, base), script: true };
  const ep = path.dirname(id), plan = path.basename(id);
  return ep !== '.' && fs.existsSync(path.join(root, ep, 'shots', `${plan}.json`)) ? { dir: path.join(root, ep), script: false } : null;
}

/** the build folder of a pipeline id, as pipeline's openBuild lays it out */
export function buildDirOf(ws: string, id: string): string | null {
  const e = episodeDirOf(ws, id);
  if (!e) return null;
  const m = VARIANT.exec(id);
  return e.script ? path.join(e.dir, 'engine', `build${m ? `-${m[2]}` : ''}`) : path.join(e.dir, 'engine', path.basename(id));
}

/** the videos of a build folder, releases first, then drafts, each newest first */
export function videosOf(buildDir: string): VideoFile[] {
  const list = (sub: string, kind: 'release' | 'draft') => mp4s(path.join(buildDir, sub))
    .map((file) => { const st = fs.statSync(file); return { file, name: path.basename(file, '.mp4'), kind, bytes: st.size, at: st.mtime.toISOString() }; })
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : b.name.localeCompare(a.name, 'en', { numeric: true })));
  return [...list('release', 'release'), ...list('drafts', 'draft')];
}

interface BuildLog { at?: string; range?: { from: number; to: number; total: number; fps: number; shots: [number, number] | null }; release?: string | null; draft?: string; reason?: string; gates?: string; log?: { stage: string; error?: string; cached?: boolean; seconds?: number; note?: string; out?: string }[] }

/** the newest build log of a build folder (the whole clip's or a part's) */
export function latestBuildLog(buildDir: string): (BuildLog & { file: string }) | null {
  if (!fs.existsSync(buildDir)) return null;
  let best: (BuildLog & { file: string }) | null = null;
  for (const n of fs.readdirSync(buildDir)) {
    if (!/^build-log.*\.json$/.test(n)) continue;
    const j = readJson<BuildLog>(path.join(buildDir, n));
    if (j && (!best || (j.at ?? '') > (best.at ?? ''))) best = { ...j, file: path.join(buildDir, n) };
  }
  return best;
}

export interface LastBuild { at: string | null; shots: [number, number] | null; result: 'release' | 'draft' | 'stopped'; reason: string | null; stages: { stage: string; state: 'done' | 'cached' | 'error'; seconds: number | null; detail: string }[] }

/** the last build of a video as its log tells it: every stage, what came from the cache, where and why it stopped */
export function lastBuild(ws: string, id: string): LastBuild | null {
  const dir = buildDirOf(ws, id);
  const log = dir ? latestBuildLog(dir) : null;
  if (!log) return null;
  return {
    at: log.at ?? null, shots: log.range?.shots ?? null, result: log.release ? 'release' : log.draft ? 'draft' : 'stopped', reason: log.reason ?? null,
    stages: (log.log ?? []).map((x) => ({ stage: x.stage, state: x.error ? 'error' : x.cached ? 'cached' : 'done', seconds: typeof x.seconds === 'number' ? x.seconds : null, detail: x.error ?? x.note ?? '' })),
  };
}

const when = (iso: string | undefined) => (iso ? new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)) : '');
const rangeText = (r: BuildLog['range']) => (r?.shots ? `планы ${r.shots[0]}-${r.shots[1]}` : 'весь ролик');
const STAGE: Record<string, string> = { solve: 'решение планов', path: 'путь камеры', assets: 'ассеты отрезка', picture: 'кадры', finish: 'финиш', asr: 'распознавание речи', accept: 'приёмка против образца', gates: 'ворота' };

function variant(ws: string, id: string, label: string, o: { script: boolean; voice: boolean | null; plan: boolean; shots: number | null }): Variant {
  const dir = buildDirOf(ws, id);
  const videos = dir ? videosOf(dir) : [];
  const log = dir ? latestBuildLog(dir) : null;
  const release = videos.find((v) => v.kind === 'release') ?? null;
  const gates = log?.gates && dir ? readJson<{ pass?: boolean; counts?: Record<string, number> }>(path.join(dir, path.basename(log.gates))) : null;
  const failed = log?.log?.find((s) => s.error);
  const findings = gates?.counts ? Object.values(gates.counts).reduce((a, b) => a + b, 0) : 0;
  const build: Step = !log
    ? { key: 'build', name: 'Сборка', state: 'none', detail: 'ещё не собирался' }
    : failed
      ? { key: 'build', name: 'Сборка', state: 'bad', detail: `${when(log.at)} · остановилась на шаге «${STAGE[failed.stage] ?? failed.stage}»: ${String(failed.error).slice(0, 160)}` }
      : !log.draft && !log.release
        ? { key: 'build', name: 'Сборка', state: 'bad', detail: `${when(log.at)} · ${(log.reason ?? 'остановилась без файла').slice(0, 180)}` }
        : { key: 'build', name: 'Сборка', state: gates?.pass ? 'ok' : 'part', detail: `${when(log.at)} · ${rangeText(log.range)} · ${gates ? (gates.pass ? 'ворота пройдены' : `ворота не пройдены, находок ${findings}`) : 'ворота не считались'}` };
  // the review's last word on the newest video (by the version's name: every build gets a new one)
  const newest = videos[0] ?? null;
  const e = episodeDirOf(ws, id);
  const said = newest && e ? (readJson<{ plan: string; version: string; decision: 'accepted' | 'returned' }[]>(path.join(e.dir, 'engine', 'review.json')) ?? []).filter((d) => d.plan === id && d.version === `${newest.kind}/${path.basename(newest.file)}`).pop()?.decision ?? null : null;
  const steps: Step[] = [
    { key: 'script', name: 'Сценарий', state: o.script ? 'ok' : 'none', detail: o.script ? 'есть' : 'эпизод из плана, без сценария' },
    { key: 'voice', name: 'Голос', state: o.voice ? 'ok' : 'none', detail: o.voice === null ? 'задан в плане' : o.voice ? 'записан' : 'не записан' },
    { key: 'plan', name: 'План', state: o.plan ? 'ok' : 'none', detail: o.plan ? (o.shots ? `планов: ${o.shots}` : 'есть') : 'нет плана' },
    build,
    // why there is no release yet, when a build was made: only the whole clip with passed gates becomes one
    // a release is made on «Просмотр» from an accepted draft of the whole clip with passed gates (a build makes none)
    { key: 'release', name: 'Выпуск', state: release ? 'ok' : 'none', detail: release ? `${release.name} · ${when(release.at)}` : !log || build.state === 'bad' ? 'нет' : log.range?.shots ? 'нет: собраны части, выпуск даёт целый ролик' : gates && !gates.pass ? 'нет: ворота не пройдены' : said === 'accepted' && gates?.pass ? 'нет: принят, осталось сделать выпуск' : gates?.pass ? 'нет: ворота пройдены, ждёт приёмки' : 'нет' },
  ];
  if (said && build.state !== 'bad' && build.state !== 'none') build.detail += said === 'accepted' ? ' · принято приёмкой' : ' · возвращено приёмкой';
  const part = !!log?.range?.shots;
  const next: Variant['next'] = o.voice === false ? { action: 'voice', text: 'Записать голос' }
    : !o.plan ? { action: 'plan', text: 'Составить план' }
    : release ? { action: 'publish', text: 'К выкладке' }
    : !videos.length || build.state === 'bad' ? { action: 'build', text: log ? 'Собрать заново' : 'Собрать' }
    : said === 'returned' ? { action: 'watch', text: 'Смотреть замечания' }
    : said === 'accepted' ? (part ? { action: 'build', text: 'Собрать весь ролик' } : gates?.pass ? { action: 'watch', text: 'Сделать выпуск' } : { action: 'build', text: 'Собрать заново' })
    : { action: 'watch', text: 'Смотреть и принимать' };
  const first = hookSource(videos);
  return { id, label, steps, latest: newest, videos: videos.length, next, review: said, built: log?.at ?? newest?.at ?? null, hook: first && { key: first.key, at: first.at } };
}

/** the video a hook frame is cut from: the newest one that begins with the first shot (a draft of shots 13-24 has no
 *  hook in it), with a key that changes when that video does */
export function hookSource(videos: VideoFile[]): { file: string; key: string; at: string } | null {
  const v = videos.filter((x) => { const m = /-shots-(\d+)-\d+-v\d+$/.exec(x.name); return !m || m[1] === '1'; }).sort((a, b) => b.at.localeCompare(a.at))[0];
  return v ? { file: v.file, at: v.at, key: createHash('sha1').update(`${v.file}|${v.bytes}|${v.at}`).digest('hex').slice(0, 16) } : null;
}

const mtime = (f: string): string | null => { try { return fs.statSync(f).mtime.toISOString(); } catch { return null; } };

/** the last thing done with an episode: the newest of the files its steps write */
function lastAction(dir: string, variants: Variant[], extra: [string, string][]): EpisodeRow['last'] {
  const engine = path.join(dir, 'engine');
  const seen: [string | null, string][] = [
    [mtime(path.join(dir, 'script.json')), 'сценарий'], [mtime(path.join(engine, 'notes.json')), 'замечание'], [mtime(path.join(engine, 'review.json')), 'приёмка'],
    [mtime(path.join(engine, 'publish.json')), 'тексты выкладки'], ...extra.map(([f, what]): [string | null, string] => [mtime(f), what]),
    ...variants.map((v): [string | null, string] => [v.built, 'сборка']),
  ];
  let best: EpisodeRow['last'] = null;
  for (const [at, what] of seen) if (at && (!best || at > best.at)) best = { at, what };
  return best;
}

/** the variant whose newest video begins with the first shot: the hook frame is cut from it (thumbs.ts) */
function hookOf(variants: Variant[]): EpisodeRow['hook'] {
  let best: { id: string; key: string; at: string } | null = null;
  for (const v of variants) if (v.hook && (!best || v.hook.at > best.at)) best = { id: v.id, ...v.hook };
  return best && { id: best.id, key: best.key };
}

/** every episode of the working folder with its plan variants; the variant built last comes first */
export function listVideos(ws: string): EpisodeRow[] {
  const root = path.join(ws, 'episodes');
  const out: EpisodeRow[] = [];
  const shotsOf = (f: string) => readJson<{ shots?: unknown[] }>(f)?.shots?.length ?? null;
  const walk = (rel: string, depth: number) => {
    const dir = path.join(root, rel);
    if (!fs.existsSync(dir) || depth > 2) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name.startsWith('.') || e.name.startsWith('_')) continue;
      const ep = path.join(rel, e.name).split(path.sep).join('/');
      const here = path.join(dir, e.name);
      const script = readJson<{ title?: string }>(path.join(here, 'script.json'));
      if (script) {
        const engine = path.join(here, 'engine');
        const maps = [path.join(engine, 'voice-ep', 'paced', 'voice-map-paced.json'), path.join(here, 'voice', 'voice-map.json')];
        const map = maps.find((f) => fs.existsSync(f));
        const voice = !!map;
        // the length of the episode is the length of its voice (the map of the voice says it)
        const dur = map ? readJson<{ duration?: number }>(map)?.duration : undefined;
        const variants = [variant(ws, ep, 'автоплан', { script: true, voice, plan: true, shots: shotsOf(path.join(engine, 'plan-auto.json')) })];
        for (const f of fs.existsSync(engine) ? fs.readdirSync(engine).sort() : []) {
          const v = /^plan-([a-z][a-z0-9-]*)\.json$/.exec(f)?.[1];
          if (v && v !== 'auto') variants.push(variant(ws, `${ep}:${v}`, v === 'director' ? 'план режиссёра' : `план ${v}`, { script: true, voice, plan: true, shots: shotsOf(path.join(engine, f)) }));
        }
        const worked = (x: Variant) => x.latest?.at ?? '';
        variants.sort((a, b) => worked(b).localeCompare(worked(a)) || Number(b.id.includes(':')) - Number(a.id.includes(':')));
        const plans: [string, string][] = fs.existsSync(engine) ? fs.readdirSync(engine).filter((f) => /^plan-[a-z][a-z0-9-]*\.json$/.test(f)).map((f) => [path.join(engine, f), 'план']) : [];
        out.push({ episode: ep, title: script.title ?? e.name, variants, seconds: typeof dur === 'number' && dur > 0 ? dur : null, last: lastAction(here, variants, [...plans, ...(map ? [[map, 'голос'] as [string, string]] : [])]), hook: hookOf(variants) });
        continue;
      }
      const shots = path.join(here, 'shots');
      if (fs.existsSync(shots)) {
        const variants = fs.readdirSync(shots).filter((f) => f.endsWith('.json') && !f.startsWith('.')).sort()
          .map((f) => variant(ws, `${ep}/${f.slice(0, -5)}`, f.slice(0, -5), { script: false, voice: null, plan: true, shots: shotsOf(path.join(shots, f)) }));
        if (variants.length) {
          const plans = fs.readdirSync(shots).filter((f) => f.endsWith('.json') && !f.startsWith('.')).map((f): [string, string] => [path.join(shots, f), 'план']);
          out.push({ episode: ep, title: readJson<{ title?: string }>(path.join(here, 'episode.json'))?.title ?? e.name, variants, seconds: null, last: lastAction(here, variants, plans), hook: hookOf(variants) });
          continue;
        }
      }
      walk(path.join(rel, e.name), depth + 1);
    }
  };
  walk('', 0);
  return out.sort((a, b) => a.episode.localeCompare(b.episode));
}
