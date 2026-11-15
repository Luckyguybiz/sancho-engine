// The acceptance next to the reference (requirement 1.2): the corridors and the checks on the numbers refkit.ts
// measures. The corridors and the reference's numbers live in the data file of corridors.ts; nothing here measures, so
// a change of a corridor does not change the measurer (its sources are hashed into the reference table).
import { probe } from './probe.ts';
import type { MediaTools } from './tools.ts';
import { loadReferenceCorridors } from './corridors.ts';
import { acceptNumbers, flatness, sceneMotion, type Summary, type SceneSummary } from './refkit.ts';

// the corridors live in data/reference-corridors.json next to the reference's numbers measured by this measurer
const RC = loadReferenceCorridors(), C = RC.corridors;
export const ACCEPT = {
  cameraMin: C.camera_smooth.rel[0], cameraMax: C.camera_smooth.rel[1], motionMin: C.motion_mean.rel_min, motionMax: C.motion_mean.rel_max_note,
  frozenPlus: C.frozen_share.plus, cutsTol: C.cuts_per_min.rel_tol, colorTol: C.saturation.rel_tol, contrastTol: C.contrast.rel_tol,
  jumpsMin: C.jumps_per_min.rel[0], jumpsMax: C.jumps_per_min.rel[1], emptyStd: C.empty_std, lufs: C.lufs.target, lufsTol: C.lufs.tol,
};

export interface AcceptCheck { key: string; name: string; ref: number; ours: number; rule: string; pass: boolean; severity?: 'error' | 'warning' } // a warning never fails the result
export interface AcceptResult { pass: boolean; checks: AcceptCheck[]; ref: Summary & Record<string, number>; ours: Summary & Record<string, number>; empty: [number, number][];
  /** heroes' motion without the camera (sceneMotion) of both, judged by the corridors of SCENE_RULES */
  scene?: { ref: SceneSummary; ours: SceneSummary } }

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
export function acceptChecks(a: Partial<AcceptNumbers>, b: Partial<AcceptNumbers>, o: { empty?: boolean; avDiff?: boolean; loudness?: number | null } = {}): { pass: boolean; checks: AcceptCheck[] } {
  const G = ACCEPT;
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const has = (k: keyof AcceptNumbers) => Number.isFinite(a[k]) && Number.isFinite(b[k]);
  const checks: AcceptCheck[] = [];
  const add = (key: keyof AcceptNumbers, name: string, rule: string, pass: (x: number, y: number) => boolean) => { if (has(key)) checks.push({ key, name, ref: a[key]!, ours: b[key]!, rule, pass: pass(a[key]!, b[key]!) }); };
  add('camera_smooth', 'плавная камера, %/с (титры закрыты, без рывков)', `от ${pct(G.cameraMin)} до ${pct(G.cameraMax)}`, (x, y) => G.cameraMin * x <= y && y <= G.cameraMax * x);
  add('jumps_per_min', 'рывки и мягкие склейки в минуту', `от ${pct(G.jumpsMin)} до ${pct(G.jumpsMax)}`, (x, y) => G.jumpsMin * x <= y && y <= G.jumpsMax * x);
  add('motion_mean', 'движение в кадре (титры закрыты)', `не ниже ${pct(G.motionMin)}`, (x, y) => y >= G.motionMin * x);
  // above 130% is a note, not a refusal (app 14 Nov: the v3 draft flickered at 130%): refkit's motion keeps a zoom of
  // the camera in it, so the refusal for too much motion is the heroes' corridor without the camera (sceneChecks), and
  // the probe v19 the coordinator accepted at 164% does not fail after the fact
  if (has('motion_mean') && b.motion_mean! > G.motionMax * a.motion_mean!) checks.push({ key: 'motion_mean_max', name: 'движение в кадре выше образца (титры закрыты)', ref: a.motion_mean!, ours: b.motion_mean!, rule: `не выше ${pct(G.motionMax)}, замечание: отказ даёт коридор движения героев`, pass: false, severity: 'warning' });
  add('frozen_share', 'замерло, доля (титры закрыты)', 'не выше реф. + 5 п.', (x, y) => y <= x + G.frozenPlus);
  add('cuts_per_min', 'склеек в минуту', `в пределах ${pct(G.cutsTol)}`, (x, y) => Math.abs(y - x) <= G.cutsTol * x);
  add('saturation', 'насыщенность', `в пределах ${pct(G.colorTol)}`, (x, y) => Math.abs(y - x) <= G.colorTol * x);
  add('contrast', 'контраст', `в пределах ${pct(G.contrastTol)}`, (x, y) => Math.abs(y - x) <= G.contrastTol * x);
  if (o.empty && Number.isFinite(b.empty_s)) checks.push({ key: 'empty_s', name: 'пустой кадр (почти один цвет) от 0,5 с, с', ref: a.empty_s ?? 0, ours: b.empty_s!, rule: 'нет', pass: b.empty_s! === 0 });
  if (o.avDiff && Number.isFinite(b.av_diff_s)) checks.push({ key: 'av_diff_s', name: 'звук и картинка разной длины, с', ref: 0, ours: b.av_diff_s!, rule: 'не больше кадра', pass: b.av_diff_s! <= 1 / 30 + 0.001 });
  if (o.loudness !== undefined && o.loudness !== null) checks.push({ key: 'lufs', name: 'громкость, LUFS', ref: G.lufs, ours: o.loudness, rule: `около ${G.lufs} (±${G.lufsTol})`, pass: Math.abs(o.loudness - G.lufs) <= G.lufsTol });
  return { pass: checks.every((c) => c.pass || c.severity === 'warning'), checks };
}

