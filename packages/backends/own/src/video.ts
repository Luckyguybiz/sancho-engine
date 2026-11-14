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
import '@sancho/render/node/chrome'; // the default render host when the program registers none
import { renderHost } from '@sancho/render/node/host';
import { Encoder, codecArgs, concat, countFrames, ffmpegVersion, type Quality } from '@sancho/render/node/encode';
import { budget } from '@sancho/render/node/resources';
import { heavySlot, webgpuFlags } from '@sancho/platform';
import { REPO_ROOT } from '@sancho/assets/library-dir';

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
  workers?: number;
  width?: number;
  height?: number;
  fonts?: Record<string, string>;
  /** models the plan hides (hide_models), names or dotted paths from Workspace */
  hide?: string[];
  /** final (default): a frame without an asset stops the job with 4.2; preview: stand-ins and a mark on the frame */
  mode?: 'final' | 'preview';
  onProgress?: (p: { done: number; total: number; shot: string; cached: boolean }) => void;
}

export interface VideoResult {
  out: string; frames: number; workers: number; reason: string; seconds: number; msPerFrame: number; codec: string;
  shots: { id: string; frames: number; cached: boolean; seconds: number; file: string }[];
}

const RENDER_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.resolve('@sancho/render/node/headless'))), '..');
const KEYS_SRC = fileURLToPath(import.meta.resolve('@sancho/assets/keys'));

/** The sources that make the pixels of a frame (DEFECTS К2, narrowed after the probes): the page and the scene
 *  (render/src/browser), how a frame gets out of the page and into the stream (headless, server, encode, chrome), the
 *  library's asset keys. Orchestration (own/src), sheets, comparisons and tools do not change a pixel, so an edit to
 *  them keeps the segments. */
export function rendererSources(): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const f of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(d, f.name);
      if (f.isDirectory()) walk(p); else if (f.name.endsWith('.ts')) out.push(p);
    }
  };
  walk(path.join(RENDER_SRC, 'browser'));
  // chrome.ts is the process plumbing: its switches that can change a pixel are hashed as CHROME_FLAGS instead
  for (const f of ['headless.ts', 'server.ts', 'encode.ts']) out.push(path.join(RENDER_SRC, 'node', f));
  out.push(KEYS_SRC);
  return out;
}

/** three's version from its package.json (the module entry sits under build/). */
function threeVersion(): string {
  for (let d = path.dirname(fileURLToPath(import.meta.resolve('three'))); d !== path.dirname(d); d = path.dirname(d)) {
    const p = path.join(d, 'package.json');
    if (fs.existsSync(p)) { const j = JSON.parse(fs.readFileSync(p, 'utf8')) as { name?: string; version?: string }; if (j.name === 'three') return j.version ?? '?'; }
  }
  throw new Error('не найдена версия three');
}

/** Hash of everything that changes pixels or the stream besides the states: the sources that make the pixels
 *  (rendererSources), the GPU switches Chrome starts with, the library manifest and index, three, Chrome, ffmpeg and the
 *  encoder settings (audit К2). */
export function rendererKey(library: string, v: { browser: string; ffmpeg: string; encoder: string; three?: string }): string {
  const h = createHash('sha256');
  for (const p of rendererSources()) h.update(path.relative(path.dirname(RENDER_SRC), p)).update(fs.readFileSync(p));
  h.update(webgpuFlags().join(' ')).update((renderHost().flags?.() ?? []).join(' '));
  const m = path.join(library, 'manifest.json');
  if (!fs.existsSync(m)) throw new Error(`4.2: у библиотеки ${library} нет manifest.json, рендер без него не кэшируется`);
  h.update(fs.readFileSync(m));
  for (const f of ['library.json']) if (fs.existsSync(path.join(library, f))) h.update(fs.readFileSync(path.join(library, f)));
  h.update(`three ${v.three ?? threeVersion()}|${v.browser}|${v.ffmpeg}|${v.encoder}`);
  return h.digest('hex').slice(0, 16);
}

export function shotKey(states: SceneState[], base: string, extra: string): string {
  const h = createHash('sha256').update(base).update(extra);
  for (const s of states) h.update(JSON.stringify(s));
  return h.digest('hex').slice(0, 20);
}

