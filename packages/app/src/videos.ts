// «Ролики»: the episodes of the working folder with what each has (script, voice, plan, build, release) and the step
// that comes next. Read from the files a build leaves (script.json, engine/voice-ep, plan files, build-log*.json,
// gates-*.json, drafts/, release/): nothing is loaded or computed, so the list is instant and never starts a job.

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
}
export interface EpisodeRow { episode: string; title: string; variants: Variant[] }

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
  const steps: Step[] = [
    { key: 'script', name: 'Сценарий', state: o.script ? 'ok' : 'none', detail: o.script ? 'есть' : 'эпизод из плана, без сценария' },
    { key: 'voice', name: 'Голос', state: o.voice ? 'ok' : 'none', detail: o.voice === null ? 'задан в плане' : o.voice ? 'записан' : 'не записан' },
    { key: 'plan', name: 'План', state: o.plan ? 'ok' : 'none', detail: o.plan ? (o.shots ? `планов: ${o.shots}` : 'есть') : 'нет плана' },
    build,
    // why there is no release yet, when a build was made: only the whole clip with passed gates becomes one
    { key: 'release', name: 'Выпуск', state: release ? 'ok' : 'none', detail: release ? `${release.name} · ${when(release.at)}` : !log || build.state === 'bad' ? 'нет' : log.range?.shots ? 'нет: собраны части, выпуск даёт целый ролик' : gates && !gates.pass ? 'нет: ворота не пройдены' : 'нет' },
  ];
  // the review's last word on the newest video (by the version's name: every build gets a new one)
  const newest = videos[0] ?? null;
  const e = episodeDirOf(ws, id);
  const said = newest && e ? (readJson<{ plan: string; version: string; decision: 'accepted' | 'returned' }[]>(path.join(e.dir, 'engine', 'review.json')) ?? []).filter((d) => d.plan === id && d.version === `${newest.kind}/${path.basename(newest.file)}`).pop()?.decision ?? null : null;
  if (said && build.state !== 'bad' && build.state !== 'none') build.detail += said === 'accepted' ? ' · принято приёмкой' : ' · возвращено приёмкой';
  const part = !!log?.range?.shots;
  const next: Variant['next'] = o.voice === false ? { action: 'voice', text: 'Записать голос' }
    : !o.plan ? { action: 'plan', text: 'Составить план' }
    : release ? { action: 'publish', text: 'К выкладке' }
    : !videos.length || build.state === 'bad' ? { action: 'build', text: log ? 'Собрать заново' : 'Собрать' }
    : said === 'returned' ? { action: 'watch', text: 'Смотреть замечания' }
    : said === 'accepted' ? { action: 'build', text: part ? 'Собрать весь ролик' : 'Собрать выпуск' }
    : { action: 'watch', text: 'Смотреть и принимать' };
  return { id, label, steps, latest: newest, videos: videos.length, next, review: said };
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
        const voice = fs.existsSync(path.join(engine, 'voice-ep', 'paced', 'voice-map-paced.json')) || fs.existsSync(path.join(here, 'voice', 'voice-map.json'));
        const variants = [variant(ws, ep, 'автоплан', { script: true, voice, plan: true, shots: shotsOf(path.join(engine, 'plan-auto.json')) })];
        for (const f of fs.existsSync(engine) ? fs.readdirSync(engine).sort() : []) {
          const v = /^plan-([a-z][a-z0-9-]*)\.json$/.exec(f)?.[1];
          if (v && v !== 'auto') variants.push(variant(ws, `${ep}:${v}`, v === 'director' ? 'план режиссёра' : `план ${v}`, { script: true, voice, plan: true, shots: shotsOf(path.join(engine, f)) }));
        }
        const worked = (x: Variant) => x.latest?.at ?? '';
        variants.sort((a, b) => worked(b).localeCompare(worked(a)) || Number(b.id.includes(':')) - Number(a.id.includes(':')));
        out.push({ episode: ep, title: script.title ?? e.name, variants });
        continue;
      }
      const shots = path.join(here, 'shots');
      if (fs.existsSync(shots)) {
        const variants = fs.readdirSync(shots).filter((f) => f.endsWith('.json') && !f.startsWith('.')).sort()
          .map((f) => variant(ws, `${ep}/${f.slice(0, -5)}`, f.slice(0, -5), { script: false, voice: null, plan: true, shots: shotsOf(path.join(shots, f)) }));
        if (variants.length) { out.push({ episode: ep, title: readJson<{ title?: string }>(path.join(here, 'episode.json'))?.title ?? e.name, variants }); continue; }
      }
      walk(path.join(rel, e.name), depth + 1);
    }
  };
  walk('', 0);
  return out.sort((a, b) => a.episode.localeCompare(b.episode));
}
