// Camera solver (requirements 5.1 to 5.7 on SceneState, before any render). One rule for every shot, no exceptions
// (coordinator, 14 Nov): the frame gates judge the shot's hero, which for a group shot is the actor on the key word, else
// the participant nearest the camera. A camera placed by hand is a wish, not a licence to fail the gates: it dollies
// along its own line of sight until the hero is big enough. When the dolly throws the group out of the frame, the shot is
// split at a word into an establishing part of at most a second (the whole group in the frame) and a medium part on the
// hero. A rig camera tries other azimuths, distances, rigs, heights and orbits around its subject. Of the cameras that
// pass, the one nearest the plan's own wins. Runs after the staging solver.
import type { ResolvedShot, GateFinding } from '@sancho/schema';
import { evaluate, heroesOf, isGroupShot, splitShot, splitTimes, type EvalContext } from '@sancho/core';
import { captionBoxAt } from './gates.ts';
import { measure, judge, worldMeasure, judgeWorld, phraseCastFindings, intentFindings, sampleTimes, WORLD_RULES, type World, type FrameRules, type FrameMeasure, type WorldMeasure, type WorldRules } from '@sancho/gates';

export interface CameraChoice {
  shot: number; part?: 'a' | 'b'; az: number; dist: number; rig: string; up?: number; orbit?: number; sweep?: number;
  hero?: string; split?: number; before: number; after: number;
}

/** other rigs a shot may fall back to, in order: a giant reads from below (4.5), a top view of one actor on the floor
 *  becomes a wide shot with the place in it (5.6), a face too big becomes a medium (5.2) */
const FALLBACK: Record<string, string[]> = { high: ['wide', 'medium'], top: ['high', 'wide'], face: ['close', 'medium'], close: ['medium'] };
/** the hand camera's dolly: the lens moved this fraction of the way to its aim point, in 2% steps down to 40% */
const DOLLY = Array.from({ length: 30 }, (_, i) => +(0.98 - i * 0.02).toFixed(2));
/** at most this many cameras tried for one shot in one search (a shot with no clean camera keeps the best found) */
const BUDGET = 700;

type Cam = ResolvedShot['cam'];
/**
 * A shot's budget (coordinator, 14 Nov): `left` units of work, a coarse try costing 1 and a full measure 3, so the
 * solution is the same whatever the machine is doing; a try is started only when its units are left, so a shot never
 * spends more than it was given. `end` (performance.now() ms) is only a fuse against a stall: every search stops at it
 * and keeps the best camera so far.
 */
export interface Clock { end: number; left?: number }
const NO_LIMIT: Clock = { end: Infinity };
const late = (c: Clock) => (c.left !== undefined && c.left <= 0) || performance.now() > c.end;
const spend = (c: Clock, units: number) => { if (c.left !== undefined) c.left -= units; };
/** the fuse alone: a try already paid for runs to its end unless the machine stalls */
const fused = (c: Clock) => performance.now() > c.end;

/** error findings of one shot (frame and world gates, without 4.6 which the staging solver owns) */
export function shotFindings(ctx: EvalContext, s: ResolvedShot, world: World, F: FrameRules, clock: Clock = NO_LIMIT): GateFinding[] {
  const out: GateFinding[] = [];
  const ms: WorldMeasure[] = [];
  const fms: FrameMeasure[] = [];
  spend(clock, 3);
  for (const t of sampleTimes(s)) {
    if (fused(clock)) break; // the fuse: what was measured so far
    const st = evaluate(ctx, t);
    const wm = worldMeasure(st, s, world, ctx.rigs, ctx.episode.cast);
    ms.push(wm);
    const fm = { ...measure(st, s, ctx.rigs, ctx.episode.cast), caption: captionBoxAt(ctx, t) };
    fms.push(fm);
    out.push(...judge(fm, s, F), ...judgeWorld(wm, s));
  }
  out.push(...phraseCastFindings(ms, s, ctx.episode.cast), ...intentFindings(fms, ms, s));
  return out.filter((f) => f.severity === 'error' && f.requirement !== '4.6');
}

/** a coarse look for the search (profile of 14 Nov: every try evaluated all actors' poses at every sample and cast 144
 *  rays through the map): the start, the end and the key word, and a 5 x 9 grid of rays; a camera that passes it is
 *  measured again in full before it is taken */
