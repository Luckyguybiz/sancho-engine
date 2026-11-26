// A whole video on the own renderer: frames from a pure state function, one segment per shot, several workers
// (headless pages) in parallel, a cache of finished segments keyed by the hash of everything that makes the pixels:
// the shot's states, the library manifest, the renderer code, three, Chrome, ffmpeg and the encoder settings, the mode.
// A frame that lacks an asset stops the job (4.2) unless the job is an explicit preview. Segments join without
// re-encoding only when their streams match; the final frame count is checked.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SceneState } from '@sancho/schema';
import { HeadlessRenderer } from '@sancho/render/node/headless';
import type { Tune } from '@sancho/render/browser/world';
import '@sancho/render/node/chrome'; // the default render host when the program registers none
import { renderHost } from '@sancho/render/node/host';
import { Encoder, codecArgs, concat, countFrames, ffmpegVersion, type Overlay, type Quality, type X264 } from '@sancho/render/node/encode';
import { budget, waitForBudget } from '@sancho/render/node/resources';
import { pageModules } from '@sancho/render/node/server';
import { heavySlot, tryProgram, webgpuFlags } from '@sancho/platform';
import { REPO_ROOT } from '@sancho/assets/library-dir';
import { libraryDeps, stateNames } from './library-deps.ts';

export interface ShotRange { id: string; start: number; end: number } // frames [start, end)

/** The one place of the segment cache (keys by content, shared by every tree and by `sancho build --backend own`):
 *  .cache/segments of the checkout, or SANCHO_SEGMENTS. */
export function segmentsDir(o: { root?: string } = {}): string {
  if (process.env.SANCHO_SEGMENTS && !o.root) return path.resolve(process.env.SANCHO_SEGMENTS);
  return path.join(o.root ?? REPO_ROOT, '.cache', 'segments');
}

export interface VideoJob {
  library: string;
  frames: number;
  fps: number;
  state: (frame: number) => SceneState;
  shots: ShotRange[];
  out: string;
  cacheDir: string;
  quality?: Quality;
  /** a master: libx264 by a constant quality instead of the machine's encoder; the segments are the film's one lossy
   *  generation and join by a copy of the stream */
  x264?: X264;
  /** words of the picture (pictures of the frame's size with a transparent ground), each over the frames [from, to) of
   *  the whole video; laid over the frames in the run that encodes a segment, so they are part of the segment's key */
  overlays?: Overlay[];
  workers?: number;
  width?: number;
  height?: number;
  fonts?: Record<string, string>;
  /** models the plan hides (hide_models), names or dotted paths from Workspace */
  hide?: string[];
  /** final (default): a frame without an asset stops the job with 4.2; preview: stand-ins and a mark on the frame */
  mode?: 'final' | 'preview';
  /** exact keys of known gaps the job accepts on purpose, each with its reason in the plan (an actor in the air over
   *  a pit: `ground <actor>`); never a pattern */
  accept?: string[];
  /** the accepted gaps that enter a segment's key (default: all of `accept`, as before). A plan's list also names the
   *  misses of the standard it explains (`frozen JJ`, `wall MIK`): the page never raises those, yet every new one
   *  changed the key of every shot of the plan and the whole part was drawn again (26 Nov 2026: 44 of 181 commits
   *  of ten beach plans). With `keyAccept` only the gaps the page can raise are in the key (pageGaps), and a segment
   *  kept under the key of the whole list is taken over without a render (adoptSegment). A function names the gaps
   *  of one shot: a gap accepted in one shot (`ground JJ@430`) then changes the key of that shot alone, not of the film. */
  keyAccept?: string[] | ((shot: ShotRange) => string[]);
  /** the key of a segment takes of the library what the shot draws with (library-deps.ts), not its whole manifest: a
   *  prop added to the library then leaves the segments without it as they are. A segment kept under the key of the
   *  whole manifest is taken over without a render. */
  keyLibrary?: boolean;
  /** the keys of the shots of this very job counted before (memo.ts, keysMemo): a shot found there is not evaluated
   *  frame by frame again to be keyed; a shot counted now is put there. The caller answers for the print: the same
   *  plan, engine, library, size, tune and named files. */
  keysKept?: { get(shot: string, count: number): { key: string; whole?: string; prior?: string } | undefined; set(shot: string, count: number, v: { key: string; whole?: string; prior?: string }): void };
  /** look constants over the library's own and the defaults */
  tune?: Partial<Tune>;
  onProgress?: (p: { done: number; total: number; shot: string; cached: boolean }) => void;
  /** hears why the render waits before its pages start (not enough free memory for one page); default: a line to stdout */
  onWait?: (why: string) => void;
  /** how long to wait for the memory of one page before giving up, ms (default an hour) */
  memoryWaitMs?: number;
  /** free memory in GB instead of the machine's own figure (tests) */
  freeGB?: () => number;
  /** stops the render (the «Остановить» button): renderVideo rejects with the signal's reason. Waiting for the heavy
   *  slot or for memory ends at once; a page finishes its current frame, takes no other, and closes; the segment under
   *  way is dropped with its temporary file. Finished segments stay in the cache, a rerun goes on from them. */
  signal?: AbortSignal;
}

