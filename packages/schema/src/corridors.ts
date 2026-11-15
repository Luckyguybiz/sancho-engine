// The reference and the corridors of requirement 1.2 as data (audit K-1 and K-2, coordinator 15 Nov): one file in the
// neutral package below gates and media, data/reference-corridors.json of this package (a copy in the asset library for
// the installed program). media writes it with its own measurer (packages/media/tools/reference-corridors.ts); the gates
// and media read it, each through these types and this check. Pure: the readers take the file themselves
// (REFERENCE_CORRIDORS_DATA is its place in this package) and hand the parsed JSON to checkReferenceCorridors.

/** the file's place inside @sancho/schema (resolve the package, then this path) */
export const REFERENCE_CORRIDORS_DATA = 'data/reference-corridors.json';

/** one span of the reference from its start: the numbers accept gives for ours (acceptNumbers and sceneMotion) */
export interface ReferenceSpan { start: number; dur: number; numbers: Record<string, number> }

type Range = [number, number];
export interface Corridors {
  /** ours against the reference of the same span: ratio ranges and tolerances */
  camera_smooth: { rel: Range };
  jumps_per_min: { rel: Range };
  motion_mean: { rel_min: number; rel_max_note: number };
  frozen_share: { plus: number };
  cuts_per_min: { rel_tol: number };
  saturation: { rel_tol: number };
  contrast: { rel_tol: number };
  empty_std: number;
  lufs: { target: number; tol: number };
  /** the heroes without the camera, against the reference of the same span (media, 15 Nov: relative like the rest) */
  scene_median: { rel: Range };
  scene_p90: { rel: Range };
  /** the reference plus or minus this */
  still_share: { around: number };
  longest_still_s: { rel: Range };
  /** at most the reference plus this */
  still_shot_share: { plus: number };
  /** at least min (a refusal below), at most rel_max of the reference */
  hook_cuts_10s: { min: number; rel_max: number };
}

export interface ReferenceCorridors {
  version: 1;
  measurer: { sha256: string; files: string[]; ffmpeg?: string; measured_at?: string; params?: Record<string, number | number[]> };
  reference: { id: string; file_sha256: string; dur: number };
  spans: { hook: ReferenceSpan; whole: ReferenceSpan; by_length: ReferenceSpan[] };
  /** the other videos of the channel style the scene corridors come from (their hook and first minute) */
  others: { id: string; file_sha256: string; spans: ReferenceSpan[] }[];
  corridors: Corridors;
  /** where each corridor comes from, in Russian (for the report and the reader) */
  basis: Record<string, string>;
}

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isRange = (x: unknown): x is Range => Array.isArray(x) && x.length === 2 && isNum(x[0]) && isNum(x[1]) && x[0] <= x[1];
const isSpan = (x: unknown): x is ReferenceSpan => !!x && typeof x === 'object' && isNum((x as ReferenceSpan).start) && isNum((x as ReferenceSpan).dur) && (x as ReferenceSpan).dur > 0
  && !!(x as ReferenceSpan).numbers && Object.values((x as ReferenceSpan).numbers).every((v) => isNum(v));

/** the parsed file as ReferenceCorridors, or an error naming what is wrong (Russian, for the report) */
export function checkReferenceCorridors(x: unknown, where = REFERENCE_CORRIDORS_DATA): ReferenceCorridors {
  const bad: string[] = [];
  const rc = x as Partial<ReferenceCorridors>;
  if (!rc || typeof rc !== 'object') throw new Error(`${where}: не объект`);
  if (rc.version !== 1) bad.push(`версия ${String(rc.version)} вместо 1`);
  if (!rc.measurer || !/^[0-9a-f]{64}$/.test(String(rc.measurer.sha256)) || !Array.isArray(rc.measurer.files)) bad.push('measurer: нужен sha256 из 64 знаков и список файлов');
  if (!rc.reference || !rc.reference.id || !/^[0-9a-f]{64}$/.test(String(rc.reference.file_sha256)) || !isNum(rc.reference.dur)) bad.push('reference: нужны id, file_sha256 и dur');
  if (!rc.spans || !isSpan(rc.spans.hook) || !isSpan(rc.spans.whole) || !Array.isArray(rc.spans.by_length) || !rc.spans.by_length.every(isSpan)) bad.push('spans: hook, whole и by_length из отрезков {start, dur, numbers}');
  const c = rc.corridors as Corridors | undefined;
  if (!c) bad.push('нет corridors');
  else {
    for (const k of ['camera_smooth', 'jumps_per_min'] as const) if (!isRange(c[k]?.rel)) bad.push(`corridors.${k}.rel: диапазон`);
    for (const k of ['scene_median', 'scene_p90', 'longest_still_s'] as const) if (!isRange(c[k]?.rel)) bad.push(`corridors.${k}.rel: диапазон`);
    if (!isNum(c.still_share?.around)) bad.push('corridors.still_share.around');
    if (!isNum(c.hook_cuts_10s?.min) || !isNum(c.hook_cuts_10s?.rel_max)) bad.push('corridors.hook_cuts_10s: min и rel_max');
    if (!isNum(c.frozen_share?.plus)) bad.push('corridors.frozen_share.plus');
    for (const k of ['cuts_per_min', 'saturation', 'contrast'] as const) if (!isNum(c[k]?.rel_tol)) bad.push(`corridors.${k}.rel_tol`);
    if (!isNum(c.motion_mean?.rel_min)) bad.push('corridors.motion_mean.rel_min');
    if (!isNum(c.still_shot_share?.plus)) bad.push('corridors.still_shot_share.plus');
  }
  if (bad.length) throw new Error(`${where}: не таблица образца и коридоров: ${bad.join('; ')}`);
  return rc as ReferenceCorridors;
}

/**
 * The reference's numbers for a span of `dur` seconds from the start (a gate before a render has no reference to
 * measure): the hook or a typical length when it matches within 0.05 s, the whole video from its length on, else a
 * straight line between the two lengths around it.
 */
export function referenceNumbers(rc: ReferenceCorridors, dur: number): Record<string, number> {
  const spans = [rc.spans.hook, ...rc.spans.by_length, rc.spans.whole].filter((s) => s.start === 0).sort((a, b) => a.dur - b.dur);
  const hit = spans.find((s) => Math.abs(s.dur - dur) <= 0.05);
  if (hit) return { ...hit.numbers };
  if (dur <= spans[0].dur) return { ...spans[0].numbers };
  if (dur >= spans[spans.length - 1].dur) return { ...spans[spans.length - 1].numbers };
  const i = spans.findIndex((s) => s.dur > dur), a = spans[i - 1], b = spans[i], t = (dur - a.dur) / (b.dur - a.dur);
  const out: Record<string, number> = {};
  for (const k of Object.keys(a.numbers)) if (isNum(a.numbers[k]) && isNum(b.numbers[k])) out[k] = Number((a.numbers[k] + t * (b.numbers[k] - a.numbers[k])).toFixed(3));
  return out;
}
