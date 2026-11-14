// Camera solver (requirements 5.1 to 5.7 on SceneState, before any render). One rule for every shot, no exceptions
// (coordinator, 14 Nov): the frame gates judge the shot's hero, which for a group shot is the actor on the key word, else
// the participant nearest the camera. A camera placed by hand is a wish, not a licence to fail the gates: it dollies
// along its own line of sight until the hero is big enough. When the dolly throws the group out of the frame, the shot is
// split at a word into an establishing part of at most a second (the whole group in the frame) and a medium part on the
// hero. A rig camera tries other azimuths, distances, rigs, heights and orbits around its subject. Of the cameras that
// pass, the one nearest the plan's own wins. Runs after the staging solver.
import type { ResolvedShot, GateFinding } from '@sancho/schema';
import { evaluate, heroesOf, isGroupShot, splitShot, splitTimes, type EvalContext } from '@sancho/core';
import { measure, judge, worldMeasure, judgeWorld, phraseCastFindings, sampleTimes, type World, type FrameRules, type WorldMeasure } from '@sancho/gates';

export interface CameraChoice {
  shot: number; part?: 'a' | 'b'; az: number; dist: number; rig: string; up?: number; orbit?: number; sweep?: number;
  hero?: string; split?: number; before: number; after: number;
}

const AZ = [0, 20, -20, 40, -40, 60, -60];
const DIST = [1, 1.25, 0.85, 1.5, 0.7];
/** a group shot moves in finer steps (the whole group has to stay inside the frame while the hero grows): the azimuth in
 *  5 degree steps near the plan's, the dolly in 2.5% steps down to half the distance */
const AZ_GROUP = [0, 5, -5, 10, -10, 20, -20, 30, -30, 45, -45, 60, -60];
const DIST_GROUP = [...Array.from({ length: 21 }, (_, i) => +(1 - i * 0.025).toFixed(3)), 1.1, 1.25];
/** the sweep across the group kept, halved or dropped (a full sweep carried the edge actor's head out of the zone) */
const SWEEP = [1, 0.5, 0];
/** other rigs a shot may fall back to, in order: a giant reads from below (4.5), a top view of one actor on the floor
 *  becomes a wide shot with the place in it (5.6), a face too big becomes a medium (5.2) */
const FALLBACK: Record<string, string[]> = { high: ['wide', 'medium'], top: ['high', 'wide'], face: ['close', 'medium'], close: ['medium'] };
/** the lens raised by this many rig units, tried only when azimuth, distance and rig found no clean camera */
const UP = [0, 0.6, 1.2];
/** the orbit kept (a long orbit at ground level ran the lens along a wall), tried last */
const ORBIT = [1, 0.5, 0];
/** the hand camera's dolly: the lens moved this fraction of the way to its aim point, in 2% steps down to 40% */
const DOLLY = Array.from({ length: 30 }, (_, i) => +(0.98 - i * 0.02).toFixed(2));
/** at most this many cameras tried for one shot in one search (a shot with no clean camera keeps the best found) */
const BUDGET = 700;

type Cam = ResolvedShot['cam'];

/** error findings of one shot (frame and world gates, without 4.6 which the staging solver owns) */
export function shotFindings(ctx: EvalContext, s: ResolvedShot, world: World, F: FrameRules): GateFinding[] {
  const out: GateFinding[] = [];
  const ms: WorldMeasure[] = [];
  for (const t of sampleTimes(s)) {
    const st = evaluate(ctx, t);
    const wm = worldMeasure(st, s, world, ctx.rigs, ctx.episode.cast);
    ms.push(wm);
    out.push(...judge(measure(st, s, ctx.rigs, ctx.episode.cast), s, F), ...judgeWorld(wm, s));
  }
  out.push(...phraseCastFindings(ms, s, ctx.episode.cast));
  return out.filter((f) => f.severity === 'error' && f.requirement !== '4.6');
}

/** every participant's head inside the frame at every sample (an establishing shot shows the whole group) */
function groupInFrame(ctx: EvalContext, s: ResolvedShot): boolean {
  for (const t of sampleTimes(s)) {
    const m = measure(evaluate(ctx, t), s, ctx.rigs, ctx.episode.cast);
    for (const b of [m.head, ...m.others.map((o) => o.head)]) if (!b[4] || b[0] < 0 || b[2] > 1 || b[1] < 0 || b[3] > 1) return false;
  }
  return true;
}