export interface VideoResult {
  out: string; frames: number; workers: number; reason: string; seconds: number; msPerFrame: number; codec: string;
  shots: { id: string; frames: number; cached: boolean; seconds: number; file: string }[];
}

const RENDER_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.resolve('@sancho/render/node/headless'))), '..');

/** The sources that make the pixels of a frame (DEFECTS К2, audit К-5): every module the render page loads, followed
 *  along its imports from the entry (pageModules: the page, the scene, and what it takes from assets and schema), and how
 *  a frame gets out of the page and into the stream (headless, server, encode). Orchestration (own/src), sheets,
 *  comparisons, tools and the Chrome process plumbing do not change a pixel, so an edit to them keeps the segments. */
export function rendererSources(): string[] {
  const node = ['headless.ts', 'server.ts', 'encode.ts'].map((f) => path.join(RENDER_SRC, 'node', f));
  return [...new Set([...pageModules(), ...node])];
}

/** the fonts a frame is drawn with unless the job names its own (family -> path inside the library); in the shot key */
export const DEFAULT_FONTS: Readonly<Record<string, string>> = { SanchoBlack: 'fonts/Montserrat-Black.ttf', SanchoBold: 'fonts/Montserrat-Bold.ttf' };

/** three's version from its package.json (the module entry sits under build/). */
function threeVersion(): string {
  for (let d = path.dirname(fileURLToPath(import.meta.resolve('three'))); d !== path.dirname(d); d = path.dirname(d)) {
    const p = path.join(d, 'package.json');
    if (fs.existsSync(p)) { const j = JSON.parse(fs.readFileSync(p, 'utf8')) as { name?: string; version?: string }; if (j.name === 'three') return j.version ?? '?'; }
  }
  throw new Error('не найдена версия three');
}

/** The files of a library the render page never loads: the poses and the grips of props are read by the engine in node
 *  and reach a frame only through its states, which are in every segment's key already. A library built again for a
 *  new pose or a new grip (the beach, 25 Nov 2026: 2 of 3003 entries, poses/blocky-poses.json and props/metrics.json)
 *  made every segment of the film stale. */
const STATE_ONLY = (p: string) => p.startsWith('poses/') || p === 'props/metrics.json';

/** the manifest's text without the files only the states read (the whole text when it is not a manifest of entries) */
export function pageManifest(text: string): string {
  try {
    const j = JSON.parse(text) as { entries?: { path?: string }[] };
    if (!Array.isArray(j.entries)) return text;
    return JSON.stringify({ ...j, entries: j.entries.filter((e) => !(typeof e.path === 'string' && STATE_ONLY(e.path))) });
  } catch { return text; }
}

/** Hash of everything that changes pixels or the stream besides the states: the sources that make the pixels
 *  (rendererSources), the GPU switches Chrome starts with, the library manifest and index, three, Chrome, ffmpeg and the
 *  encoder settings (audit К2). */