export async function renderVideo(job: VideoJob): Promise<VideoResult> {
  const t0 = performance.now();
  const width = job.width ?? 1080, height = job.height ?? 1920, quality = job.quality ?? 'draft';
  fs.mkdirSync(job.cacheDir, { recursive: true });
  const mode = job.mode ?? 'final';
  const encoder = codecArgs({ quality, hardware: true }).join(' ');
  const base = rendererKey(job.library, { browser: await renderHost().version(), ffmpeg: ffmpegVersion(), encoder });
  const covered = job.shots.reduce((s, x) => s + (x.end - x.start), 0);
  if (covered !== job.frames || job.shots.some((s, i) => i && s.start !== job.shots[i - 1].end)) throw new Error('планы не покрывают ролик подряд');
  const plan = job.shots.map((s) => {
    const states = Array.from({ length: s.end - s.start }, (_, k) => job.state(s.start + k));
    const key = shotKey(states, base, `${width}x${height}|${job.fps}|${quality}|${mode}|${(job.hide ?? []).join(',')}`);
    const file = path.join(job.cacheDir, `${key}.mp4`);
    let cached = false;
    if (fs.existsSync(file)) { try { cached = countFrames(file) === states.length; } catch { cached = false; } }
    return { shot: s, states, file, cached };
  });
  const todo = plan.filter((p) => !p.cached);
  const b = budget({ want: job.workers, dir: path.dirname(path.resolve(job.out)) });
  if (b.workers === 0 && todo.length) throw new Error(`не хватает ресурсов для рендера: ${b.reason}`);
  const n = Math.max(1, Math.min(b.workers, todo.length || 1));
  const done: VideoResult['shots'] = [];
  let framesDone = plan.filter((p) => p.cached).reduce((s, p) => s + p.states.length, 0);
  let codec = 'кэш';
  for (const p of plan.filter((x) => x.cached)) done.push({ id: p.shot.id, frames: p.states.length, cached: true, seconds: 0, file: p.file });
  const queue = [...todo];
  const worker = async () => {
    if (!queue.length) return;
    const r = await HeadlessRenderer.start({ library: job.library, width, height, hide: job.hide, mode, fonts: job.fonts ?? { SanchoBlack: 'fonts/Montserrat-Black.ttf', SanchoBold: 'fonts/Montserrat-Bold.ttf' } });
    try {
      for (let p = queue.shift(); p; p = queue.shift()) {
        const ts = performance.now();
        const tmp = p.file.replace(/\.mp4$/, `.part-${process.pid}.mp4`);
        const enc = new Encoder({ out: tmp, width, height, fps: job.fps, quality });
        codec = enc.codec;
        try {
          for (const s of p.states) {
            // final mode: render() throws 4.2 on a missing asset, the segment is dropped and never cached
            const f = await r.render(s);
            await enc.write(f.rgba);
            framesDone++;
            job.onProgress?.({ done: framesDone, total: job.frames, shot: p.shot.id, cached: false });
          }
          await enc.finish();
        } catch (e) {
          enc.kill();
          fs.rmSync(tmp, { force: true });
          throw e;
        }
        fs.renameSync(tmp, p.file);
        done.push({ id: p.shot.id, frames: p.states.length, cached: false, seconds: (performance.now() - ts) / 1000, file: p.file });
      }
    } finally {
      await r.close();
    }
  };
  // one heavy job on the machine (platform heavySlot): the pages only once the slot is ours; the number of pages is the
  // budget's above, so the slot does not wait for memory again
  if (todo.length) {
    const slot = await heavySlot('рендер ролика');
    try { await Promise.all(Array.from({ length: n }, () => worker())); } finally { slot.release(); }
  }
  const segments = plan.map((p) => p.file);
  fs.mkdirSync(path.dirname(path.resolve(job.out)), { recursive: true });
  concat(segments, job.out, path.join(job.cacheDir, `concat-${process.pid}.txt`));
  const frames = countFrames(job.out);
  if (frames !== job.frames) throw new Error(`в ролике ${frames} кадров вместо ${job.frames}`);
  const seconds = (performance.now() - t0) / 1000;
  const rendered = done.filter((d) => !d.cached).reduce((s, d) => s + d.frames, 0);
  return {
    out: job.out, frames, workers: todo.length ? n : 0, reason: b.reason, seconds, codec,
    msPerFrame: rendered ? (seconds * 1000) / rendered : 0,
    shots: plan.map((p) => done.find((d) => d.file === p.file)!),
  };
}
