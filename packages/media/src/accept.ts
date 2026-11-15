// The acceptance next to the reference (requirement 1.2): the corridors and the checks on the numbers refkit.ts
// measures. The corridors and the reference's numbers live in the data file of corridors.ts; nothing here measures, so
// a change of a corridor does not change the measurer (its sources are hashed into the reference table).
import fs from 'node:fs';
import crypto from 'node:crypto';
import { probe } from './probe.ts';
import { REFERENCE_HOOK_S, referenceState } from './corridors-measure.ts';
import type { MediaTools } from './tools.ts';
import { loadReferenceCorridors, referenceNumbers, type Corridors, type ReferenceCorridors } from './corridors.ts';
import { acceptNumbers, flatness, sceneMotion, type Summary, type SceneSummary } from './refkit.ts';

/** the corridors of the table (data/reference-corridors.json of schema, next to the reference's numbers) */
export function corridors(): Corridors { return loadReferenceCorridors().corridors; }

export interface AcceptCheck { key: string; name: string; ref: number; ours: number; rule: string; pass: boolean; severity?: 'error' | 'warning' } // a warning never fails the result
export interface AcceptResult { pass: boolean; checks: AcceptCheck[]; ref: Summary & Record<string, number>; ours: Summary & Record<string, number>; empty: [number, number][];
  /** heroes' motion without the camera (sceneMotion) of both, ours judged against the reference's (sceneChecks) */
  scene?: { ref: SceneSummary; ours: SceneSummary };
  /** the first seconds of both, when the hook was judged on its own (fromTable: the reference's numbers came from the table) */
  hook?: { ref: Record<string, number>; ours: Record<string, number>; fromTable: boolean } }

/** the numbers the corridors of 1.2 judge, from a finished video (accept) or from the camera path before a render */
export interface AcceptNumbers {
  camera_smooth: number; jumps_per_min: number; motion_mean: number; frozen_share: number; cuts_per_min: number;
  saturation: number; contrast: number; empty_s?: number; av_diff_s?: number;
}

/**
 * The corridors of requirement 1.2 on numbers (pure): ours against the reference, each check with its rule in Russian.
 * Only the numbers given are judged: a plan before its render has camera, jumps and cuts but no colour, so pass only
 * those (omit or set NaN the rest and they are left out).
 */