export function rendererKey(library: string, v: { browser: string; ffmpeg: string; encoder: string; three?: string }, read: (file: string) => Buffer = (f) => fs.readFileSync(f), withLibrary = true): string {
  const h = createHash('sha256');
  const pkgs = path.resolve(RENDER_SRC, '..', '..');
  for (const p of rendererSources()) h.update(path.relative(pkgs, p)).update(read(p));
  h.update(webgpuFlags().join(' ')).update((renderHost().flags?.() ?? []).join(' '));
  const m = path.join(library, 'manifest.json');
  if (!fs.existsSync(m)) throw new Error(`4.2: у библиотеки ${library} нет manifest.json, рендер без него не кэшируется`);
  // (withLibrary false: the library enters the key of each shot by what the shot draws with, keyLibrary)
  if (withLibrary) {
    h.update(pageManifest(fs.readFileSync(m, 'utf8')));
    for (const f of ['library.json']) if (fs.existsSync(path.join(library, f))) h.update(fs.readFileSync(path.join(library, f)));
  }
  h.update(`three ${v.three ?? threeVersion()}|${v.browser}|${v.ffmpeg}|${v.encoder}`);
  return h.digest('hex').slice(0, 16);
}

/** The value of a promise, unless `signal` stops the wait first: then it rejects with the signal's reason, and what the
 *  promise brings later is handed to `late` (a slot taken after the stop must be given back). */
function untilStopped<T>(p: Promise<T>, signal: AbortSignal | undefined, late: (v: T) => void): Promise<T> {
  if (!signal) return p;
  if (signal.aborted) { void p.then(late, () => undefined); return Promise.reject(signal.reason); }
  return new Promise<T>((resolve, reject) => {
    let over = false;
    const stop = () => { over = true; reject(signal.reason); };
    signal.addEventListener('abort', stop, { once: true });
    p.then((v) => { signal.removeEventListener('abort', stop); if (over) late(v); else resolve(v); }, (e) => { signal.removeEventListener('abort', stop); if (!over) reject(e); });
  });
}

/** The frames of a video's first stream. An mp4 names them in its index (`nb_frames`, read without decoding): a cached
 *  segment is checked in milliseconds instead of being decoded whole again (a film of 690 segments spent minutes on
 *  it before a frame was drawn); a container without that count is decoded and counted (countFrames). Kept here, not
 *  in encode.ts, which is part of every segment's key. */
export function framesOf(file: string): number {
  const r = tryProgram('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=nb_frames', '-of', 'csv=p=0', file]);
  const head = r.stdout.trim();
  if (r.status === 0 && /^\d+$/.test(head) && Number(head) > 0) return Number(head);
  return countFrames(file);
}

/** numbers of a state in a key to five places: a shot computed at another place of the film (its seconds counted from
 *  another start) differs from itself in the last bits of its floats, and that is not a picture of its own */
/** ...and the number of the shot in the film is not a picture either: a state names its shot (`shot`), and the game's
 *  particles of a shot are named after it (`game<number>`). With the number in the key a shot put in earlier in the film
 *  (a fit to the takes gives a long line a second angle) drew every shot after it anew. */
// (a number on the very edge of the fifth place, 4.746875, went up or down by the last bit of its float: it is taken to
// nine places first, where the float's own noise ends, and from there to five)
const keyNumber = (k: string, v: unknown) => (typeof v === 'number' ? (Math.abs(v) < 4e6 ? Math.round(Math.round(v * 1e9) / 1e4) / 1e5 : Math.round(v * 1e5) / 1e5)
  : typeof v !== 'string' ? v : k === 'shot' ? undefined : k === 'id' && /^game\d+$/.test(v) ? 'game' : v);

/** The frames of a cached segment: its count beside it (<key>.frames, written as the segment takes its name), else read
 *  from the file once and written beside it. A film of 690 segments asked ffprobe 690 times on every run (~65 ms each) */
