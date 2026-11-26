// The map «an action has its effect» (ADR 0012, decision 44; the owner's words of 20 Nov 2026: «эффекты когда тянет
// его чтобы от земли эффекты были. Эффекты когда кушает. … в целом добавить побольше их»). What a body does in a shot
// (it starts a run, runs, is dragged, lands, eats, digs, changes its face to anger, fear, tears, love) names the
// effect of the game that goes with it and the game's sound. The stage adds them by itself; the check of a plan
// reads the same map and misses an action left without its effect. Pure: the actions of a shot in, effects out.
import { DIG, DIG_EVERY, digMoments } from '@sancho/core';
import type { FxSpec } from './particles.ts';

type Act = Record<string, unknown> & { t?: number };
/** what the map knows of an actor of a shot: its actions, how it stands at the start, what it holds */
export interface Acting { act?: Act[]; pose?: string; face?: string; props?: Record<string, unknown>[]; place?: readonly number[] }
/** an effect the map asks for: `key` is the action it answers, `on` whose it is */
export type AutoFx = FxSpec & { key: string; on: string; auto: true };
/** a sound of the game for an effect: when, its name in the game (`random/eat1`), how loud, whose action it is, the action */
export type AutoSound = [number, string, number, string, string];

const num = (x: unknown, d: number) => (typeof x === 'number' ? x : d);
const r2 = (x: number) => Math.round(x * 100) / 100;
/** the faces that carry an effect over the head, and the effect */
const EMOTES: Record<string, { type: string; dur?: number; more?: Record<string, unknown> }> = {
  anger: { type: 'angry' }, fear: { type: 'sweat' }, cry: { type: 'tears', dur: 0.9 }, cry2: { type: 'tears', dur: 0.9 }, dizzy: { type: 'dizzy', dur: 1.4 }, love: { type: 'hearts', dur: 0.5, more: { rate: 5, size: 1 } }, joy: { type: 'sparkles', more: { count: 4 } },
};
/** the texture whose crumbs fly when a thing is eaten, by the thing in the hand */
const FOOD: Record<string, string> = { cake_slice: 'cake_side', cake: 'cake_side', cake_cut: 'cake_side', cake_item: 'cake_side', bread: 'item_bread', cookie: 'item_cookie' };
/** how high a jump is from which its landing raises the ground (the small springs of a gesture do not) */
export const LAND_FROM = 0.5;

/** The effects of the map for the actors of a shot `dur` seconds long: `ground` is the block the place crumbles into.
 *  Only what begins inside the shot (or runs into it) is named. */
