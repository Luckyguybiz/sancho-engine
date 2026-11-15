// «пересчитать»: the operation of the samples step (docs/APP.md step 9): the reference measured again by the current
// measurer and written to the table with the measurer's hash (corridors.ts). The hand-written corridors and their basis
// are kept. Heavy (several passes over the reference): the caller takes the machine's heavy slot.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { acceptNumbers, sceneMotion, MW, MH, SCENE_ZONE, STILL_THR, CAPTION_BAND } from './refkit.ts';
import { probe } from './probe.ts';
import type { MediaTools } from './tools.ts';
import { CORRIDORS_FILE, MEASURER_FILES, measurerSha256, loadReferenceCorridors, type ReferenceCorridors, type ReferenceSpan } from './corridors.ts';

const ACCEPT_KEYS = ['camera_smooth', 'camera_pan', 'camera_zoom', 'camera_speed', 'jumps_per_min', 'cuts_per_min', 'shots', 'shot_len_median', 'frozen_share', 'motion_mean', 'saturation', 'contrast', 'detail'];
const SCENE_KEYS = ['scene_median', 'scene_p90', 'still_share', 'longest_still_s', 'still_shot_share', 'hook_cuts_10s'];
/** the hook of the format and the lengths the reference is measured at from its start, seconds */
export const REFERENCE_HOOK_S = 18.8;
export const REFERENCE_LENGTHS_S = [10, 20, 30, 60];

export interface MeasureOptions {
  /** the reference video (Gneef IbGoMtWk6-0) */
  ref: string;
  /** other videos of the channel style, for the reader; left out: what the table has of them stays */
  others?: string[];
  /** the table to write; left out: the package's */
  out?: string;
  onSpan?: (done: { file: string; dur: number; total: number; n: number }) => void;
}

/** one span of a file from its start: the numbers accept judges and the heroes' motion without the camera */
export async function measureSpan(tools: MediaTools, file: string, dur: number): Promise<ReferenceSpan> {
  const a = await acceptNumbers(tools, file, { start: 0, dur });
  const s = (await sceneMotion(tools, file, { start: 0, dur })).summary as unknown as Record<string, number>;
  const numbers: Record<string, number> = {};
  for (const k of ACCEPT_KEYS) if (Number.isFinite(a[k])) numbers[k] = a[k];
  for (const k of SCENE_KEYS) if (Number.isFinite(s[k])) numbers[k] = s[k];
  return { start: 0, dur, numbers };
}

export async function measureReference(tools: MediaTools, o: MeasureOptions): Promise<ReferenceCorridors> {
  const out = o.out ?? CORRIDORS_FILE;
  if (!fs.existsSync(o.ref)) throw new Error(`нет ролика-образца: ${o.ref}`);
  const prev = fs.existsSync(out) ? (JSON.parse(fs.readFileSync(out, 'utf8')) as ReferenceCorridors) : loadReferenceCorridors();
  const sha = (f: string) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  const idOf = (f: string) => path.basename(f).replace(/\.[^.]+$/, '');
  const durOf = (f: string) => Number(probe(tools, f, false).durationS.toFixed(3));
  const bm = /y=ih\*([\d.]+).*h=ih\*([\d.]+)/.exec(CAPTION_BAND);
  if (!bm) throw new Error('полоса титров измерителя не разобрана');
  const band = [Number(bm[1]), Number((Number(bm[1]) + Number(bm[2])).toFixed(4))];
  const dur = durOf(o.ref), lengths = REFERENCE_LENGTHS_S.filter((d) => d < dur);
  const others = (o.others ?? []).filter((f) => fs.existsSync(f));
  const total = 2 + lengths.length + others.reduce((k, f) => k + (durOf(f) > 60 ? 2 : 1), 0);
  let n = 0;
  const span = async (file: string, d: number) => { const s = await measureSpan(tools, file, d); n += 1; o.onSpan?.({ file: idOf(file), dur: d, total, n }); return s; };
  const hook = await span(o.ref, REFERENCE_HOOK_S);
  const by_length: ReferenceSpan[] = [];
  for (const d of lengths) by_length.push(await span(o.ref, d));
  const whole = await span(o.ref, dur);
  let otherRows = prev.others ?? [];
  if (o.others) {
    otherRows = [];
    for (const f of others) {
      const spans = [await span(f, REFERENCE_HOOK_S)];
      if (durOf(f) > 60) spans.push(await span(f, 60));
      otherRows.push({ id: idOf(f), file_sha256: sha(f), spans });
    }
  }
  const rc: ReferenceCorridors = {
    version: 1,
    measurer: { sha256: measurerSha256(), files: MEASURER_FILES.map((f) => `packages/media/src/${f}`), ffmpeg: tools.ffmpegVersion(), measured_at: new Date().toISOString(),
      // what the numbers were measured with, for a model of them before a render (no copies of these in other packages)
      params: { grid: [MW, MH], scene_zone: SCENE_ZONE, caption_band: band, still_thr: STILL_THR, camera_window_s: 1 / 3, camera_fps: 30, scene_fps: 30 } },
    reference: { id: idOf(o.ref), file_sha256: sha(o.ref), dur },
    spans: { hook, whole, by_length },
    others: otherRows,
    corridors: prev.corridors,
    basis: prev.basis ?? {},
  };
  fs.writeFileSync(out, `${JSON.stringify(rc, null, 1)}\n`);
  return rc;
}

/** the table as the samples screen shows it: is it measured, and by the measurer as it is now */
export function referenceState(file = CORRIDORS_FILE): { table: ReferenceCorridors; measured: boolean; fresh: boolean; measurerNow: string } {
  const table = JSON.parse(fs.readFileSync(file, 'utf8')) as ReferenceCorridors, now = measurerSha256();
  const measured = /^[0-9a-f]{64}$/.test(table.measurer?.sha256 ?? '');
  return { table, measured, fresh: measured && table.measurer.sha256 === now, measurerNow: now };
}

/**
 * «пересчитать» in a thread of its own, under the machine's heavy slot (corridors-worker.ts): the calling process (the
 * window) stays free for the many minutes it takes. on.span after every measured span, on.wait while the slot is taken.
 */
export function measureReferenceInThread(o: Omit<MeasureOptions, 'onSpan'>, on: { span?: (s: { file: string; dur: number; total: number; n: number }) => void; wait?: (why: string) => void } = {}): Promise<{ measurer: string; reference: string }> {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./corridors-worker.ts', import.meta.url), { workerData: o });
    let settled = false;
    w.on('message', (m: { span?: { file: string; dur: number; total: number; n: number }; wait?: string; result?: { measurer: string; reference: string }; error?: string }) => {
      if (m.span) on.span?.(m.span);
      if (m.wait) on.wait?.(m.wait);
      if (m.error) { settled = true; reject(new Error(m.error)); }
      if (m.result) { settled = true; resolve(m.result); }
    });
    w.on('error', (e) => { settled = true; reject(e); });
    w.on('exit', (code) => { if (!settled) reject(new Error(`пересчёт оборвался (код ${code})`)); });
  });
}
