// A body that only fidgets: it stands on its spot and goes back and forth between the same two poses, and nothing
// changes around it. The staging tools did this on purpose (the beach's `busy(a, b, ...)`: «two poses in turn: the
// engine's rule against a body standing idle»): the norms idle, still and frozen count any motion of a part as an
// action, so a flip of two poses every half second passed them all. On the screen it is a hero who jerks his arms
// and does nothing (the owner, 25.11.2026, the beach, part 5, plan 1: «они просто руками дёргают, хотя должны класть
// и взаимодействовать с предметами… если персонаж что-то делает, он должен это делать»).
// The rule reads the plan itself: the keys of a body's poses in a shot, the effects and the things of the shot.
import type { ActSpec } from '@sancho/schema';

export interface FidgetNorm { flips: number; step: number; reach: number }
/** `others`: the body keeps coming back to pose `a` and shows these poses between (two and more of them) */
export interface Fidget { from: number; to: number; a: string; b: string; flips: number; others?: string[] }

type Act = ActSpec & { walk?: unknown; enter?: unknown; run?: unknown; move?: number[]; t?: number; pose?: string; dur?: number };

interface Key { t: number; pose: string }
/** The runs of keys linked one to the next (another pose, no later than `step` after the one before) that stay a
 *  going back and forth: the keys at the even places of the run are one pose and those at the odd places are one
 *  pose (A, B, A, B), or, with `home`, one of the two (A, B, A, C: the body keeps coming back to A). */
function runsOf(keys: readonly Key[], step: number, home: boolean): { s: number; e: number; even: boolean }[] {
  const out: { s: number; e: number; even: boolean }[] = [];
  let start = 0, even = true, odd = true;
  for (let i = 1; i <= keys.length; i++) {
    const linked = i < keys.length && keys[i].pose !== keys[i - 1].pose && keys[i].t - keys[i - 1].t <= step + 1e-6;
    let e: boolean = even, o: boolean = odd;
    if (linked && i - start >= 2) { if ((i - start) % 2 === 0) e = e && keys[i].pose === keys[start].pose; else o = o && keys[i].pose === keys[start + 1].pose; }
    if (linked && (home ? e || o : e && o)) { even = e; odd = o; continue; }
    if (i - 1 > start) out.push({ s: start, e: i - 1, even });
    // the next run may begin with the last two keys of this one (A, B, then C: B, C starts anew)
    start = linked && i - 1 > start ? i - 1 : i;
    even = odd = true;
  }
  return out;
}

/** The stretches of a shot where a body goes A, B, A, B between two poses, each change no later than `step` seconds
 *  after the one before, `flips` changes or more in a row, and does not travel meanwhile. Seconds of the shot.
 *
 *  With `own` (the stretches the body speaks itself) it also finds a body that keeps coming back to one pose with
 *  other poses between, A, B, A, C: the loop of a listener, its base, a pose, the base, another pose (gestures.ts
 *  listenActs). The rule did not see it: a run went on only while a pose was the one of two keys before (the lessons
 *  audit of 28 Nov 2026; the owner on the wedding film, 27 Nov 2026: «просто махает руками, ничего не происходит»).
 *  It is looked for only while the body is silent: a hero who talks with its hands comes back to its base between
 *  the gestures of its words, and that is acting. */