export function segmentFrames(file: string): number {
  const side = file.replace(/\.mp4$/, '.frames');
  try { if (fs.statSync(side).mtimeMs >= fs.statSync(file).mtimeMs) { const n = Number(fs.readFileSync(side, 'utf8')); if (n > 0) return n; } } catch { /* no count beside it yet */ }
  const n = framesOf(file);
  try { fs.writeFileSync(side, String(n)); } catch { /* read again next time */ }
  return n;
}

export function shotKey(states: Iterable<SceneState>, base: string, extra: string): string {
  return shotKeys(states, base, [extra])[0];
}

/** The keys of one shot for several `extra` texts in one pass over its states (making a state and its text is the
 *  cost of a key; a second hash over the same text is nearly free). */
export function shotKeys(states: Iterable<SceneState>, base: string, extras: readonly string[]): string[] {
  const hs = extras.map((extra) => createHash('sha256').update(base).update(extra).update('|key 2'));
  for (const s of states) { const text = JSON.stringify(s, keyNumber); for (const h of hs) h.update(text); }
  return hs.map((h) => h.digest('hex').slice(0, 20));
}

/** The gaps a page can raise, by their first word (world.ts, library.ts: what a frame names in `missing`). The misses
 *  of the standard and the gaps only a check of the plan finds (frozen, wall, slide, idle, empty...) are not among them. */
const PAGE_GAP = /^(ground|mesh|image|prop|zone|character|outfit|accessory|approx|union|light|sky|font|face)(\s|$)/;
export const pageGaps = (accept: readonly string[]): string[] => accept.filter((g) => PAGE_GAP.test(g));

/** A segment kept under an older key of the same picture (`legacy`) is taken over under `key` without a render: a
 *  hard link (no bytes copied; the older engine in another tree still finds its own name), a copy where links are not
 *  allowed. True when the segment is there under `key` afterwards. */
export function adoptSegment(dir: string, key: string, legacy: string): boolean {
  const file = path.join(dir, `${key}.mp4`), old = path.join(dir, `${legacy}.mp4`);
  if (fs.existsSync(file)) return true;
  if (key === legacy || !fs.existsSync(old)) return false;
  // (never over a file that is there: two runs may take the same segment over at one moment, and a copy written over
  // a link to the very file it copies would cut that file short)
  try { fs.linkSync(old, file); } catch {
    if (fs.existsSync(file)) return true;
    try { fs.copyFileSync(old, file, fs.constants.COPYFILE_EXCL); } catch { return fs.existsSync(file); }
  }
  const side = old.replace(/\.mp4$/, '.frames');
  try { if (fs.existsSync(side)) fs.copyFileSync(side, file.replace(/\.mp4$/, '.frames')); } catch { /* counted again from the file */ }
  return true;
}

/** One shot of a video laid out against the segment cache: its key (the file it is kept in) and whether that file is
 *  already there whole. */
export interface SegmentPlanItem { shot: ShotRange; states: () => Generator<SceneState>; count: number; file: string; key: string; cached: boolean; words: Overlay[];
  /** the key the same shot had with the whole list of accepted gaps in it, when that is another key (keyAccept) */
  legacy?: string }

/** The shots of a job laid out against the segment cache without drawing anything: the same keys renderVideo draws
 *  and finds by (render-blocky --cache-plan tells from it what a run would draw and how long it would take). */
