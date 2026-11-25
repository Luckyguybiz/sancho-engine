// A body that only fidgets: it stands on its spot and goes back and forth between the same two poses, and nothing
// changes around it. The staging tools did this on purpose (the beach's `busy(a, b, ...)`: «two poses in turn: the
// engine's rule against a body standing idle»): the norms idle, still and frozen count any motion of a part as an
// action, so a flip of two poses every half second passed them all. On the screen it is a hero who jerks his arms
// and does nothing (the owner, 25.11.2026, the beach, part 5, plan 1: «они просто руками дёргают, хотя должны класть
// и взаимодействовать с предметами… если персонаж что-то делает, он должен это делать»).
// The rule reads the plan itself: the keys of a body's poses in a shot, the effects and the things of the shot.
import type { ActSpec } from '@sancho/schema';

export interface FidgetNorm { flips: number; step: number; reach: number }
export interface Fidget { from: number; to: number; a: string; b: string; flips: number }

type Act = ActSpec & { walk?: unknown; enter?: unknown; run?: unknown; move?: number[]; t?: number; pose?: string; dur?: number };

/** The stretches of a shot where a body goes A, B, A, B between two poses, each change no later than `step` seconds
 *  after the one before, `flips` changes or more in a row, and does not travel meanwhile. Seconds of the shot. */
export function poseFlips(acts: readonly ActSpec[], dur: number, n: Pick<FidgetNorm, 'flips' | 'step'>): Fidget[] {
  const all = acts as readonly Act[];
  const keys = all.filter((x) => typeof x.pose === 'string' && (x.t ?? 0) < dur - 1e-6).map((x) => ({ t: Math.max(0, x.t ?? 0), pose: x.pose! })).sort((p, q) => p.t - q.t);
  // a body on its way is doing something: its steps, not its poses, are what is seen
  const travels = all.filter((x) => x.walk !== undefined || x.enter !== undefined || (Array.isArray(x.move) && Math.hypot(x.move[0] ?? 0, x.move[1] ?? 0) > 0.5))
    .map((x) => ({ t0: x.t ?? 0, t1: x.walk !== undefined && x.dur === undefined ? dur : (x.t ?? 0) + (x.dur ?? 0.22) }));
  const out: Fidget[] = [];
  let start = 0;
  const close = (end: number) => {
    // keys start..end go A, B, A, B: end - start changes
    const flips = end - start;
    if (flips < n.flips) return;
    const from = keys[start].t, to = Math.min(dur, keys[end].t + n.step);
    if (travels.some((w) => w.t0 < to - 1e-6 && w.t1 > from + 1e-6)) return;
    // a hand that goes to a thing meanwhile (the act `reach`, ADR 0015) is the work itself
    if (all.some((x) => (Array.isArray((x as { reach?: unknown }).reach) || Array.isArray((x as { dig?: unknown }).dig)) && (x.t ?? 0) < to - 1e-6 && (x.t ?? 0) + (x.dur ?? 1) > from + 1e-6)) return;
    out.push({ from, to, a: keys[start].pose, b: keys[start + 1].pose, flips });
  };
  for (let i = 1; i <= keys.length; i++) {
    const goesOn = i < keys.length && keys[i].pose !== keys[i - 1].pose && keys[i].t - keys[i - 1].t <= n.step + 1e-6 && (i - start < 2 || keys[i].pose === keys[i - 2].pose);
    if (goesOn) continue;
    close(i - 1);
    // the next run may begin with the last two keys of this one (A, B, then C: B, C starts anew)
    start = i < keys.length && i - 1 > start && keys[i].pose !== keys[i - 1].pose && keys[i].t - keys[i - 1].t <= n.step + 1e-6 ? i - 1 : i;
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