const COARSE_RULES: WorldRules = { ...WORLD_RULES, view: { ...WORLD_RULES.view, cols: 5, rows: 9 } };

/**
 * Findings of a shot's current camera (the same as shotFindings), and an establishing part that loses part of the group
 * counts one more. With a cap the count stops once it reaches the cap: a search only needs to know that a camera is no
 * better than the best so far, and the frame gates (cheap) come before the rays through the map (dear).
 */
function score(ctx: EvalContext, s: ResolvedShot, world: World, F: FrameRules, wholeGroup: boolean, cap = Infinity, coarse = false, clock: Clock = NO_LIMIT): number {
  const times = coarse ? sampleTimes(s).slice(0, 3) : sampleTimes(s);
  const cost = coarse ? 1 : 3;
  if (late(clock) || (clock.left !== undefined && clock.left < cost)) return cap;
  spend(clock, cost);
  const states: ReturnType<typeof evaluate>[] = [];
  // the clock is looked at between the samples too: a try under way when the shot's time runs out is dropped
  for (const t of times) { if (fused(clock)) return cap; states.push(evaluate(ctx, t)); }
  if (fused(clock)) return cap;
  const err = (fs: GateFinding[]) => fs.filter((f) => f.severity === 'error' && f.requirement !== '4.6').length;
  // a head of the crowd at the edge is no finding, but of two frames the one that keeps it in wins (a tenth of a finding:
  // the Price plan's shot 2 dollied in past the customers' heads and their price tags went with them)
  const crowd = (fs: GateFinding[]) => 0.1 * fs.filter((f) => f.severity === 'warning' && f.requirement === '5.1').length;
  let n = 0, groupOut = false;
  for (const [i, st] of states.entries()) {
    if (fused(clock)) return cap;
    const m = { ...measure(st, s, ctx.rigs, ctx.episode.cast), caption: captionBoxAt(ctx, times[i]) };
    const fs = judge(m, s, F);
    n += err(fs) + crowd(fs);
    if (wholeGroup && !groupOut) for (const b of [m.head, ...m.others.map((o) => o.head)]) if (!b[4] || b[0] < 0 || b[2] > 1 || b[1] < 0 || b[3] > 1) groupOut = true;
    if (n >= cap) return n;
  }
  if (groupOut) { n++; if (n >= cap) return n; }
  const ms: WorldMeasure[] = [];
  for (const st of states) {
    if (fused(clock)) return cap;
    const wm = worldMeasure(st, s, world, ctx.rigs, ctx.episode.cast, coarse ? COARSE_RULES : WORLD_RULES);
    ms.push(wm);
    n += err(judgeWorld(wm, s));
    if (n >= cap) return n;
  }
  return n + err(phraseCastFindings(ms, s, ctx.episode.cast));
}

/** a try of the search: the coarse look first, the full one only when the coarse one beats the best so far */
const tryScore = (ctx: EvalContext, s: ResolvedShot, world: World, F: FrameRules, wholeGroup: boolean, best: number, clock: Clock) =>
  score(ctx, s, world, F, wholeGroup, best, true, clock) < best ? score(ctx, s, world, F, wholeGroup, best, false, clock) : best;

const dollied = (c: Cam, f: number): Cam => {
  const e = c.eye as number[], l = c.look as number[];
  return { ...c, eye: e.map((x, i) => +(l[i] + (x - l[i]) * f).toFixed(3)) } as Cam;
};

/** a hand camera dollies along its line of sight; the first step that passes, else the step with the fewest findings */
function dolly(ctx: EvalContext, s: ResolvedShot, world: World, F: FrameRules, wholeGroup: boolean, clock: Clock): number {
  const cam0 = s.cam;
  if (late(clock)) return Infinity;
  let best = { f: 1, n: score(ctx, s, world, F, wholeGroup, Infinity, false, clock) };
  if (best.n) for (const f of DOLLY) {
    if (late(clock)) break;
    s.cam = dollied(cam0, f);
    const n = tryScore(ctx, s, world, F, wholeGroup, best.n, clock);
    if (n < best.n) best = { f, n };
    if (n === 0) break;
  }
  s.cam = best.f === 1 ? cam0 : dollied(cam0, best.f);
  return best.n;
}