export async function segmentPlan(job: VideoJob): Promise<SegmentPlanItem[]> {
  const width = job.width ?? 1080, height = job.height ?? 1920, quality = job.quality ?? 'draft';
  const mode = job.mode ?? 'final';
  const encoder = codecArgs({ quality, hardware: true, x264: job.x264 }).join(' ');
  const overlayHash = new Map<string, string>();
  const hashOf = (file: string) => { let h = overlayHash.get(file); if (!h) { h = createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 16); overlayHash.set(file, h); } return h; };
  /** what of the words falls on a shot, in the shot's own frames */
  const over = (s: ShotRange): Overlay[] => (job.overlays ?? []).filter((v) => v.to > s.start && v.from < s.end).map((v) => ({ file: v.file, from: Math.max(v.from, s.start) - s.start, to: Math.min(v.to, s.end) - s.start }));
  const fonts = job.fonts ?? DEFAULT_FONTS;
  const versions = { browser: await renderHost().version(), ffmpeg: ffmpegVersion(), encoder };
  const base = rendererKey(job.library, versions);
  const deps = job.keyLibrary ? libraryDeps(job.library, path.join(path.dirname(job.cacheDir), 'libdeps')) : null;
  const bare = deps ? rendererKey(job.library, versions, undefined, false) : '';
  const covered = job.shots.reduce((s, x) => s + (x.end - x.start), 0);
  if (covered !== job.frames || job.shots.some((s, i) => i && s.start !== job.shots[i - 1].end)) throw new Error('планы не покрывают ролик подряд');
  return job.shots.map((s) => {
    // the states of a shot are made twice, for its key and for its frames, and never kept: a long film at a high rate
    // is tens of thousands of them
    const count = s.end - s.start;
    const states = function* () { for (let k = s.start; k < s.end; k++) yield job.state(k); };
    const words = over(s);
    const accepted = (list: readonly string[] | undefined) => (list?.length || job.tune ? `|${(list ?? []).join(',')}|${JSON.stringify(job.tune ?? {})}` : '');
    const extra = (list: readonly string[] | undefined) => `${width}x${height}|${job.fps}|${quality}|${mode}|${(job.hide ?? []).join(',')}|${JSON.stringify(fonts)}${accepted(list)}` + (words.length ? `|words ${words.map((v) => `${hashOf(v.file)}:${v.from}-${v.to}`).join(',')}` : '');
    // (keyAccept: the key by the gaps the page can raise, and the key of the whole list the segment may be kept under)
    const mine = typeof job.keyAccept === 'function' ? job.keyAccept(s) : job.keyAccept;
    const narrowed = mine !== undefined && accepted(mine) !== accepted(job.accept);
    let key: string, whole: string | undefined, prior: string | undefined;
    const kept = job.keysKept?.get(String(s.id), count);
    if (kept) ({ key, whole, prior } = kept);
    else if (deps) {
      // the library by what the shot draws with: the names its states carry are gathered in the same pass, so the
      // library's part closes the hash; the key of the whole manifest and the whole list beside it, to take over
      const now = createHash('sha256').update(bare).update(extra(mine ?? job.accept)).update('|key 3');
      const was = createHash('sha256').update(base).update(extra(job.accept)).update('|key 2');
      const names = new Set<string>();
      for (const st of states()) { const text = JSON.stringify(st, keyNumber); now.update(text); was.update(text); stateNames(st, names); }
      // (prior: the key of the same shot while the page of the words font was a file of every frame, library-deps.ts)
      const lib = deps.of(names), libWas = deps.was(names);
      now.update('|library ');
      if (libWas !== lib) prior = now.copy().update(libWas).digest('hex').slice(0, 20);
      key = now.update(lib).digest('hex').slice(0, 20);
      whole = was.digest('hex').slice(0, 20);
    } else [key, whole] = shotKeys(states(), base, narrowed ? [extra(mine), extra(job.accept)] : [extra(job.accept)]);
    if (!kept) job.keysKept?.set(String(s.id), count, { key, ...(whole ? { whole } : {}), ...(prior ? { prior } : {}) });
    const file = path.join(job.cacheDir, `${key}.mp4`);
    for (const old of [prior, whole]) if (old) adoptSegment(job.cacheDir, key, old);
    let cached = false;
    if (fs.existsSync(file)) { try { cached = segmentFrames(file) === count; } catch { cached = false; } }
    return { shot: s, states, count, file, key, cached, words, ...(whole ? { legacy: whole } : {}) };
  });
}