/**
 * Findings of a shot's current camera (the same as shotFindings), and an establishing part that loses part of the group
 * counts one more. With a cap the count stops once it reaches the cap: a search only needs to know that a camera is no
 * better than the best so far, and the frame gates (cheap) come before the rays through the map (dear).
 */
function score(ctx: EvalContext, s: ResolvedShot, world: World, F: FrameRules, wholeGroup: boolean, cap = Infinity): number {
  const times = sampleTimes(s);
  const states = times.map((t) => evaluate(ctx, t));
  const err = (fs: GateFinding[]) => fs.filter((f) => f.severity === 'error' && f.requirement !== '4.6').length;
  let n = 0;
  for (const st of states) { n += err(judge(measure(st, s, ctx.rigs, ctx.episode.cast), s, F)); if (n >= cap) return n; }
  if (wholeGroup && !groupInFrame(ctx, s)) { n++; if (n >= cap) return n; }
  const ms: WorldMeasure[] = [];
  for (const st of states) {
    const wm = worldMeasure(st, s, world, ctx.rigs, ctx.episode.cast);
    ms.push(wm);
    n += err(judgeWorld(wm, s));
    if (n >= cap) return n;
  }
  return n + err(phraseCastFindings(ms, s, ctx.episode.cast));
}

const dollied = (c: Cam, f: number): Cam => {
  const e = c.eye as number[], l = c.look as number[];
  return { ...c, eye: e.map((x, i) => +(l[i] + (x - l[i]) * f).toFixed(3)) } as Cam;
};

/** a hand camera dollies along its line of sight; the first step that passes, else the step with the fewest findings */
function dolly(ctx: EvalContext, s: ResolvedShot, world: World, F: FrameRules, wholeGroup: boolean): number {
  const cam0 = s.cam;
  let best = { f: 1, n: score(ctx, s, world, F, wholeGroup) };
  if (best.n) for (const f of DOLLY) {
    s.cam = dollied(cam0, f);
    const n = score(ctx, s, world, F, wholeGroup, best.n);
    if (n < best.n) best = { f, n };
    if (n === 0) break;
  }
  s.cam = best.f === 1 ? cam0 : dollied(cam0, best.f);
  return best.n;
}

/** a rig camera: azimuth, distance (the dolly), rig, height, orbit and for a group the sweep; the first that passes, else
 *  the fewest findings; on a tie the one nearest the plan's own camera */
function search(ctx: EvalContext, s: ResolvedShot, world: World, F: FrameRules, rigs: string[], o: { group: boolean; wholeGroup: boolean }): number {
  const cam0 = { ...s.cam };
  const base = score(ctx, s, world, F, o.wholeGroup);
  if (!base) return 0;
  const azs = o.group ? AZ_GROUP : AZ, dists = o.group ? DIST_GROUP : DIST, sweeps = o.group && cam0.sweep ? SWEEP : [1];
  let best: { cam: Cam; n: number } = { cam: cam0, n: base };
  // a group dollies along each azimuth (the distance inside), any other shot keeps the old order (the azimuth inside)
  const pairs = o.group ? azs.flatMap((daz) => dists.map((dist) => [daz, dist])) : dists.flatMap((dist) => azs.map((daz) => [daz, dist]));
  let first = true, tries = 0;
  search: for (const ok of ORBIT) for (const up of UP) for (const rig of rigs) for (const sw of sweeps) for (const [daz, dist] of pairs) {
    if (first) { first = false; continue; } // the plan's own camera, measured above
    if (ok !== 1 && !cam0.orbit) continue;
    if (++tries > BUDGET) break search;
    const orbit = cam0.orbit === undefined ? undefined : (cam0.orbit as number) * ok;
    const sweep = cam0.sweep === undefined ? undefined : +((cam0.sweep as number) * sw).toFixed(3);
    s.cam = { ...cam0, rig, az: ((cam0.az as number) ?? 0) + daz, dist: +(((cam0.dist as number) ?? 1) * dist).toFixed(3), up: ((cam0.up as number) ?? 0) + up, orbit, sweep } as Cam;
    const n = score(ctx, s, world, F, o.wholeGroup, best.n);
    if (n < best.n) best = { cam: s.cam, n };
    if (best.n === 0) break search;
  }
  s.cam = best.cam;
  return best.n;
}

