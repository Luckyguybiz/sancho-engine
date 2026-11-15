// The reference and the corridors of requirement 1.2 in one data file (app 15 Nov, audit K-1 and K-2: the numbers of
// Gneef lived in three places and the gates' copies came from the old measurer). media writes the file with its own
// measurer (tools/reference-corridors.ts) and reads the corridors from it (accept, sceneChecks); the gates read the same
// file through schema. A test fails when the measurer's sources changed and the file was not measured again.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/**
 * The data file in the neutral package below gates and media (coordinator 15 Nov: packages/schema/data), so that gates
 * do not read media's files. schema gets its own pure reader (app); until then media reads the same file here.
 */
export const CORRIDORS_FILE = path.join(path.dirname(fileURLToPath(import.meta.resolve('@sancho/schema'))), '../data/reference-corridors.json');

/** the sources whose change changes a number: the measurer and what it imports for measuring */
export const MEASURER_FILES = ['refkit.ts', 'fft.ts', 'frames.ts', 'probe.ts', 'stats.ts'];

/** one span of the reference from its start: the numbers accept gives for ours (acceptNumbers and sceneMotion) */
export interface ReferenceSpan { start: number; dur: number; numbers: Record<string, number> }

type Range = [number, number];
/** every corridor is ours against the reference of the same span (measured, or from the table at that length) */
export interface Corridors {
  camera_smooth: { rel: Range };                 // ratio to the reference
  jumps_per_min: { rel: Range };
  motion_mean: { rel_min: number; rel_max_note: number };
  frozen_share: { plus: number };                // at most the reference plus this
  cuts_per_min: { rel_tol: number };             // within this share of the reference
  saturation: { rel_tol: number };
  contrast: { rel_tol: number };
  empty_std: number;
  lufs: { target: number; tol: number };
  /** the heroes without the camera */
  scene_median: { rel: Range };
  scene_p90: { rel: Range };
  still_share: { around: number };               // the reference plus or minus this
  longest_still_s: { rel: Range };
  still_shot_share: { plus: number };
  hook_cuts_10s: { min: number; rel_max: number }; // at least min (a refusal below), at most rel_max of the reference
}

export interface ReferenceCorridors {
  version: 1;
  measurer: { sha256: string; files: string[]; ffmpeg?: string; measured_at?: string; params?: Record<string, number | number[]> };
  reference: { id: string; file_sha256: string; dur: number };
  spans: { hook: ReferenceSpan; whole: ReferenceSpan; by_length: ReferenceSpan[] };
  /** the other videos of the channel style, for the reader (their hook and first minute): not judged against */
  others: { id: string; file_sha256: string; spans: ReferenceSpan[] }[];
  corridors: Corridors;
  /** where each corridor comes from, in Russian (for the report and the reader) */
  basis: Record<string, string>;
}

let cached: ReferenceCorridors | null = null;

/** the reference and corridors from the data file (the shipped one by default) */
export function loadReferenceCorridors(file = CORRIDORS_FILE): ReferenceCorridors {
  if (file === CORRIDORS_FILE && cached) return cached;
  const rc = JSON.parse(fs.readFileSync(file, 'utf8')) as ReferenceCorridors;
  if (rc.version !== 1 || !rc.corridors || !rc.spans?.hook) throw new Error(`${file}: не таблица образца и коридоров версии 1`);
  if (file === CORRIDORS_FILE) cached = rc;
  return rc;
}

/** sha256 of the measurer's sources (line ends folded, so a Windows checkout gives the same hash) */
export function measurerSha256(dir = HERE, files = MEASURER_FILES): string {
  const h = crypto.createHash('sha256');
  for (const f of files) { h.update(`${f}\n`); h.update(fs.readFileSync(path.join(dir, f), 'utf8').replace(/\r\n/g, '\n')); }
  return h.digest('hex');
}

/**
 * The reference's numbers for a span of `dur` seconds from the start (the gates before a render have no reference to
 * measure): the hook or a typical length when it matches within 0.05 s, the whole video from its length on, otherwise
 * a straight line between the two lengths around it.
 */
export function referenceNumbers(rc: ReferenceCorridors, dur: number): Record<string, number> {
  const spans = [rc.spans.hook, ...rc.spans.by_length, rc.spans.whole].filter((s) => s.start === 0).sort((a, b) => a.dur - b.dur);
  const hit = spans.find((s) => Math.abs(s.dur - dur) <= 0.05);
  if (hit) return { ...hit.numbers };
  if (dur <= spans[0].dur) return { ...spans[0].numbers };
  if (dur >= spans[spans.length - 1].dur) return { ...spans[spans.length - 1].numbers };
  const i = spans.findIndex((s) => s.dur > dur), a = spans[i - 1], b = spans[i], t = (dur - a.dur) / (b.dur - a.dur);
  const out: Record<string, number> = {};
  for (const k of Object.keys(a.numbers)) if (Number.isFinite(a.numbers[k]) && Number.isFinite(b.numbers[k])) out[k] = Number((a.numbers[k] + t * (b.numbers[k] - a.numbers[k])).toFixed(3));
  return out;
}