export function acceptChecks(a: Partial<AcceptNumbers>, b: Partial<AcceptNumbers>, o: { empty?: boolean; avDiff?: boolean; loudness?: number | null; corridors?: Corridors } = {}): { pass: boolean; checks: AcceptCheck[] } {
  const C = o.corridors ?? corridors();
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const has = (k: keyof AcceptNumbers) => Number.isFinite(a[k]) && Number.isFinite(b[k]);
  const checks: AcceptCheck[] = [];
  const add = (key: keyof AcceptNumbers, name: string, rule: string, pass: (x: number, y: number) => boolean) => { if (has(key)) checks.push({ key, name, ref: a[key]!, ours: b[key]!, rule, pass: pass(a[key]!, b[key]!) }); };
  const within = ([lo, hi]: [number, number]) => (x: number, y: number) => lo * x <= y && y <= hi * x;
  add('camera_smooth', 'плавная камера, %/с (титры закрыты, без рывков)', `от ${pct(C.camera_smooth.rel[0])} до ${pct(C.camera_smooth.rel[1])} образца`, within(C.camera_smooth.rel));
  // against the reference of the same span, not a number of its own: the whole Gneef has 22.6 a minute, its hook 70
  add('jumps_per_min', 'рывки камеры в минуту', `от ${pct(C.jumps_per_min.rel[0])} до ${pct(C.jumps_per_min.rel[1])} образца`, within(C.jumps_per_min.rel));
  add('motion_mean', 'движение в кадре (титры закрыты)', `не ниже ${pct(C.motion_mean.rel_min)}`, (x, y) => y >= C.motion_mean.rel_min * x);
  // above 130% is a note, not a refusal (app 14 Nov: the v3 draft flickered at 130%): refkit's motion keeps a zoom of
  // the camera in it, so the refusal for too much motion is the heroes' corridor without the camera (sceneChecks), and
  // the probe v19 the coordinator accepted at 164% does not fail after the fact
  if (has('motion_mean') && b.motion_mean! > C.motion_mean.rel_max_note * a.motion_mean!) checks.push({ key: 'motion_mean_max', name: 'движение в кадре выше образца (титры закрыты)', ref: a.motion_mean!, ours: b.motion_mean!, rule: `не выше ${pct(C.motion_mean.rel_max_note)}, замечание: отказ даёт коридор движения героев`, pass: false, severity: 'warning' });
  add('frozen_share', 'замерло, доля (титры закрыты)', `не выше образца + ${Math.round(C.frozen_share.plus * 100)} п.`, (x, y) => y <= x + C.frozen_share.plus);
  add('cuts_per_min', 'склеек в минуту', `в пределах ${pct(C.cuts_per_min.rel_tol)}`, (x, y) => Math.abs(y - x) <= C.cuts_per_min.rel_tol * x);
  add('saturation', 'насыщенность', `в пределах ${pct(C.saturation.rel_tol)}`, (x, y) => Math.abs(y - x) <= C.saturation.rel_tol * x);
  add('contrast', 'контраст', `в пределах ${pct(C.contrast.rel_tol)}`, (x, y) => Math.abs(y - x) <= C.contrast.rel_tol * x);
  if (o.empty && Number.isFinite(b.empty_s)) checks.push({ key: 'empty_s', name: 'пустой кадр (почти один цвет) от 0,5 с, с', ref: a.empty_s ?? 0, ours: b.empty_s!, rule: 'нет', pass: b.empty_s! === 0 });
  if (o.avDiff && Number.isFinite(b.av_diff_s)) checks.push({ key: 'av_diff_s', name: 'звук и картинка разной длины, с', ref: 0, ours: b.av_diff_s!, rule: 'не больше кадра', pass: b.av_diff_s! <= 1 / 30 + 0.001 });
  if (o.loudness !== undefined && o.loudness !== null) checks.push({ key: 'lufs', name: 'громкость, LUFS', ref: C.lufs.target, ours: o.loudness, rule: `около ${C.lufs.target} (±${C.lufs.tol})`, pass: Math.abs(o.loudness - C.lufs.target) <= C.lufs.tol });
  return { pass: checks.every((c) => c.pass || c.severity === 'warning'), checks };
}

/**
 * The hook judged on its own (coordinator 15 Nov: a whole video is accepted against the whole reference and against
 * its start): the numbers of our first seconds against the reference's first seconds, every check marked as the
 * hook's (key "hook:…", name «начало: …»). Pure.
 */
export function hookChecks(ref: Record<string, number>, ours: Record<string, number>, C: Corridors = corridors()): AcceptCheck[] {
  const all = [...acceptChecks(ref, ours, { corridors: C }).checks, ...sceneChecks(ours as unknown as SceneSummary, ref, C).checks];
  return all.map((c) => ({ ...c, key: `hook:${c.key}`, name: `начало: ${c.name}` }));
}

/**
 * shots.py cmd_accept on own code: both measured on the same length from the start (acceptNumbers, sceneMotion), ours
 * judged by the corridors; empty frames; sound as long as picture; the loudness when given. `hook`: a video longer
 * than the hook is judged a second time on its first REFERENCE_HOOK_S seconds against the reference's (taken from the
 * table when the table was measured by this measurer on this very file, measured otherwise).
 */