/**
 * A rig camera, coarse to fine (coordinator, 14 Nov): a coarse grid of azimuth, distance (the dolly), rig and height,
 * nearest the plan's own camera first; then around the best of it finer azimuths and distances, the sweep and the orbit
 * halved or dropped and the lens raised. The first camera that passes wins, else the one with the fewest findings.
 */
function search(ctx: EvalContext, s: ResolvedShot, world: World, F: FrameRules, rigs: string[], o: { group: boolean; wholeGroup: boolean }, clock: Clock): number {
  const cam0 = { ...s.cam };
  if (late(clock)) return Infinity;
  const base = score(ctx, s, world, F, o.wholeGroup, Infinity, false, clock);
  if (!base) return late(clock) ? Infinity : 0; // a measure cut by the clock counts nothing, it does not pass
  interface P { rig: string; daz: number; dist: number; up: number; sw: number; ok: number }
  const make = (p: P): Cam => ({ ...cam0, rig: p.rig, az: ((cam0.az as number) ?? 0) + p.daz, dist: +(((cam0.dist as number) ?? 1) * p.dist).toFixed(3), up: ((cam0.up as number) ?? 0) + p.up,
    orbit: cam0.orbit === undefined ? undefined : (cam0.orbit as number) * p.ok, sweep: cam0.sweep === undefined ? undefined : +((cam0.sweep as number) * p.sw).toFixed(3) }) as Cam;
  let best: { cam: Cam; n: number; p: P } = { cam: cam0, n: base, p: { rig: cam0.rig as string, daz: 0, dist: 1, up: 0, sw: 1, ok: 1 } };
  let tries = 0;
  /** one camera; true when the search is over (a camera passed, the budget or the clock ran out) */
  const tryCam = (p: P): boolean => {
    if (++tries > BUDGET || late(clock)) return true;
    s.cam = make(p);
    const n = tryScore(ctx, s, world, F, o.wholeGroup, best.n, clock);
    if (n < best.n) best = { cam: s.cam, n, p };
    return best.n === 0;
  };
  const dists = o.group ? [1, 0.85, 0.7, 0.55, 1.25] : [1, 0.8, 1.25, 1.5];
  const azs = [0, 20, -20, 45, -45];
  let over = false;
  coarse: for (const up of [0, 0.6]) for (const rig of rigs) for (const dist of dists) for (const daz of azs) {
    if (up === 0 && rig === cam0.rig && dist === 1 && daz === 0) continue; // the plan's own camera, measured above
    if ((over = tryCam({ rig, daz, dist, up, sw: 1, ok: 1 }))) break coarse;
  }
  // fine: rounds around the best so far, the steps halving each round; the sweep, the orbit and the height once
  for (let round = 0, step = 1; round < 4 && !over && best.n; round++, step /= 2) {
    const b = best.p;
    const fine: P[] = [
      ...[10, -10].map((d) => ({ ...b, daz: b.daz + d * step })),
      ...[0.9, 1.1, 0.8].map((f) => ({ ...b, dist: +(b.dist * (1 + (f - 1) * step)).toFixed(4) })),
      // the sweep and the orbit halved or dropped and the lens raised, every round around the new best
      ...(cam0.sweep ? [0.5, 0].filter((x) => x !== b.sw).map((sw) => ({ ...b, sw })) : []),
      ...(cam0.orbit ? [0.5, 0].filter((x) => x !== b.ok).map((ok) => ({ ...b, ok })) : []),
      ...(round === 0 ? [{ ...b, up: b.up + 1.2 }] : []),
    ];
    for (const p of fine) if ((over = tryCam(p))) break;
  }
  s.cam = best.cam;
  return best.n;
}

/** someone lying in the shot (the pose or an action on it): the face looks up, a camera from above sees it (5.4) */
const LYING = /lying|sleep|faint|collapse/;
const lyingIn = (s: ResolvedShot, who: string) => { const a = s.actors[who]; return !!a && [a.pose, ...(a.act ?? []).map((x) => x.pose)].some((p) => LYING.test(String(p ?? ''))); };

const rigsFor = (ctx: EvalContext, cam: Cam, s?: ResolvedShot, faceUp = false): string[] => {
  const own = cam.rig as string;
  const scale = ctx.episode.cast[cam.on]?.scale ?? 1;
  const lying = faceUp || (s && lyingIn(s, cam.on)) ? ['high', 'top', 'low', 'worm'] : [];
  return [own, ...lying, ...(scale > 1.5 ? ['low', 'worm'] : FALLBACK[own] ?? [])].filter((r, i, a) => a.indexOf(r) === i);
};

