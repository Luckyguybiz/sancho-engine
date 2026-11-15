// The episodes of the working folder and where each stands on the way of a video (docs/APP.md, screen «Ролики»): script,
// voice, plan, build, review, release. Read from the files of the episode folder only, so the window, the command and an
// agent see the same state.
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from './load.ts';
import type { Note } from '@sancho/schema';
import { parseScriptId, loadLocked } from './script.ts';

export type StepState = 'none' | 'running' | 'waiting' | 'done' | 'error';
export interface StepInfo { state: StepState; note?: string }
export type StepName = 'script' | 'voice' | 'plan' | 'build' | 'review' | 'release';
export const STEPS: StepName[] = ['script', 'voice', 'plan', 'build', 'review', 'release'];
export interface EpisodeInfo { id: string; title: string; dir: string; variants: string[]; steps: Record<StepName, StepInfo>; next: StepName | null }

/** the folder of an episode: production/<...>/<slug> of a script (with or without :variant), production/<episode> of a plan */
export function episodeDir(id: string, cfg = loadConfig()): string {
  const base = parseScriptId(id).base;
  const asScript = path.join(cfg.projectRoot, cfg.productionDir, base);
  if (fs.existsSync(path.join(asScript, 'script.json'))) return asScript;
  return path.join(cfg.projectRoot, cfg.productionDir, base.split('/')[0]);
}

const readJson = <T>(f: string): T | null => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) as T; } catch { return null; } };
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** the build folders of an episode (engine/build, engine/build-<variant>) with their full-episode journals */
export function buildDirs(dir: string): { dir: string; variant: string }[] {
  const eng = path.join(dir, 'engine');
  if (!fs.existsSync(eng)) return [];
  return fs.readdirSync(eng, { withFileTypes: true }).filter((e) => e.isDirectory() && /^build(-[a-z][a-z0-9-]*)?$/.test(e.name)).map((e) => ({ dir: path.join(eng, e.name), variant: e.name === 'build' ? '' : e.name.slice(6) }));
}

/** The decision of the review on a version, as the screen «Просмотр и приёмка» keeps it (packages/app, desktop, 15 Nov):
 *  <episode>/engine/review.json, a list, the newest last, nothing rewritten; a decision belongs to the bytes of the file */
export interface ReviewDecision {
  /** the video: a pipeline id */
  plan: string;
  /** "draft/<file>.mp4" or "release/<file>.mp4" */
  version: string;
  sha256: string;
  decision: 'accepted' | 'returned';
  at: string;
  by: string;
  gates_pass: boolean | null;
  open_notes: number;
  whole: boolean;
}
export const reviewFile = (dir: string) => path.join(dir, 'engine', 'review.json');
/** the remarks of the review: a list of schema Notes with the episode (t is the episode's time, shot the plan's number) */
export const notesFile = (dir: string) => path.join(dir, 'engine', 'notes.json');
export const readDecisions = (dir: string): ReviewDecision[] => readJson<ReviewDecision[]>(reviewFile(dir)) ?? [];
export const readNotes = (dir: string): Note[] => readJson<Note[]>(notesFile(dir)) ?? [];
/** a list written whole through a temporary file */
export function writeList(file: string, list: unknown[]): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(list, null, 1) + '\n');
  fs.renameSync(tmp, file);
}