export async function accept(tools: MediaTools, video: string, ref: string, o: { refStart?: number; dur?: number; loudness?: number | null; scene?: boolean; hook?: boolean } = {}): Promise<AcceptResult> {
  const info = probe(tools, video, false);
  const dur = o.dur ?? info.durationS, rs = o.refStart ?? 0;
  const a = await acceptNumbers(tools, ref, { start: rs, dur, label: 'Референс' });
  const b = await acceptNumbers(tools, video, { start: 0, dur, label: 'Мы' });
  const checks = acceptChecks(a, b).checks;
  const fo = await flatness(tools, video, 0, dur), fr = await flatness(tools, ref, rs, dur);
  const empty: [number, number][] = [];
  let run: number[] = [];
  const flush = () => { if (run.length >= 2) empty.push([run[0] / 4, (run[run.length - 1] + 1) / 4]); run = []; };
  const emptyStd = corridors().empty_std;
  fo.forEach((v, i) => { if (v < emptyStd) run.push(i); else flush(); });
  flush();
  a.empty_s = fr.filter((v) => v < emptyStd).length / 4;
  b.empty_s = Number(empty.reduce((s, [x, y]) => s + y - x, 0).toFixed(2));
  a.av_diff_s = 0; b.av_diff_s = info.audioS === null ? 0 : Number(Math.abs(info.videoS - info.audioS).toFixed(3));
  checks.push(...acceptChecks(a, b, { empty: true, avDiff: true, loudness: o.loudness ?? null }).checks.slice(checks.length));
  // the heroes' motion without the camera, ours against the reference's on the same span (sceneChecks)
  let scene: AcceptResult['scene'];
  if (o.scene !== false) {
    const sr = await sceneMotion(tools, ref, { start: rs, dur }), so = await sceneMotion(tools, video, { start: 0, dur });
    scene = { ref: sr.summary, ours: so.summary };
    checks.push(...sceneChecks(so.summary, sr.summary as unknown as Record<string, number>).checks);
  }
  let hook: AcceptResult['hook'];
  if (o.hook && rs === 0 && dur > REFERENCE_HOOK_S + 5) {
    const H = REFERENCE_HOOK_S, table = referenceState();
    const fromTable = table.fresh && table.table.reference.file_sha256 === crypto.createHash('sha256').update(fs.readFileSync(ref)).digest('hex');
    const merge = async (file: string) => ({ ...(await acceptNumbers(tools, file, { start: 0, dur: H })), ...((await sceneMotion(tools, file, { start: 0, dur: H })).summary as unknown as Record<string, number>) }) as Record<string, number>;
    const hr = fromTable ? { ...table.table.spans.hook.numbers } : await merge(ref);
    const ho = await merge(video);
    hook = { ref: hr, ours: ho, fromTable };
    checks.push(...hookChecks(hr, ho));
  }
  return { pass: checks.every((c) => c.pass || c.severity === 'warning'), checks, ref: a, ours: b, empty, scene, ...(hook ? { hook } : {}) };
}

/** the acceptance as a Russian markdown table */
export function acceptMarkdown(r: AcceptResult, title: string): string {
  const L = [`# Приёмка: ${title}`, '', '| Замер | Референс | Мы | Доля | Порог | Итог |', '|---|---|---|---|---|---|'];
  const sceneRef = (k: string) => (r.scene ? (r.scene.ref as unknown as Record<string, number>)[k] : undefined);
  for (const c of r.checks) {
    const ref = sceneRef(c.key) ?? c.ref;
    const verdict = c.pass ? 'да' : c.severity === 'warning' ? 'замечание' : 'НЕТ';
    L.push(`| ${c.name} | ${ref} | ${c.ours} | ${ref ? Math.round((c.ours / ref) * 100) : 0}% | ${c.rule} | ${verdict} |`);
  }
  L.push('', `Итог: ${r.pass ? 'пройдено' : 'не пройдено'}. План медиана ${r.ours.shot_len_median} с (образец ${r.ref.shot_len_median} с).`);
  return L.join('\n') + '\n';
}

/**
 * The heroes' motion without the camera, both sides (coordinator 14 Nov: a one-sided floor let the swaying Studio draft
 * through, B5), against the reference of the same span (audit K-1, K-2, 15 Nov: no numbers of the reference in code).
 * `ref` is the reference's scene numbers on the span of `s`: measured (accept) or, left out, taken from the table at
 * that length. Frozen heroes fail the floors of the median and the events, heroes who never stop fail the still
 * share and the longest still; a hook slower than the reference's is a note, fewer than the floor a refusal. The hook
 * counts visible cuts in the first 10 s (punch-ins count, a shake or a jolt on a word does not), the same way for both.
 */