export async function accept(tools: MediaTools, video: string, ref: string, o: { refStart?: number; dur?: number; loudness?: number | null; scene?: boolean } = {}): Promise<AcceptResult> {
  const info = probe(tools, video, false);
  const dur = o.dur ?? info.durationS, rs = o.refStart ?? 0;
  const a = await acceptNumbers(tools, ref, { start: rs, dur, label: 'Референс' });
  const b = await acceptNumbers(tools, video, { start: 0, dur, label: 'Мы' });
  const checks = acceptChecks(a, b).checks;
  const fo = await flatness(tools, video, 0, dur), fr = await flatness(tools, ref, rs, dur);
  const empty: [number, number][] = [];
  let run: number[] = [];
  const flush = () => { if (run.length >= 2) empty.push([run[0] / 4, (run[run.length - 1] + 1) / 4]); run = []; };
  fo.forEach((v, i) => { if (v < ACCEPT.emptyStd) run.push(i); else flush(); });
  flush();
  a.empty_s = fr.filter((v) => v < ACCEPT.emptyStd).length / 4;
  b.empty_s = Number(empty.reduce((s, [x, y]) => s + y - x, 0).toFixed(2));
  a.av_diff_s = 0; b.av_diff_s = info.audioS === null ? 0 : Number(Math.abs(info.videoS - info.audioS).toFixed(3));
  checks.push(...acceptChecks(a, b, { empty: true, avDiff: true, loudness: o.loudness ?? null }).checks.slice(checks.length));
  // the heroes' motion without the camera: frozen and swaying heroes and a scene that never settles (SCENE_RULES)
  let scene: AcceptResult['scene'];
  if (o.scene !== false) {
    const sr = await sceneMotion(tools, ref, { start: rs, dur }), so = await sceneMotion(tools, video, { start: 0, dur });
    scene = { ref: sr.summary, ours: so.summary };
    checks.push(...sceneChecks(so.summary).checks);
  }
  return { pass: checks.every((c) => c.pass || c.severity === 'warning'), checks, ref: a, ours: b, empty, scene };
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
 * Scene motion corridors, both sides (coordinator 14 Nov: a one-sided floor let the swaying Studio draft through, B5).
 * From the three Gneef videos of the channel style (IbGoMtWk6-0, 0qXh-DmUzYU, NY5Ma2qKmzM; first 18.8 s and first minute)
 * with a margin; SoyGelo 1klR6ZAp18c is quieter (median 0.36-0.60) and would let a frozen probe through, so it is
 * reported, not used. Frozen heroes fail the floor, a hero who never stops (continuous sway) fails the still floor.
 * The hook counts visible cuts in the first 10 s, punch-ins included, the same way for the reference and for us.
 */
export const SCENE_RULES = {
  median: C.scene_median.abs,
  p90: C.scene_p90.abs,
  stillShare: C.still_share.abs,
  longestStillS: C.longest_still_s.abs,
  stillShotShareMax: C.still_shot_share.max,
  hookCuts: C.hook_cuts_10s.abs,
  hookCutsRef: C.hook_cuts_10s.ref_note, // IbGoMtWk6-0, the video Nikita named: fewer is a note, not a refusal
};

export function sceneChecks(s: SceneSummary, R = SCENE_RULES): { pass: boolean; checks: AcceptCheck[] } {
  const inR = (v: number, [lo, hi]: [number, number]) => v >= lo && v <= hi;
  const span = ([lo, hi]: [number, number]) => `от ${lo} до ${hi}`;
  const checks: AcceptCheck[] = [
    { key: 'scene_median', name: 'движение героев без камеры, медиана', ref: R.median[0], ours: s.scene_median, rule: `${span(R.median)}${RC.basis?.scene_median ? ` (${RC.basis.scene_median})` : ''}`, pass: inR(s.scene_median, R.median) },
    { key: 'scene_p90', name: 'события: движение героев, 90-й перцентиль', ref: R.p90[0], ours: s.scene_p90, rule: `${span(R.p90)}${RC.basis?.scene_p90 ? ` (${RC.basis.scene_p90})` : ''}`, pass: inR(s.scene_p90, R.p90) },
    { key: 'still_share', name: 'доля времени, когда герой стоит', ref: R.stillShare[0], ours: s.still_share, rule: `${span(R.stillShare)}${RC.basis?.still_share ? ` (${RC.basis.still_share})` : ''}`, pass: inR(s.still_share, R.stillShare) },
    { key: 'longest_still_s', name: 'самый долгий неподвижный герой в плане, с', ref: R.longestStillS[1], ours: s.longest_still_s, rule: `${span(R.longestStillS)}${RC.basis?.longest_still_s ? ` (${RC.basis.longest_still_s})` : ''}`, pass: inR(s.longest_still_s, R.longestStillS) },
    { key: 'still_shot_share', name: 'доля планов, где герой стоит больше половины времени', ref: R.stillShotShareMax, ours: s.still_shot_share, rule: `не больше ${R.stillShotShareMax}${RC.basis?.still_shot_share ? ` (${RC.basis.still_shot_share})` : ''}`, pass: s.still_shot_share <= R.stillShotShareMax },
    { key: 'hook_cuts_10s', name: 'склеек и наездов за первые 10 с', ref: R.hookCuts[0], ours: s.hook_cuts_10s, rule: `${span(R.hookCuts)}${RC.basis?.hook_cuts_10s ? ` (${RC.basis.hook_cuts_10s})` : ''}`, pass: inR(s.hook_cuts_10s, R.hookCuts) },
  ];
  if (s.hook_cuts_10s < R.hookCutsRef && inR(s.hook_cuts_10s, R.hookCuts)) checks.push({ key: 'hook_cuts_ref', name: 'склеек и наездов за первые 10 с против IbGoMtWk6-0', ref: R.hookCutsRef, ours: s.hook_cuts_10s, rule: `как у IbGoMtWk6-0 (${R.hookCutsRef}), замечание без отказа`, pass: false, severity: 'warning' });
  return { pass: checks.every((c) => c.pass || c.severity === 'warning'), checks };
}