/** the state of one episode folder (a folder with script.json) */
export function episodeInfo(dir: string, cfg = loadConfig()): EpisodeInfo {
  const id = path.relative(path.join(cfg.projectRoot, cfg.productionDir), dir).split(path.sep).join('/');
  const script = readJson<{ title?: string }>(path.join(dir, 'script.json'));
  const eng = path.join(dir, 'engine');
  const steps = Object.fromEntries(STEPS.map((s) => [s, { state: 'none' } as StepInfo])) as Record<StepName, StepInfo>;
  // script: the approved text with its sum
  const locked = loadLocked(dir);
  steps.script = !locked ? { state: 'waiting', note: 'текст не утверждён' } : 'error' in locked ? { state: 'error', note: locked.error } : { state: 'done', note: locked.file };
  // voice: the take with its word map
  const voiceMap = path.join(eng, 'voice-ep', 'paced', 'voice-map-paced.json');
  if (fs.existsSync(voiceMap)) { const d = readJson<{ duration?: number }>(voiceMap); steps.voice = { state: 'done', note: d?.duration ? `${d.duration.toFixed(1).replace('.', ',')} с` : undefined }; }
  // plan: the variants of the plan
  const variants = fs.existsSync(eng) ? fs.readdirSync(eng).map((f) => /^plan-([a-z][a-z0-9-]*)\.json$/.exec(f)?.[1]).filter((x): x is string => !!x).sort() : [];
  if (variants.length) steps.plan = variants.some((v) => v !== 'auto') ? { state: 'done', note: variants.join(', ') } : { state: 'waiting', note: 'автоплан, постановки нет' };
  // build: the newest journal of a whole episode over the build folders; a marker of a running build with a live process
  let newest: { at: string; log: { release?: string | null; draft?: string; reason?: string }; dir: string } | null = null;
  let running: string | null = null;
  for (const b of buildDirs(dir)) {
    const m = readJson<{ pid: number; at: string; range?: string }>(path.join(b.dir, 'build-running.json'));
    if (m && alive(m.pid)) running = `${b.variant || 'автоплан'}${m.range ? `, ${m.range}` : ''}`;
    const log = readJson<{ at: string; release?: string | null; draft?: string; reason?: string }>(path.join(b.dir, 'build-log.json'));
    if (log && (!newest || log.at > newest.at)) newest = { at: log.at, log, dir: b.dir };
  }
  if (running) steps.build = { state: 'running', note: running };
  else if (newest) steps.build = newest.log.release ? { state: 'done', note: path.basename(newest.log.release) } : newest.log.draft ? { state: 'done', note: path.basename(newest.log.draft) } : { state: 'error', note: (newest.log.reason ?? '').slice(0, 300) };
  // review: the decision on the newest video; open remarks
  const video = newest?.log.release ?? newest?.log.draft;
  if (video) {
    const name = path.basename(video);
    const last = [...readDecisions(dir)].reverse().find((d) => d.version.endsWith(`/${name}`));
    const open = readNotes(dir).filter((n) => n.status !== 'closed').length;
    steps.review = last?.decision === 'accepted' ? { state: 'done', note: 'принят' } : last ? { state: 'waiting', note: `возвращён${open ? `, замечаний ${open}` : ''}` } : { state: 'waiting', note: open ? `ждёт решения, замечаний ${open}` : 'ждёт решения' };
  }
  // release: a file in a release folder
  const releases = buildDirs(dir).flatMap((b) => (fs.existsSync(path.join(b.dir, 'release')) ? fs.readdirSync(path.join(b.dir, 'release')).filter((f) => f.endsWith('.mp4')) : []));
  if (releases.length) steps.release = { state: 'done', note: releases.sort().pop() };
  const next = STEPS.find((s) => steps[s].state !== 'done') ?? null;
  return { id, title: script?.title ?? path.basename(dir), dir, variants, steps, next };
}

/** every episode of the working folder: the folders with script.json, one or two levels under the production folder */
export function listEpisodes(cfg = loadConfig()): EpisodeInfo[] {
  const root = path.join(cfg.projectRoot, cfg.productionDir);
  if (!fs.existsSync(root)) return [];
  const out: string[] = [];
  for (const a of fs.readdirSync(root, { withFileTypes: true })) {
    if (!a.isDirectory() || a.name.startsWith('_') || a.name.startsWith('.')) continue;
    const da = path.join(root, a.name);
    if (fs.existsSync(path.join(da, 'script.json'))) { out.push(da); continue; }
    for (const b of fs.readdirSync(da, { withFileTypes: true })) if (b.isDirectory() && !b.name.startsWith('_') && fs.existsSync(path.join(da, b.name, 'script.json'))) out.push(path.join(da, b.name));
  }
  return out.sort().map((d) => episodeInfo(d, cfg));
}
