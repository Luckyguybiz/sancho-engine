// «Просмотр и приёмка»: one video of a build (a draft or a release) with everything tied to its time: the shots and
// their words, the findings of the gate report that judged this very file (matched by sha256), the numbers next to the
// reference, and the review notes. Shot, word and finding times are seconds of the video file; the episode's clock is
// `offset` later (a draft of shots 13-27 starts at 18.8 s of the episode). Notes keep the episode's clock, so a note
// made on a draft of some shots stands on the same frame of the whole clip and of every later version (7.3).

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { GateFinding, Note } from '@sancho/schema';
import { buildDirOf, episodeDirOf, videosOf, type VideoFile } from './videos.ts';

export interface WatchShot { label: string; n: number; t0: number; t1: number; hero: string | null; note: string | null; key: string | null; words: number[]; errors: number; notes: number }
export interface WatchWord { i: number; word: string; t0: number; t1: number }
export interface WatchFinding { t: number | null; plan: string | null; requirement: string; gate: string; severity: string; text: string }
export interface AcceptCheck { key: string; name: string; ref: number | string | null; ours: number | string | null; rule: string; pass: boolean }
export interface WatchState {
  id: string;
  title: string;
  versions: (Omit<VideoFile, 'file'> & { key: string })[];
  /** the version shown (its key), or null when the build has no video yet */
  current: string | null;
  /** the file of the version, relative to the working folder, and its sha256 (a review decision belongs to these bytes) */
  video: string | null;
  sha256: string | null;
  duration: number; fps: number; frames: number;
  /** seconds of the episode before the first frame of this file */
  offset: number;
  /** what part of the episode the file holds (frames of the episode) */
  range: { from: number; to: number; total: number; shots: [number, number] | null } | null;
  shots: WatchShot[];
  words: WatchWord[];
  report: { pass: boolean; counts: Record<string, number>; wer: number | null; loudness: { lufs: number; tp: number } | null; file: string } | null;
  /** why there is no gate report of this file */
  reportMissing: string | null;
  findings: WatchFinding[];
  accept: AcceptCheck[];
  notes: Note[];
  reference: boolean;
  /** shots and words came from the episode itself (false: only the shot starts of the report, no words) */
  detailed: boolean;
}

const shaCache = new Map<string, string>();
export function fileSha(file: string): string {
  const st = fs.statSync(file);
  const k = `${file}:${st.size}:${st.mtimeMs}`;
  let s = shaCache.get(k);
  if (!s) { s = createHash('sha256').update(fs.readFileSync(file)).digest('hex'); shaCache.set(k, s); }
  return s;
}

interface Report {
  sha256?: string; pass?: boolean; counts?: Record<string, number>; findings?: GateFinding[]; wer?: number; loudness?: { lufs: number; tp: number } | null;
  media?: { frames: number; fps: number; videoS: number };
  range?: { from: number; to: number; total: number; fps: number; shots: [number, number] | null };
  path?: { perShot?: { shot: number; label: string; t0: number }[] }; accept?: { checks?: AcceptCheck[] };
}

/** the gate report that judged this file: the copy beside a release, the build's gates-<sha12>.json, then any with its sha */
export function reportOf(video: string, buildDir: string): { report: Report; file: string } | null {
  const sha = fileSha(video);
  const tryFile = (f: string) => { try { const j = JSON.parse(fs.readFileSync(f, 'utf8')) as Report; return j.sha256 === sha ? { report: j, file: f } : null; } catch { return null; } };
  for (const f of [video.replace(/\.mp4$/i, '.gates.json'), path.join(buildDir, `gates-${sha.slice(0, 12)}.json`)]) if (fs.existsSync(f)) { const r = tryFile(f); if (r) return r; }
  for (const n of fs.existsSync(buildDir) ? fs.readdirSync(buildDir) : []) if (/^gates-.*\.json$/.test(n)) { const r = tryFile(path.join(buildDir, n)); if (r) return r; }
  return null;
}

// ------------------------------------------------------------------------------------------------------------ notes
// Until pipeline has its review operations (docs/APP.md: they are sancho-engine-app's), the notes are kept here behind
// these three functions: a list of schema Notes with the episode, <episode>/engine/notes.json.

export function notesFile(ws: string, id: string): string {
  const e = episodeDirOf(ws, id);
  if (!e) throw new Error(`нет такого ролика в рабочей папке: ${id}`);
  return path.join(e.dir, 'engine', 'notes.json');
}

export function loadNotes(ws: string, id: string): Note[] {
  const f = notesFile(ws, id);
  if (!fs.existsSync(f)) return [];
  return (JSON.parse(fs.readFileSync(f, 'utf8')) as Note[]).filter((n) => n.plan === id);
}

