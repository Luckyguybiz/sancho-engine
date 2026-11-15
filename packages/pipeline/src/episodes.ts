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
/** the step «build» of a plan variant: the newest whole or partial build, its range in seconds (null: the whole episode),
 *  whether its gates passed, how many errors, the video it made */
export interface BuildStepInfo extends StepInfo { at?: string; range?: [number, number] | null; pass?: boolean | null; findings?: number; video?: string | null }
/** a plan of the episode (the autoplan or a director's plan-<variant>.json): its id for the operations and its own build,
 *  review and release (desktop, 15 Nov: granny-loud:director builds apart from the autoplan) */
export interface VariantInfo { id: string; variant: string; steps: { build: BuildStepInfo; review: StepInfo; release: StepInfo }; next: 'build' | 'review' | 'release' | null }
export interface EpisodeInfo {
  id: string; title: string; dir: string;
  /** the length by the voice, seconds */
  seconds: number | null;
  /** the last action: the journal's last entry, or by the files when the journal is empty */
  last: { at: string; op: string; actor: string } | null;
  variants: VariantInfo[];
  /** the episode's steps: script and voice are shared, plan says which plans there are, build, review and release are
   *  those of the variant built last */
  steps: Record<StepName, StepInfo>;
  next: StepName | null;
}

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
/** the decisions; the window's older records (desktop's .dmg before the operations: plan, version, sha256, decision, at,
 *  by only) read with what they lack as unknown, so a decision taken there is not lost */