export async function renderVideo(job: VideoJob): Promise<VideoResult> {
  const t0 = performance.now();
  const width = job.width ?? 1080, height = job.height ?? 1920, quality = job.quality ?? 'draft';
  fs.mkdirSync(job.cacheDir, { recursive: true });
  const mode = job.mode ?? 'final';
  const fonts = job.fonts ?? DEFAULT_FONTS;
  const plan = await segmentPlan(job);
  const todo = plan.filter((p) => !p.cached);
  const room = { want: job.workers, dir: path.dirname(path.resolve(job.out)), freeGB: job.freeGB };
  let b = budget(room);
  let n = Math.max(1, Math.min(b.workers, todo.length || 1));
  const done: VideoResult['shots'] = [];
  let framesDone = plan.filter((p) => p.cached).reduce((s, p) => s + p.count, 0);
  let codec = 'кэш';
  for (const p of plan.filter((x) => x.cached)) done.push({ id: p.shot.id, frames: p.count, cached: true, seconds: 0, file: p.file });
  const queue = [...todo];
  const stopped = () => { if (job.signal?.aborted) throw job.signal.reason; };
  const worker = async () => {
    if (!queue.length) return;
    const r = await HeadlessRenderer.start({ library: job.library, width, height, hide: job.hide, mode, fonts, accept: job.accept, tune: job.tune });
    try {
      for (let p = queue.shift(); p; p = queue.shift()) {
        stopped();
        const ts = performance.now();
        const tmp = p.file.replace(/\.mp4$/, `.part-${process.pid}.mp4`);
        const enc = new Encoder({ out: tmp, width, height, fps: job.fps, quality, x264: job.x264, overlays: p.words });
        codec = enc.codec;
        try {
          for (const s of p.states()) {
            stopped();
            // final mode: render() throws 4.2 on a missing asset, the segment is dropped and never cached
            const f = await r.render(s);
            await enc.write(f.rgba);
            framesDone++;
            job.onProgress?.({ done: framesDone, total: job.frames, shot: p.shot.id, cached: false });
          }
          await enc.finish();
        } catch (e) {
          enc.kill();
          // (the encoder may still hold the file a moment after it is killed: the shot's own error is what is told)
          try { fs.rmSync(tmp, { force: true }); } catch { /* left for the next run to overwrite */ }
          throw e;
        }
        fs.renameSync(tmp, p.file);
        try { fs.writeFileSync(p.file.replace(/\.mp4$/, '.frames'), String(p.count)); } catch { /* the count is read from the file next time */ }
        done.push({ id: p.shot.id, frames: p.count, cached: false, seconds: (performance.now() - ts) / 1000, file: p.file });
      }
    } finally {
      await r.close();
    }
  };
  // one heavy job on the machine (platform heavySlot): the pages only once the slot is ours; the number of pages is the
  // budget's above, so the slot does not wait for memory again
  if (todo.length) {
    // the wait for the machine's heavy slot says who holds it (onWait) and ends when the render is stopped; a slot that
    // comes after the stop is given back at once
    const slot = await untilStopped(heavySlot('рендер ролика', { onWait: job.onWait }), job.signal, (late) => late.release());
    try {
      // too little memory for one page is a wait, not an error (15 Nov: a night build died at the start of its picture
      // from a minute's peak of other programs); the finished segments are in the cache whatever happens next
      b = await waitForBudget({ ...room, waitMs: job.memoryWaitMs, onWait: job.onWait ?? ((why) => console.log(why)), signal: job.signal });
      n = Math.max(1, Math.min(b.workers, todo.length));
      await Promise.all(Array.from({ length: n }, () => worker()));
    } finally { slot.release(); }
  }
  const segments = plan.map((p) => p.file);
  fs.mkdirSync(path.dirname(path.resolve(job.out)), { recursive: true });
  concat(segments, job.out, path.join(job.cacheDir, `concat-${process.pid}.txt`));
  const frames = framesOf(job.out);
  if (frames !== job.frames) throw new Error(`в ролике ${frames} кадров вместо ${job.frames}`);
  const seconds = (performance.now() - t0) / 1000;
  const rendered = done.filter((d) => !d.cached).reduce((s, d) => s + d.frames, 0);
  return {
    out: job.out, frames, workers: todo.length ? n : 0, reason: b.reason, seconds, codec,
    msPerFrame: rendered ? (seconds * 1000) / rendered : 0,
    shots: plan.map((p) => done.find((d) => d.file === p.file)!),
  };
}