export function sceneChecks(s: SceneSummary, ref?: Record<string, number>, C: Corridors = corridors()): { pass: boolean; checks: AcceptCheck[] } {
  const R = ref ?? referenceNumbers(loadReferenceCorridors(), s.dur);
  const pct = (x: number) => `${Math.round(x * 100)}%`, r2 = (x: number) => Number(x.toFixed(2));
  const checks: AcceptCheck[] = [];
  const rel = (key: 'scene_median' | 'scene_p90' | 'longest_still_s', name: string) => {
    if (!Number.isFinite(R[key])) return;
    const [lo, hi] = C[key].rel;
    checks.push({ key, name, ref: R[key], ours: s[key], rule: `от ${pct(lo)} до ${pct(hi)} образца (${r2(lo * R[key])}-${r2(hi * R[key])})`, pass: s[key] >= lo * R[key] && s[key] <= hi * R[key] });
  };
  rel('scene_median', 'движение героев без камеры, медиана');
  rel('scene_p90', 'события: движение героев, 90-й перцентиль');
  if (Number.isFinite(R.still_share)) checks.push({ key: 'still_share', name: 'доля времени, когда герой стоит', ref: R.still_share, ours: s.still_share, rule: `образец ± ${Math.round(C.still_share.around * 100)} п. (${r2(R.still_share - C.still_share.around)}-${r2(R.still_share + C.still_share.around)})`, pass: Math.abs(s.still_share - R.still_share) <= C.still_share.around + 1e-9 });
  rel('longest_still_s', 'самый долгий неподвижный герой в плане, с');
  if (Number.isFinite(R.still_shot_share)) checks.push({ key: 'still_shot_share', name: 'доля планов, где герой стоит больше половины времени', ref: R.still_shot_share, ours: s.still_shot_share, rule: `не больше образца + ${Math.round(C.still_shot_share.plus * 100)} п. (${r2(R.still_shot_share + C.still_shot_share.plus)})`, pass: s.still_shot_share <= R.still_shot_share + C.still_shot_share.plus + 1e-9 });
  const H = C.hook_cuts_10s, top = Number.isFinite(R.hook_cuts_10s) ? Math.floor(H.rel_max * R.hook_cuts_10s) : Infinity;
  checks.push({ key: 'hook_cuts_10s', name: 'склеек и наездов за первые 10 с', ref: R.hook_cuts_10s ?? H.min, ours: s.hook_cuts_10s, rule: `от ${H.min} до ${Number.isFinite(top) ? top : 'образца'} (образец ${R.hook_cuts_10s ?? 'не измерен'})`, pass: s.hook_cuts_10s >= H.min && s.hook_cuts_10s <= top });
  if (Number.isFinite(R.hook_cuts_10s) && s.hook_cuts_10s < R.hook_cuts_10s && s.hook_cuts_10s >= H.min) checks.push({ key: 'hook_cuts_ref', name: 'склеек и наездов за первые 10 с против образца', ref: R.hook_cuts_10s, ours: s.hook_cuts_10s, rule: `как у образца (${R.hook_cuts_10s}), замечание без отказа`, pass: false, severity: 'warning' });
  return { pass: checks.every((c) => c.pass || c.severity === 'warning'), checks };
}

/** the scene corridors as ranges for a span of `dur` seconds from the start (the table's reference at that length) */
export function sceneRanges(dur = 18.8, C: Corridors = corridors()): { median: [number, number]; p90: [number, number]; stillShare: [number, number]; longestStillS: [number, number]; stillShotShareMax: number; hookCuts: [number, number]; hookCutsRef: number } {
  const R = referenceNumbers(loadReferenceCorridors(), dur), r2 = (x: number) => Number(x.toFixed(2));
  const rel = (k: string, [lo, hi]: [number, number]): [number, number] => [r2(lo * R[k]), r2(hi * R[k])];
  return {
    median: rel('scene_median', C.scene_median.rel), p90: rel('scene_p90', C.scene_p90.rel),
    stillShare: [r2(R.still_share - C.still_share.around), r2(R.still_share + C.still_share.around)],
    longestStillS: rel('longest_still_s', C.longest_still_s.rel), stillShotShareMax: r2(R.still_shot_share + C.still_shot_share.plus),
    hookCuts: [C.hook_cuts_10s.min, Math.floor(C.hook_cuts_10s.rel_max * R.hook_cuts_10s)], hookCutsRef: R.hook_cuts_10s,
  };
}