function saveNotes(ws: string, id: string, f: (all: Note[]) => Note[]): Note[] {
  const file = notesFile(ws, id);
  const all = fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as Note[]) : [];
  const next = f(all);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 1) + '\n');
  fs.renameSync(tmp, file);
  return next.filter((n) => n.plan === id);
}

/** a note on a moment: t is the episode's time in seconds, frame the episode's frame, shot the plan's number */
export function addNote(ws: string, id: string, o: { text: string; todo?: string; version: string | null; t: number | null; frame: number | null; shot: number | null; author?: string; now: string }): Note[] {
  const text = String(o.text ?? '').trim();
  // what is wrong, and what to do about it: the second is the task the plan step will get (docs/APP.md)
  const todo = String(o.todo ?? '').trim();
  if (!text) throw new Error('замечание пустое: напиши, что не так');
  if (text.length > 2000 || todo.length > 2000) throw new Error('замечание длиннее 2000 символов');
  const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : null);
  return saveNotes(ws, id, (all) => {
    const n = all.reduce((m, x) => Math.max(m, Number(/^n(\d+)$/.exec(x.id)?.[1] ?? 0)), 0) + 1;
    return [...all, { id: `n${n}`, plan: id, version: o.version, t: num(o.t), frame: num(o.frame), shot: num(o.shot), text, ...(todo ? { todo } : {}), status: 'open', author: o.author ?? 'приёмка', created_at: o.now } as Note];
  });
}

/** open, in work, or closed in a version (7.3: a note is closed in the version that fixed it) */
export function setNoteStatus(ws: string, id: string, noteId: string, status: Note['status'], version: string | null): Note[] {
  if (!['open', 'in_progress', 'closed'].includes(status)) throw new Error(`статус замечания: ${String(status)}`);
  let found = false;
  const out = saveNotes(ws, id, (all) => all.map((n) => {
    if (n.plan !== id || n.id !== noteId) return n;
    found = true;
    return { ...n, status, closed_version: status === 'closed' ? version : null };
  }));
  if (!found) throw new Error(`нет замечания ${noteId}`);
  return out;
}

// ----------------------------------------------------------------------------------------------- shots of the episode

export interface EpisodeShots {
  title?: string;
  shots: { label: string; n: number; t0: number; t1: number; hero: string | null; note: string | null; key: string | null }[];
  words: { i: number; word: string; start: number; end: number }[];
}
export type ShotsLoader = (ws: string, id: string) => Promise<EpisodeShots | null>;

/** the resolved shots and the words of an episode by pipeline's own loader (the one a build uses), or null when the
 *  episode cannot be loaded here (no library, no voice): the screen then shows the shot starts of the report alone */
type Ctx = {
  episode: { title?: string; cast: unknown; words: { i: number; word: string; start: number; end: number }[] };
  resolved: { shots: { n?: number; t0: number; t1: number; key?: number; cam?: { on?: string }; _note?: string }[] };
  rigs: unknown;
};
type LoadedEpisode = { ctx: Ctx; rules: { frame?: { safe?: { top: number; bottom: number; left: number; right: number }; caption_band?: number[] } } };
const loaded = new Map<string, { stamp: string; L: LoadedEpisode }>();

/** the episode as a build loads it (pipeline's own loader on the working folder), kept until its files change */
async function loadEpisodeOf(ws: string, id: string): Promise<LoadedEpisode> {
  const stamp = episodeStamp(ws, id);
  const hit = loaded.get(`${ws}|${id}`);
  if (hit && hit.stamp === stamp) return hit.L;
  const p = (await import('@sancho/pipeline')) as unknown as { loadScriptEpisode(id: string, cfg: unknown): LoadedEpisode; loadEpisode(id: string, cfg: unknown): LoadedEpisode };
  const cfg = { projectRoot: ws, productionDir: 'episodes', libraryDir: process.env.SANCHO_LIBRARY ?? '', referenceVideo: '', appPort: 0 };
  const L = episodeDirOf(ws, id)?.script ? p.loadScriptEpisode(id, cfg) : p.loadEpisode(id, cfg);
  loaded.set(`${ws}|${id}`, { stamp, L });
  return L;
}

/** the resolved shots and the words of an episode by pipeline's own loader (the one a build uses), or null when the
 *  episode cannot be loaded here (no library, no voice): the screen then shows the shot starts of the report alone */
