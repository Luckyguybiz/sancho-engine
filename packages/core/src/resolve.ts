// resolve: shot start and end in seconds from the clip start, every inner time (actions, props, effects, punch, shake)
// relative to its shot, and the plan errors (word check, too short, hook, crowd, unknown actors, camera).
// Port of tools/shots/shots.py resolve; golden tests compare with the Python output on real plans.
import type { Episode, Resolved, ResolvedShot } from '@sancho/schema';
import { applyRules, type Rules } from './rules.ts';
import { pyRound, wordTime } from './words.ts';
import { clearPunchEdges } from './hero.ts';

const PHYSICAL_KEYS = ['move', 'lift', 'tip', 'turn', 'cycle'];
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const truthy = (v: unknown) => !(v === undefined || v === null || v === false || v === 0 || v === '' || (Array.isArray(v) && v.length === 0));

/** Deep copy of plain JSON. */
export const clone = <T>(x: T): T => structuredClone(x);

/** Rules, then times. Pure: the episode passed in is not changed. */
export function resolveEpisode(input: Episode, R: Rules): Resolved {
  const ep = clone(input);
  const notes = ep.rules === false ? ep.shots.map(() => '') : applyRules(ep, R);
  const words = ep.words, start = ep.start ?? 0, end = ep.end;
  const lead = ep.lead ?? 0.06;
  const errors: string[] = [];
  const shots: ResolvedShot[] = [];
  ep.shots.forEach((s, i) => {
    const w = s.w;
    if (s.check && words[w].word.replace(/^[.,!?]+|[.,!?]+$/g, '').toLowerCase() !== s.check.toLowerCase()) {
      errors.push(`shot ${i + 1}: word ${w} is "${words[w].word}", not "${s.check}"`);
    }
    const t0 = i === 0 ? start : Math.max(start, wordTime(words, w) - lead);
    shots.push({ ...s, t0: pyRound(t0 - start, 4), t1: 0 });
  });
  shots.forEach((s, i) => {
    s.t1 = i + 1 < shots.length ? shots[i + 1].t0 : pyRound(end - start, 4);
    if (s.t1 - s.t0 < 0.25) errors.push(`shot ${i + 1}: ${(s.t1 - s.t0).toFixed(2)} s is too short`);
  });
  const inner = (x: { w?: number; dt?: number; t?: number }, s: ResolvedShot) =>
    has(x, 'w') ? pyRound(wordTime(words, x.w as number, x.dt ?? 0) - start - s.t0, 4) : (x.t ?? 0);
  const H = R.hook;
  const phys = new Set(H.physical_poses);
  const physical = (a: { act?: { pose?: string }[] }) => (a.act ?? []).some((x) => PHYSICAL_KEYS.some((k) => has(x, k)) || phys.has(x.pose as string));
  shots.forEach((s, i) => {
    if (s.t0 < H.seconds && ep.hookCheck !== false) {  // a zone test plan turns the hook check off
      const c = s.cam;
      const fly = Math.abs(c.orbit ?? 0) >= H.min_orbit || truthy(c.pan) || truthy(c.rise) || Math.abs(c.sweep ?? 0) >= 0.15 ||
        ['orbit', 'drift_l', 'drift_r', 'rise'].includes(c.move as string);
      if (!Object.values(s.actors).some((a) => physical(a))) errors.push(`hook shot ${i + 1}: no physical action (run, fall, jump, hit, throw) in the first ${H.seconds.toFixed(0)} s`);
      if (!fly) errors.push(`hook shot ${i + 1}: camera does not fly (orbit >= ${H.min_orbit} deg, pan or rise)`);
      if (!truthy(s.fx)) errors.push(`hook shot ${i + 1}: no effect`);
    }
    const idle = Object.entries(s.actors).filter(([, a]) => !truthy(a.act)).map(([n]) => n);
    if (Object.keys(s.actors).length >= R.crowd.min_actors && idle.length > 1) errors.push(`shot ${i + 1}: a row of standing people (${idle.join(', ')} have no action)`);
  });
  for (const s of shots) {
    for (const [name, a] of Object.entries(s.actors)) {
      if (!has(ep.cast, name)) errors.push(`shot w${s.w}: unknown actor ${name}`);
      if (!has(a, 'place')) a.place = [0, 0, 0];
      for (const act of a.act ?? []) act.t = inner(act, s);
      for (const pr of a.props ?? []) {
        if (has(pr, 'w0')) pr.t0 = inner({ w: pr.w0 }, s);
        if (has(pr, 'w1')) pr.t1 = inner({ w: pr.w1 }, s);
      }
    }
    for (const e of s.fx ?? []) e.t = inner(e, s);
    const c = s.cam;
    if (has(c, 'punch_w')) c.punch_t = inner({ w: c.punch_w }, s);
    if (has(c, 'punch2_w')) c.punch2_t = inner({ w: c.punch2_w as number }, s);
    clearPunchEdges(c, s.t1 - s.t0);
    if (has(c, 'shake_w')) c.shake_t = inner({ w: c.shake_w, dt: c.shake_dt ?? 0 }, s);
    if (!has(s.actors, c.on)) errors.push(`shot w${s.w}: camera subject ${c.on} is not in the shot`);
    if (!has(c, 'rig') && !has(c, 'eye')) errors.push(`shot w${s.w}: camera needs rig or eye/look`);
  }
  return { shots, notes, errors };
}