/** the ranges of the hook (0-18.8 s), read from the table when asked: for callers written before the table (use sceneChecks or sceneRanges) */
export const SCENE_RULES = {
  get median() { return sceneRanges().median; }, get p90() { return sceneRanges().p90; }, get stillShare() { return sceneRanges().stillShare; },
  get longestStillS() { return sceneRanges().longestStillS; }, get stillShotShareMax() { return sceneRanges().stillShotShareMax; },
  get hookCuts() { return sceneRanges().hookCuts; }, get hookCutsRef() { return sceneRanges().hookCutsRef; },
};

/**
 * The rows of the reference table for the reader (the samples screen): every measured number with its Russian name
 * and the corridor ours is judged by at the hook's length, in the units of the number.
 */
export function corridorRows(rc: ReferenceCorridors = loadReferenceCorridors()): { key: string; name: string; corridor: string }[] {
  const C = rc.corridors, R = rc.spans.hook.numbers;
  const f = (x: number) => String(Number(x.toFixed(2))).replace('.', ',');
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const has = (k: string) => Number.isFinite(R[k]);
  const rel = (k: string, [lo, hi]: [number, number]) => (has(k) ? `от ${f(lo * R[k])} до ${f(hi * R[k])}` : `от ${pct(lo)} до ${pct(hi)} образца`);
  const tol = (k: string, t: number) => (has(k) ? `от ${f((1 - t) * R[k])} до ${f((1 + t) * R[k])}` : `в пределах ${pct(t)}`);
  return [
    { key: 'camera_smooth', name: 'плавная камера, %/с', corridor: rel('camera_smooth', C.camera_smooth.rel) },
    { key: 'camera_pan', name: 'из неё панорама, %/с', corridor: '' },
    { key: 'camera_zoom', name: 'из неё наезд, %/с', corridor: '' },
    { key: 'jumps_per_min', name: 'рывки камеры в минуту', corridor: rel('jumps_per_min', C.jumps_per_min.rel) },
    { key: 'cuts_per_min', name: 'склеек в минуту', corridor: tol('cuts_per_min', C.cuts_per_min.rel_tol) },
    { key: 'motion_mean', name: 'движение в кадре', corridor: has('motion_mean') ? `не ниже ${f(C.motion_mean.rel_min * R.motion_mean)}` : `не ниже ${pct(C.motion_mean.rel_min)}` },
    { key: 'frozen_share', name: 'замерло, доля', corridor: has('frozen_share') ? `не выше ${pct(R.frozen_share + C.frozen_share.plus)}` : `образец + ${Math.round(C.frozen_share.plus * 100)} п.` },
    { key: 'saturation', name: 'насыщенность', corridor: tol('saturation', C.saturation.rel_tol) },
    { key: 'contrast', name: 'контраст', corridor: tol('contrast', C.contrast.rel_tol) },
    { key: 'scene_median', name: 'движение героев без камеры, медиана', corridor: rel('scene_median', C.scene_median.rel) },
    { key: 'scene_p90', name: 'события героев, 90-й перцентиль', corridor: rel('scene_p90', C.scene_p90.rel) },
    { key: 'still_share', name: 'герой стоит, доля времени', corridor: has('still_share') ? `от ${pct(Math.max(0, R.still_share - C.still_share.around))} до ${pct(R.still_share + C.still_share.around)}` : `образец ± ${Math.round(C.still_share.around * 100)} п.` },
    { key: 'longest_still_s', name: 'самый долгий стоп героя, с', corridor: rel('longest_still_s', C.longest_still_s.rel) },
    { key: 'still_shot_share', name: 'планов, где герой стоит больше половины', corridor: has('still_shot_share') ? `не больше ${pct(R.still_shot_share + C.still_shot_share.plus)}` : `образец + ${Math.round(C.still_shot_share.plus * 100)} п.` },
    { key: 'hook_cuts_10s', name: 'смен кадра за первые 10 с', corridor: has('hook_cuts_10s') ? `от ${C.hook_cuts_10s.min} до ${Math.floor(C.hook_cuts_10s.rel_max * R.hook_cuts_10s)}` : `не меньше ${C.hook_cuts_10s.min}` },
  ];
}