export const pipelineShots: ShotsLoader = async (ws, id) => {
  try {
    const L = await loadEpisodeOf(ws, id);
    const { shotLabel } = (await import('@sancho/core')) as unknown as { shotLabel(s: unknown, i: number): string };
    const words = L.ctx.episode.words;
    return {
      title: L.ctx.episode.title, words,
      shots: L.ctx.resolved.shots.map((s, i) => ({ label: shotLabel(s, i), n: s.n ?? i + 1, t0: s.t0, t1: s.t1, hero: s.cam?.on ?? null, note: s._note ?? null, key: s.key !== undefined ? words[s.key]?.word ?? null : null })),
    };
  } catch { return null; }
};

export interface FrameBox { who: string; x0: number; y0: number; x1: number; y1: number }
export interface FramePlaces {
  /** the head with what it wears, and the whole body, of every actor in the frame; the camera's hero first */
  heads: FrameBox[]; bodies: FrameBox[]; hero: string | null;
  /** the zone a head must stay in (shares of the frame from each edge) and the band of the captions */
  safe: { top: number; bottom: number; left: number; right: number } | null; band: [number, number] | null;
}

/**
 * Where the actors stand in the frame at a moment of the episode: the very measure the gates judge (gates measure on
 * core's evaluate), so a frame drawn over the picture shows what a finding is about. t is the episode's time.
 */
export async function framePlaces(ws: string, id: string, t: number): Promise<FramePlaces> {
  const L = await loadEpisodeOf(ws, id);
  const core = (await import('@sancho/core')) as unknown as { evaluate(ctx: unknown, t: number): unknown };
  type Box = [number, number, number, number, boolean];
  const gates = (await import('@sancho/gates')) as unknown as { measure(state: unknown, shot: unknown, rigs: unknown, cast: unknown): { who: string; head: Box; zone?: Box; body: Box; others: { who: string; head: Box; zone?: Box; body?: Box }[] } };
  const shots = L.ctx.resolved.shots;
  const shot = shots.find((s) => t >= s.t0 - 1e-6 && t < s.t1 - 1e-6) ?? shots[shots.length - 1];
  if (!shot) return { heads: [], bodies: [], hero: null, safe: null, band: null };
  const m = gates.measure(core.evaluate(L.ctx, t), shot, L.ctx.rigs, L.ctx.episode.cast);
  const box = (who: string, b: Box | undefined): FrameBox[] => (b && b[4] && b.slice(0, 4).every((x) => Number.isFinite(x)) ? [{ who, x0: round(b[0] as number), y0: round(b[1] as number), x1: round(b[2] as number), y1: round(b[3] as number) }] : []);
  const band = L.rules.frame?.caption_band;
  return {
    hero: m.who,
    heads: [...box(m.who, m.zone ?? m.head), ...m.others.flatMap((o) => box(o.who, o.zone ?? o.head))],
    bodies: [...box(m.who, m.body), ...m.others.flatMap((o) => box(o.who, o.body))],
    safe: L.rules.frame?.safe ?? null, band: band && band.length === 2 ? [band[0], band[1]] : null,
  };
}

const cache = new Map<string, { stamp: string; value: EpisodeShots | null }>();

/** changes when the script, a plan or a solved version of the episode changes */
function episodeStamp(ws: string, id: string): string {
  const e = episodeDirOf(ws, id);
  if (!e) return '';
  const m = (f: string) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
  const engine = path.join(e.dir, 'engine');
  const plans = fs.existsSync(engine) ? fs.readdirSync(engine).filter((n) => /^(plan-|solved|staging-overrides)/.test(n)).map((n) => m(path.join(engine, n))) : [];
  return [m(path.join(e.dir, 'script.json')), m(path.join(e.dir, 'shots')), m(engine), ...plans].join(',');
}

const round = (x: number) => Math.round(x * 1000) / 1000;