const rigsFor = (ctx: EvalContext, cam: Cam): string[] => {
  const own = cam.rig as string;
  const scale = ctx.episode.cast[cam.on]?.scale ?? 1;
  return [own, ...(scale > 1.5 ? ['low', 'worm'] : FALLBACK[own] ?? [])].filter((r, i, a) => a.indexOf(r) === i);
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
function onHeroes(ctx: EvalContext, s: ResolvedShot, heroes: string[], world: World, F: FrameRules, make: (on: string) => Cam, solve: () => number): { n: number; cam: Cam } {
  let best: { n: number; cam: Cam } | null = null;
  for (const h of heroes) {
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
function trySplit(ctx: EvalContext, si: number, plan: Cam, world: World, F: FrameRules, before: number): CameraChoice[] | null {
  const shots = ctx.resolved.shots;
  const orig = shots[si];
  const src = { ...orig, cam: { ...plan } };
  const ep = ctx.episode;
  for (const at of splitTimes(src, ep.words, ep.start ?? 0, ep.lead ?? 0.06, F.establish_max_s ?? 1)) {
    const [A, B] = splitShot(src, at, src.n as number);
    shots.splice(si, 1, A, B);
    // the establishing part: the hero by the rule inside its own time, the whole group in the frame; the plan's camera
    // first (a hand camera dollied, a rig searched), then a group rig on the hero
    const a0 = A.cam, heroesA = heroesNow(ctx, A);
    let nA = onHeroes(ctx, A, heroesA, world, F, (h) => ({ ...a0, on: h, ...(a0.eye ? {} : { group: true }) }) as Cam,
      () => (A.cam.eye ? dolly(ctx, A, world, F, true) : search(ctx, A, world, F, [...new Set([A.cam.rig as string, 'wide', 'medium'])], { group: true, wholeGroup: true }))).n;
    if (nA && a0.eye) nA = onHeroes(ctx, A, heroesA, world, F, (h) => rigCam(a0, 'wide', h, true), () => search(ctx, A, world, F, ['wide', 'medium'], { group: true, wholeGroup: true })).n;
    if (nA === 0) {
      // the medium part: a medium on its hero (the actor on the key word when it falls here, else the nearest)
      const b0 = B.cam;
      const nB = onHeroes(ctx, B, heroesNow(ctx, B), world, F, (h) => rigCam(b0, 'medium', h, false), () => search(ctx, B, world, F, ['medium', 'close'], { group: false, wholeGroup: false })).n;
      if (nB === 0) return [choiceOf(A, plan, before, 0, { split: at }), choiceOf(B, plan, before, 0, { split: at })];
    }
    shots.splice(si, 2, orig);
  }
  return null;
}

export function solveCameras(ctx: EvalContext, world: World, F: FrameRules, only?: Set<ResolvedShot>): CameraChoice[] {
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
    const before = shotFindings(ctx, s, world, F).length;
    if (!before) { if (s.cam.on !== plan.on) out.push(choiceOf(s, plan, 0, 0)); continue; }
    if (s.cam.rig_locked && !s.cam.eye) continue; // a rig the plan locked stays
    // the plan's own camera on each hero: a hand camera dollies along its line, a rig searches around the hero
    const own = onHeroes(ctx, s, heroes, world, F, (h) => ({ ...plan, on: h }) as Cam,
      () => (s.cam.eye ? dolly(ctx, s, world, F, false) : search(ctx, s, world, F, rigsFor(ctx, s.cam), { group, wholeGroup: false })));
    if (own.n === 0) { out.push(choiceOf(s, plan, before, 0)); continue; }
    // the dolly cannot keep the hero big and the group inside: split into an establishing and a medium part
    if (group) {
      const parts = trySplit(ctx, si, plan, world, F, before);
      if (parts) { out.push(...parts); si++; continue; }
    }
    // no split passes: a hand camera gives way to a rig on its hero (a wish, not a licence to fail the gates)
    let best = own;
    if (plan.eye) {
      const rigs = group && s.establish ? ['wide', 'medium', 'close', 'face'] : ['medium', 'close', 'face'];
      const r = onHeroes(ctx, s, heroes, world, F, (h) => rigCam(plan, rigs[0], h, false), () => search(ctx, s, world, F, rigs, { group: false, wholeGroup: false }));
      if (r.n < best.n) best = r;
    }
    s.cam = best.cam;
    if (JSON.stringify(s.cam) !== JSON.stringify(plan)) out.push(choiceOf(s, plan, before, best.n));
  }
  return out;
}