export function autoEffects(actors: Record<string, Acting>, dur: number, o: { ground?: string; continued?: boolean } = {}): { fx: AutoFx[]; snd: AutoSound[] } {
  const fx: AutoFx[] = [], snd: AutoSound[] = [], tex = o.ground ?? 'dirt';
  // (what happens at a moment belongs to the shot from its very start; what lasts, when a part of it is in the shot)
  const inShot = (t: number, d = 0) => t < dur - 0.02 && (d > 0 ? t + d > 0.02 : t >= -1e-6);
  for (const [on, a] of Object.entries(actors)) {
    const acts = [...(a.act ?? [])].filter((x) => x.talk !== true).sort((p, q) => num(p.t, 0) - num(q.t, 0));
    const lifts = acts.filter((x) => typeof x.lift === 'number').map((x) => ({ t: num(x.t, 0), end: num(x.t, 0) + num(x.dur, 0.22), lift: x.lift as number }));
    const food = FOOD[String((a.props ?? []).map((p) => p.kind).find((k) => typeof k === 'string' && FOOD[k]) ?? '')] ?? 'cake_side';
    let face = a.face, pose = a.pose, bites = 0, lastBite = -1;
    const bite = (t: number) => { if (!inShot(t)) return; fx.push({ type: 'eat', on, t: r2(t), tex: food, key: 'eat', auto: true }); snd.push([r2(t), `random/eat${(bites % 3) + 1}`, -9, on, 'eat']); bites++; lastBite = t; };
    const emote = (t: number, f: string, was: string | undefined) => {
      const e = EMOTES[f];
      // a face held is not an effect anew; joy after joy (a laugh, a smirk) neither
      if (!e || f === was || !inShot(t) || (f === 'joy' && (was === 'laugh' || was === 'smug' || was === 'love'))) return;
      fx.push({ type: e.type, on, t: r2(t), ...(e.dur ? { dur: r2(Math.min(e.dur, dur - t)) } : {}), ...(e.more ?? {}), key: `face ${f}`, auto: true });
    };
    // who stands eating when the shot begins takes a bite at once (not in the second part of a shot cut in two: there
    // the meal goes on as it was)
    if (pose && /^eat/.test(pose) && !o.continued) bite(0.15);
    for (const x of acts) {
      const t = num(x.t, 0);
      if (x.walk !== undefined && x.gait === 'run') {
        // a run: the ground flies from under the first step, crumbs at every step after it, a puff where it brakes
        const end = x.dur === undefined ? dur : t + num(x.dur, 0);
        if (inShot(t)) fx.push({ type: 'crumbs', on, t: r2(t + 0.05), tex, count: 5, speed: 2.6, up: 4.5, key: 'run', auto: true });
        if (inShot(t + 0.15, end - t - 0.15) && end - t > 0.35) fx.push({ type: 'kick', on, t: r2(t + 0.15), dur: r2(end - t - 0.15), tex, key: 'run', auto: true });
        if (end < dur - 0.15 && end > 0.02) fx.push({ type: 'dust', on, t: r2(end), tex, count: 3, key: 'brake', auto: true });
      }
      if (Array.isArray(x.move)) {
        // a body moved along the ground without a jump is dragged (or pulls with its heels dug in): a stream of crumbs
        // and dust from its feet for as long as it goes
        const m = x.move as number[], d = num(x.dur, 0.22), far = Math.hypot(num(m[0], 0), num(m[1], 0)), flies = lifts.some((l) => Math.abs(l.lift) >= 1 && l.t < t + d && l.end > t);
        if (far >= 1.5 && d >= 0.4 && !flies && inShot(t, d)) {
          fx.push({ type: 'drag', on, t: r2(t), dur: r2(d), tex, key: 'drag', auto: true });
          for (let k = 0; t + k * 0.32 < Math.min(dur, t + d); k++) if (t + k * 0.32 >= 0) snd.push([r2(t + k * 0.32), `dig/gravel${(k % 4) + 1}`, -13, on, 'drag']);
        }
      }
      if (Array.isArray(x.dig) && (x.dig as unknown[]).length >= 3) {
        // a dig (the act `dig`): the ground flies where the blade goes in, with the game's sound of sand dug, and off
        // the blade where it is thrown, out to the side of the hand
        const pt = x.dig as number[], every = Math.max(0.4, num(x.every, DIG_EVERY)), m = digMoments(t, num(x.dur, every), every);
        const yaw = (num(a.place?.[2], 0) * Math.PI) / 180, sx = x.hand === 'Left' ? -1 : 1, rx = Math.cos(yaw) * sx, rz = -Math.sin(yaw) * sx;
        m.plunge.forEach((at, i) => {
          if (!inShot(at)) return;
          fx.push({ type: 'crumbs', on, t: r2(at), at: [pt[0], pt[1], pt[2]], tex, count: 5, speed: 1.6, up: 3, key: 'dig', auto: true });
          snd.push([r2(at), `dig/sand${(i % 4) + 1}`, -10, on, 'dig']);
        });
        // (a heap the sand goes to, `heap`: thrown from over the way to it, no farther than the blade goes, and it
        // lands on the heap a moment later)
        const heap = Array.isArray(x.heap) && (x.heap as unknown[]).length >= 3 ? (x.heap as number[]) : null;
        const far = heap ? Math.hypot(heap[0] - pt[0], heap[2] - pt[2]) : 0, f = heap ? Math.min(1, DIG.far / Math.max(1e-6, far)) : 0;
        const from = heap ? [r2(pt[0] + (heap[0] - pt[0]) * f), r2(Math.max(pt[1], heap[1]) + DIG.lift), r2(pt[2] + (heap[2] - pt[2]) * f)] : [r2(pt[0] + rx * DIG.side), r2(pt[1] + DIG.lift), r2(pt[2] + rz * DIG.side)];
        const dir = heap ? [r2(((heap[0] - pt[0]) / Math.max(1e-6, far)) * 2.6), 0, r2(((heap[2] - pt[2]) / Math.max(1e-6, far)) * 2.6)] : [r2(rx * 2.6), 0, r2(rz * 2.6)];
        for (const at of m.toss) {
          if (inShot(at)) fx.push({ type: 'crumbs', on, t: r2(at), at: from, dir, fall: r2(from[1] - (heap ? heap[1] : pt[1])), tex, count: 6, speed: 0.8, up: 1.4, key: 'dig toss', auto: true });
          if (heap && inShot(at + 0.35)) fx.push({ type: 'crumbs', on, t: r2(at + 0.35), at: [heap[0], heap[1], heap[2]], tex, count: 3, speed: 0.9, up: 1.6, key: 'dig heap', auto: true });
        }
      }
      if (typeof x.lift === 'number' && x.lift >= LAND_FROM) {
        // a landing: the higher the jump, the more ground it raises; from a high one the game's sound of a fall
        const land = t + num(x.dur, 0.22), power = Math.min(3, x.lift / 1.2);
        if (inShot(land) && land > 0.02) {
          fx.push({ type: 'land', on, t: r2(land), power: r2(power), tex, key: 'land', auto: true });
          if (x.lift >= 1.5) snd.push([r2(land), x.lift >= 4 ? 'damage/fallbig' : 'damage/fallsmall', -8, on, 'land']);
        }
      }
      if (typeof x.pose === 'string') {
        if (/^eat/.test(x.pose) && x.pose !== pose) bite(t + 0.1);
        if (x.pose === 'dig' && inShot(t)) fx.push({ type: 'crumbs', on, t: r2(t + 0.05), tex, count: 4, speed: 2.4, up: 5, key: 'dig', auto: true });
        pose = x.pose;
      }
      if (typeof x.face === 'string') { emote(t, x.face, face); face = x.face; }
    }
    // the meal ends with the game's burp
    if (bites >= 2 && lastBite + 0.6 < dur - 0.2) snd.push([r2(lastBite + 0.6), 'random/burp', -11, on, 'eat']);
  }
  return { fx: fx.sort((p, q) => num(p.t, 0) - num(q.t, 0)), snd: snd.sort((p, q) => p[0] - q[0]) };
}

/** The effects of the map a shot of a plan lacks: an action named by the map with no effect of its key on its actor
 *  at about its moment. */
export function missingEffects(shot: { dur: number; actors: Record<string, Acting>; fx?: FxSpec[]; continued?: boolean }, o: { ground?: string } = {}): AutoFx[] {
  const have = shot.fx ?? [];
  // (an effect of the same kind the staging gives the actor itself answers the action as well as the map's own)
  return autoEffects(shot.actors, shot.dur, { ...o, continued: shot.continued }).fx.filter((want) => !have.some((f) => (f.key === want.key || f.type === want.type) && f.on === want.on && num(f.t, 0) <= num(want.t, 0) + num(want.dur as number | undefined, 0) + 0.25 && num(f.t, 0) + num(f.dur as number | undefined, 0) >= num(want.t, 0) - 0.25));
}