export const readDecisions = (dir: string): ReviewDecision[] => (readJson<Partial<ReviewDecision>[]>(reviewFile(dir)) ?? [])
  .filter((d) => d && d.version && d.decision)
  .map((d) => ({ plan: d.plan ?? '', version: d.version!, sha256: d.sha256 ?? '', decision: d.decision!, at: d.at ?? '', by: d.by ?? '', gates_pass: d.gates_pass ?? null, open_notes: d.open_notes ?? 0, whole: d.whole ?? true }));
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
  const names = fs.existsSync(eng) ? fs.readdirSync(eng).map((f) => /^plan-([a-z][a-z0-9-]*)\.json$/.exec(f)?.[1]).filter((x): x is string => !!x).sort() : [];
  if (names.length) steps.plan = names.some((v) => v !== 'auto') ? { state: 'done', note: names.join(', ') } : { state: 'waiting', note: 'автоплан, постановки нет' };
  const decisions = readDecisions(dir), notes = readNotes(dir);
  const open = notes.filter((n) => n.status !== 'closed').length;
  // every plan with its own build folder (engine/build for the autoplan, engine/build-<variant>), and a build folder whose
  // plan file is gone
  const vnames = [...new Set([...names, ...buildDirs(dir).map((b) => b.variant || 'auto')])];
  const variants: VariantInfo[] = vnames.map((v) => {
    const bdir = path.join(eng, v === 'auto' ? 'build' : `build-${v}`);
    const vid = v === 'auto' ? id : `${id}:${v}`;
    let build: BuildStepInfo = { state: 'none' };
    const m = readJson<{ pid: number; at: string; range?: string }>(path.join(bdir, 'build-running.json'));
    const log = readJson<{ at: string; release?: string | null; draft?: string; reason?: string; gates?: string; range?: { from: number; to: number; total: number; fps: number } }>(path.join(bdir, 'build-log.json'));
    let video: string | null = null;
    if (log) {
      video = log.release ?? log.draft ?? null;
      const r = log.range;
      const range: [number, number] | null = r && r.fps && (r.from > 0 || r.to < r.total) ? [+(r.from / r.fps).toFixed(2), +(r.to / r.fps).toFixed(2)] : null;
      const g = log.gates ? readJson<{ pass?: boolean; counts?: Record<string, number> }>(path.isAbsolute(log.gates) ? log.gates : path.join(cfg.projectRoot, log.gates)) : null;
      const findings = g?.counts ? Object.values(g.counts).reduce((n, x) => n + x, 0) : undefined;
      build = { state: video ? 'done' : 'error', note: video ? path.basename(video) : (log.reason ?? '').slice(0, 300), at: log.at, range, pass: g?.pass ?? null, ...(findings !== undefined ? { findings } : {}), video };
    }
    if (m && alive(m.pid)) build = { ...build, state: 'running', note: `идёт сборка${m.range ? `, ${m.range}` : ''}` };
    // review: the decision on this variant's newest video
    let review: StepInfo = { state: 'none' };
    if (video) {
      const name = path.basename(video);
      const last = [...decisions].reverse().find((d) => d.version.endsWith(`/${name}`));
      review = last?.decision === 'accepted' ? { state: 'done', note: 'принят' } : last ? { state: 'waiting', note: `возвращён${open ? `, замечаний ${open}` : ''}` } : { state: 'waiting', note: open ? `ждёт решения, замечаний ${open}` : 'ждёт решения' };
    }
    // release: a file in this variant's release folder
    const rel = fs.existsSync(path.join(bdir, 'release')) ? fs.readdirSync(path.join(bdir, 'release')).filter((f) => f.endsWith('.mp4')).sort() : [];
    const release: StepInfo = rel.length ? { state: 'done', note: rel[rel.length - 1] } : { state: 'none' };
    const vsteps = { build, review, release };
    const next = (['build', 'review', 'release'] as const).find((k) => vsteps[k].state !== 'done') ?? null;
    return { id: vid, variant: v, steps: vsteps, next };
  });
  // the episode's build, review and release: those of the variant built last (a running build first)
  const lastBuilt = [...variants].sort((x, y) => (x.steps.build.state === 'running' ? 1 : 0) - (y.steps.build.state === 'running' ? 1 : 0) || String(x.steps.build.at ?? '').localeCompare(String(y.steps.build.at ?? ''))).pop();
  if (lastBuilt && lastBuilt.steps.build.state !== 'none') {
    const b = lastBuilt.steps.build;
    steps.build = { state: b.state, ...(b.note ? { note: `${lastBuilt.variant === 'auto' ? 'автоплан' : lastBuilt.variant}: ${b.note}` } : {}) };
    steps.review = lastBuilt.steps.review;
  }
  const rv = variants.find((v) => v.steps.release.state === 'done');
  if (rv) steps.release = rv.steps.release;
  // the length by the voice; the last action
  const vm = readJson<{ duration?: number }>(voiceMap);
  const seconds = vm?.duration ? +vm.duration.toFixed(2) : null;
  let last: EpisodeInfo['last'] = null;
  const journal = path.join(eng, 'operations.jsonl');
  if (fs.existsSync(journal)) {
    const lines = fs.readFileSync(journal, 'utf8').trim().split('\n');
    for (let k = lines.length - 1; k >= 0 && !last; k--) { try { const e = JSON.parse(lines[k]) as { at: string; op: string; actor: string }; if (e.at && e.op) last = { at: e.at, op: e.op, actor: e.actor ?? '' }; } catch { /* a broken line */ } }
  }
  if (!last) {
    const files: [string, string][] = [[reviewFile(dir), 'review.decide'], [notesFile(dir), 'review.note'], ...variants.map((v) => [path.join(eng, v.variant === 'auto' ? 'build' : `build-${v.variant}`, 'build-log.json'), 'build.run'] as [string, string]), ...names.map((v) => [path.join(eng, `plan-${v}.json`), 'plan'] as [string, string])];
    for (const [f, op] of files) { try { const at = fs.statSync(f).mtime.toISOString(); if (!last || at > last.at) last = { at, op, actor: 'по файлам' }; } catch { /* none */ } }
  }
  const next = STEPS.find((s) => steps[s].state !== 'done') ?? null;
  return { id, title: script?.title ?? path.basename(dir), dir, seconds, last, variants, steps, next };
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