/** the dolly fraction of a hand camera against the plan's */
function dollyOf(c0: Cam, c: Cam): number {
  const e0 = c0.eye as number[], l = c0.look as number[], e = c.eye as number[];
  const d0 = Math.hypot(e0[0] - l[0], e0[1] - l[1], e0[2] - l[2]), d = Math.hypot(e[0] - l[0], e[1] - l[1], e[2] - l[2]);
  return +(d / d0).toFixed(2);
}

const choiceOf = (s: ResolvedShot, plan: Cam, before: number, after: number, extra: Partial<CameraChoice> = {}): CameraChoice => ({
  shot: s.n as number, ...(s.part ? { part: s.part } : {}),
  az: (s.cam.az as number) ?? 0, dist: s.cam.eye ? (plan.eye ? dollyOf(plan, s.cam) : 1) : +(((s.cam.dist as number) ?? 1)).toFixed(3), rig: s.cam.eye ? 'hand' : (s.cam.rig as string),
  ...(s.cam.up !== undefined ? { up: s.cam.up as number } : {}), ...(s.cam.orbit !== undefined ? { orbit: s.cam.orbit as number } : {}),
  ...(s.cam.sweep !== undefined ? { sweep: s.cam.sweep as number } : {}), ...(isGroupShot(s) || s.part ? { hero: s.cam.on } : {}), before, after, ...extra,
});

/** the heroes of a shot under its current camera (the middle frame) */
const heroesNow = (ctx: EvalContext, s: ResolvedShot) => heroesOf(s, evaluate(ctx, (s.t0 + s.t1) / 2));

/** a rig camera made from a camera's moves (a hand camera's lens and eye dropped), framed on the hero */
const rigCam = (c: Cam, rig: string, on: string, group: boolean): Cam => {
  const r = { ...c, rig, on, group } as Cam;
  delete r.eye; delete r.look; delete r.rig_locked; delete r.fov;
  return r;
};

/** the shot's own camera on each hero in turn (a hand camera dollied, a rig searched); the first that passes wins */
function onHeroes(ctx: EvalContext, s: ResolvedShot, heroes: string[], world: World, F: FrameRules, make: (on: string) => Cam, solve: () => number, clock: Clock = NO_LIMIT): { n: number; cam: Cam } {
  let best: { n: number; cam: Cam } | null = null;
  for (const h of heroes) {
    if (best && late(clock)) break;
    s.cam = make(h);
    const n = solve();
    if (!best || n < best.n) best = { n, cam: s.cam };
    if (n === 0) break;
  }
  s.cam = best!.cam;
  return best!;
}

/**
 * Split shot si at a word: the establishing part keeps the plan's camera (a hand camera dollied, else a group rig) with
 * the whole group in the frame, the medium part frames its hero. Returns the choices when both parts pass, leaving the
 * parts in place of the shot; otherwise puts the shot back and returns null.
 */
function trySplit(ctx: EvalContext, si: number, plan: Cam, world: World, F: FrameRules, before: number, clock: Clock): CameraChoice[] | null {
  const shots = ctx.resolved.shots;
  const orig = shots[si];
  const src = { ...orig, cam: { ...plan } };
  const ep = ctx.episode;
  for (const at of splitTimes(src, ep.words, ep.start ?? 0, ep.lead ?? 0.06, F.establish_max_s ?? 1)) {
    if (late(clock)) break;
    const [A, B] = splitShot(src, at, src.n as number);
    shots.splice(si, 1, A, B);
    // the establishing part: the hero by the rule inside its own time, the whole group in the frame; the plan's camera
    // first (a hand camera dollied, a rig searched), then a group rig on the hero
    const a0 = A.cam, heroesA = heroesNow(ctx, A);
    let nA = onHeroes(ctx, A, heroesA, world, F, (h) => ({ ...a0, on: h, ...(a0.eye ? {} : { group: true }) }) as Cam,
      () => (A.cam.eye ? dolly(ctx, A, world, F, true, clock) : search(ctx, A, world, F, [...new Set([A.cam.rig as string, 'wide', 'medium'])], { group: true, wholeGroup: true }, clock)), clock).n;
    if (nA && a0.eye) nA = onHeroes(ctx, A, heroesA, world, F, (h) => rigCam(a0, 'wide', h, true), () => search(ctx, A, world, F, ['wide', 'medium'], { group: true, wholeGroup: true }, clock), clock).n;
    if (nA === 0) {
      // the medium part: a medium on its hero (the actor on the key word when it falls here, else the nearest)
      const b0 = B.cam;
      const nB = onHeroes(ctx, B, heroesNow(ctx, B), world, F, (h) => rigCam(b0, 'medium', h, false), () => search(ctx, B, world, F, ['medium', 'close'], { group: false, wholeGroup: false }, clock), clock).n;
      if (nB === 0) return [choiceOf(A, plan, before, 0, { split: at }), choiceOf(B, plan, before, 0, { split: at })];
    }
    shots.splice(si, 2, orig);
  }
  return null;
}