/** everything the screen shows for one version of one plan id */
export async function watchState(ws: string, id: string, pick: string | null, o: { shots?: ShotsLoader; reference?: () => boolean } = {}): Promise<WatchState> {
  const buildDir = buildDirOf(ws, id);
  if (!buildDir) throw new Error(`нет такого ролика в рабочей папке: ${id}`);
  const videos = videosOf(buildDir);
  const keyOf = (v: VideoFile) => `${v.kind}/${path.basename(v.file)}`;
  const versions = videos.map(({ file: _file, ...v }) => ({ ...v, key: `${v.kind}/${v.name}.mp4` }));
  const chosen = pick ? videos.find((v) => keyOf(v) === pick) : videos[0];
  if (pick && !chosen) throw new Error(`нет такой версии: ${pick}`);
  const notes = loadNotes(ws, id);
  const reference = o.reference?.() ?? false;

  const stamp = episodeStamp(ws, id);
  let ep = cache.get(`${ws}|${id}`);
  if (!ep || ep.stamp !== stamp) { ep = { stamp, value: await (o.shots ?? pipelineShots)(ws, id) }; cache.set(`${ws}|${id}`, ep); }
  const E = ep.value;
  const title = E?.title ?? id;
  if (!chosen) return { id, title, versions, current: null, video: null, sha256: null, duration: 0, fps: 30, frames: 0, offset: 0, range: null, shots: [], words: [], report: null, reportMissing: null, findings: [], accept: [], notes, reference, detailed: !!E };

  const found = reportOf(chosen.file, buildDir);
  const r = found?.report;
  const fps = r?.range?.fps ?? r?.media?.fps ?? 30;
  let offset = 0, duration = 0;
  let range: WatchState['range'] = null;
  if (r?.range && Number.isFinite(r.range.from) && Number.isFinite(r.range.to)) {
    offset = r.range.from / fps; duration = (r.range.to - r.range.from) / fps;
    range = { from: r.range.from, to: r.range.to, total: r.range.total, shots: r.range.shots };
  } else if (E?.shots.length) {
    // no report of this file: the part of the episode by the file's name (…-shots-13-27-v2), else the whole clip
    const m = /-shots-(\d+)-(\d+)-v\d+$/.exec(chosen.name);
    const part = m ? E.shots.filter((s) => s.n >= Number(m[1]) && s.n <= Number(m[2])) : E.shots;
    if (part.length) {
      offset = Math.min(...part.map((s) => s.t0)); duration = Math.max(...part.map((s) => s.t1)) - offset;
      range = { from: Math.round(offset * fps), to: Math.round((offset + duration) * fps), total: Math.round(Math.max(...E.shots.map((s) => s.t1)) * fps), shots: m ? [Number(m[1]), Number(m[2])] : null };
    }
  } else if (r?.media) duration = r.media.videoS;
  const inside = (t: number) => t >= offset - 1e-6 && t < offset + duration - 1e-6;

  let shots: WatchShot[] = [];
  let words: WatchWord[] = [];
  if (E && duration > 0) {
    words = E.words.filter((w) => inside(w.start)).map((w) => ({ i: w.i, word: w.word, t0: round(w.start - offset), t1: round(Math.min(w.end, offset + duration) - offset) }));
    shots = E.shots.filter((s) => s.t1 > offset + 1e-6 && s.t0 < offset + duration - 1e-6).map((s) => ({
      label: s.label, n: s.n, t0: round(Math.max(0, s.t0 - offset)), t1: round(Math.min(duration, s.t1 - offset)), hero: s.hero, note: s.note, key: s.key,
      words: E.words.filter((w) => w.start >= s.t0 - 1e-6 && w.start < s.t1 - 1e-6 && inside(w.start)).map((w) => w.i), errors: 0, notes: 0,
    }));
  } else if (r?.path?.perShot?.length) {
    const ps = r.path.perShot;
    shots = ps.map((s, i) => ({ label: s.label, n: s.shot, t0: round(Math.max(0, s.t0 - offset)), t1: round(i + 1 < ps.length ? ps[i + 1].t0 - offset : duration), hero: null, note: null, key: null, words: [], errors: 0, notes: 0 }));
  }
  const findings: WatchFinding[] = (r?.findings ?? [])
    .map((f) => ({ t: f.t === undefined ? null : round(Math.min(Math.max(0, f.t - offset), duration)), plan: f.plan ?? (f.shot !== undefined ? String(f.shot) : null), requirement: f.requirement, gate: f.gate, severity: f.severity, text: f.text }))
    .sort((a, b) => (a.t ?? Infinity) - (b.t ?? Infinity) || a.requirement.localeCompare(b.requirement, 'ru', { numeric: true }));
  for (const s of shots) {
    s.errors = findings.filter((f) => f.severity === 'error' && (f.plan === s.label || (f.plan === null && f.t !== null && f.t >= s.t0 && f.t < s.t1))).length;
    s.notes = notes.filter((n) => n.status !== 'closed' && n.t !== null && n.t - offset >= s.t0 - 1e-6 && n.t - offset < s.t1 - 1e-6).length;
  }
  return {
    id, title, versions, current: keyOf(chosen), video: path.relative(ws, chosen.file).split(path.sep).join('/'), sha256: fileSha(chosen.file),
    duration: round(duration), fps, frames: range ? range.to - range.from : r?.media?.frames ?? 0, offset: round(offset), range,
    shots, words,
    report: r ? { pass: r.pass === true, counts: r.counts ?? {}, wer: r.wer ?? null, loudness: r.loudness ?? null, file: path.basename(found!.file) } : null,
    reportMissing: r ? null : 'у этой версии нет отчёта ворот: он убран или версия собрана не здесь',
    findings, accept: r?.accept?.checks ?? [], notes, reference, detailed: !!E,
  };
}