export function poseFlips(acts: readonly ActSpec[], dur: number, n: Pick<FidgetNorm, 'flips' | 'step'>, own?: readonly (readonly [number, number])[]): Fidget[] {
  const all = acts as readonly Act[];
  const keys = all.filter((x) => typeof x.pose === 'string' && (x.t ?? 0) < dur - 1e-6).map((x) => ({ t: Math.max(0, x.t ?? 0), pose: x.pose! })).sort((p, q) => p.t - q.t);
  // a body on its way is doing something: its steps, not its poses, are what is seen
  const travels = all.filter((x) => x.walk !== undefined || x.enter !== undefined || (Array.isArray(x.move) && Math.hypot(x.move[0] ?? 0, x.move[1] ?? 0) > 0.5))
    .map((x) => ({ t0: x.t ?? 0, t1: x.walk !== undefined && x.dur === undefined ? dur : (x.t ?? 0) + (x.dur ?? 0.22) }));
  const out: Fidget[] = [];
  /** keys ks[s..e] go back and forth: e - s changes */
  const close = (ks: readonly Key[], s: number, e: number, others?: { home: string; between: string[] }) => {
    const flips = e - s;
    if (flips < n.flips) return;
    const from = ks[s].t, to = Math.min(dur, ks[e].t + n.step);
    if (travels.some((w) => w.t0 < to - 1e-6 && w.t1 > from + 1e-6)) return;
    // a hand that goes to a thing meanwhile (the act `reach`, ADR 0015) is the work itself
    if (all.some((x) => (Array.isArray((x as { reach?: unknown }).reach) || Array.isArray((x as { dig?: unknown }).dig)) && (x.t ?? 0) < to - 1e-6 && (x.t ?? 0) + (x.dur ?? 1) > from + 1e-6)) return;
    out.push(others ? { from, to, a: others.home, b: others.between[0], flips, others: others.between } : { from, to, a: ks[s].pose, b: ks[s + 1].pose, flips });
  };
  for (const r of runsOf(keys, n.step, false)) close(keys, r.s, r.e);
  if (own) {
    // the keys of each stretch the body is silent in: a key inside its own line ends the stretch
    const talks = (t: number) => own.some(([a, b]) => t >= a - 1e-6 && t < b - 1e-6);
    const quiet: Key[][] = [[]];
    for (const k of keys) { if (talks(k.t)) { if (quiet[quiet.length - 1].length) quiet.push([]); } else quiet[quiet.length - 1].push(k); }
    const two = out.length;
    for (const ks of quiet) for (const r of runsOf(ks, n.step, true)) {
      const home = r.even ? ks[r.s].pose : ks[r.s + 1].pose;
      const between = [...new Set(ks.slice(r.s, r.e + 1).map((k) => k.pose).filter((p) => p !== home))];
      if (between.length > 1) close(ks, r.s, r.e, { home, between });   // (one pose between is A, B, A, B: found above)
    }
    // a run of two poses inside a longer coming back to one of them is told once, by the longer
    const wide = out.slice(two);
    return out.filter((f, i) => i >= two || !wide.some((w) => w.from <= f.from + 1e-6 && w.to >= f.to - 1e-6)).sort((p, q) => p.from - q.from);
  }
  return out;
}

interface Thing { at?: number[]; to?: number[]; tm?: number; dur?: number; t0?: number; t1?: number }
interface Effect { t?: number; at?: number[]; who?: string; on?: string }

/** The body does work on something in this stretch, so its two poses are a work shown and not a fidget:
 *  it holds a tool and an effect of the game goes off at it (a spade's dig with its sand), or a thing of the shot
 *  travels within its reach (a thing thrown, carried, put down). An effect alone does not count, nor a thing that
 *  only appears beside it: the owner's shot (the beach, part 5, plan 1) had sand crumbs and a castle that popped up,
 *  and still showed two heroes who jerk their arms and touch nothing. `place` is the body's [x, z]. */
export function worksOnSomething(id: string, place: readonly number[], f: Fidget, fx: readonly Effect[], things: readonly Thing[], reach: number, holdsTool = false): boolean {
  const near = (p?: readonly number[]) => !!p && Math.hypot((p[0] ?? 0) - (place[0] ?? 0), (p[2] ?? p[1] ?? 0) - (place[1] ?? 0)) <= reach;
  const inside = (t: number) => t >= f.from - 0.2 && t <= f.to + 1e-6;
  if (holdsTool && fx.some((e) => inside(e.t ?? 0) && (e.who === id || e.on === id || near(e.at)))) return true;
  return things.some((p) => p.to !== undefined && inside(p.tm ?? 0) && (near(p.at) || near(p.to)));
}