export function solveCameras(ctx: EvalContext, world: World, F: FrameRules, only?: Set<ResolvedShot>, clock: Clock = NO_LIMIT, report?: (n: number, findings: number) => void): CameraChoice[] {
  const out: CameraChoice[] = [];
  const shots = ctx.resolved.shots;
  shots.forEach((s, i) => { if (s.n === undefined) s.n = i + 1; });
  for (let si = 0; si < shots.length; si++) {
    const s = shots[si];
    if (only && !only.has(s)) continue;
    const group = isGroupShot(s);
    const plan = { ...s.cam };
    // the hero by the rule: a group shot is judged (and cheats to the lens) by the actor on the key word or the nearest
    const heroes = heroesNow(ctx, s);
    if (heroes[0] !== s.cam.on) s.cam = { ...s.cam, on: heroes[0] };
    const found = shotFindings(ctx, s, world, F, clock);
    const before = found.length;
    if (late(clock)) { report?.(s.n as number, Math.max(1, before)); continue; } // no time left even to measure: not solved
    // a face turned up (lying, or looking up with the arms up) is seen from above
    const faceUp = found.some((f) => f.text.includes('лежащего'));
    if (!before) { if (s.cam.on !== plan.on) out.push(choiceOf(s, plan, 0, 0)); report?.(s.n as number, 0); continue; }
    if (s.cam.rig_locked && !s.cam.eye) { report?.(s.n as number, before); continue; } // a rig the plan locked stays
    // the plan's own camera on each hero: a hand camera dollies along its line, a rig searches around the hero
    const own = onHeroes(ctx, s, heroes, world, F, (h) => ({ ...plan, on: h }) as Cam,
      () => (s.cam.eye ? dolly(ctx, s, world, F, false, clock) : search(ctx, s, world, F, rigsFor(ctx, s.cam, s, faceUp), { group, wholeGroup: false }, clock)), clock);
    if (own.n === 0) { out.push(choiceOf(s, plan, before, 0)); report?.(s.n as number, 0); continue; }
    // the dolly cannot keep the hero big and the group inside: split into an establishing and a medium part
    // a shot that is already a part of a plan shot (the director cut 4 into 4a and 4b) is not split again: its parts
    // would take the names of the plan's own (two shots «4b», 15 Nov)
    if (group && !s.part && !late(clock)) {
      const parts = trySplit(ctx, si, plan, world, F, before, clock);
      if (parts) { out.push(...parts); report?.(s.n as number, 0); si++; continue; }
    }
    // no split passes: a hand camera gives way to a rig on its hero (a wish, not a licence to fail the gates)
    let best = own;
    if (plan.eye && !late(clock)) {
      const rigs = group && s.establish ? ['wide', 'medium', 'close', 'face'] : ['medium', 'close', 'face'];
      const r = onHeroes(ctx, s, heroes, world, F, (h) => rigCam(plan, rigs[0], h, false), () => search(ctx, s, world, F, rigs, { group: false, wholeGroup: false }, clock), clock);
      if (r.n < best.n) best = r;
    }
    // a search the clock cut before it measured anything keeps the count measured before it
    const kept = Number.isFinite(best.n) ? best.n : before;
    s.cam = best.cam;
    if (JSON.stringify(s.cam) !== JSON.stringify(plan)) out.push(choiceOf(s, plan, before, kept));
    report?.(s.n as number, kept);
  }
  return out;
}
