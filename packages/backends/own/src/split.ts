// A second angle inside a shot (ADR 0012, decision 42; the standard's rules `cuts`, `shot median`, `shot p90`): a shot
// that holds a whole line is long, so it is cut in two at a moment and the second part is drawn by another lens. What
// was going on goes on: who walked walks on with the same step (the walk keeps its own beginning, before the part),
// a pose taken stays taken, a thing in flight flies on, the particles of an effect stay in the air. Pure: a shot of a
// plan in, two shots out.

type Rec = Record<string, unknown>;
export interface PlanShot { dur: number; actors: Record<string, Rec>; cam: Rec; fx?: Rec[]; props?: Rec[]; [k: string]: unknown }

const r3 = (x: number) => Math.round(x * 1000) / 1000;
const num = (x: unknown, d = 0) => (typeof x === 'number' ? x : d);

/** An actor of a shot from a moment of it on: it starts where and how the shot started it, and every action keeps its
 *  own beginning, counted from the moment (a time below zero for what began before it). The engine plays an action by
 *  its age, so a step, a slide, a turn, a jump, a pose and a face pass the cut exactly as they were: nothing is
 *  started anew. */
export function actorAt(spec: Rec, at: number): Rec {
  const acts = ((spec.act as Rec[] | undefined) ?? []).map((a) => ({ ...a, t: r3(num(a.t) - at) })).sort((p, q) => num(p.t) - num(q.t));
  return acts.length ? { ...spec, act: acts } : { ...spec };
}

/** A thing of the place after a moment of its shot: gone when its time is over, where it landed when its flight is
 *  over, on the rest of its flight when it is in the air (a straight share of its way with the height of its arc
 *  there), later by that much when its time has not come. */
function propAfter(p: Rec, at: number): Rec | null {
  const out: Rec = { ...p };
  if (typeof p.t1 === 'number') { if (p.t1 <= at + 1e-6) return null; out.t1 = r3(p.t1 - at); }
  if (typeof p.t0 === 'number') { if (p.t0 > at + 1e-6) out.t0 = r3(p.t0 - at); else delete out.t0; }
  if (Array.isArray(p.to)) {
    const tm = num(p.tm), dur = num(p.dur, 0.5), from = p.at as number[], to = p.to as number[];
    if (tm >= at - 1e-6) out.tm = r3(tm - at);
    else if (tm + dur <= at + 1e-6) { out.at = to; for (const k of ['to', 'tm', 'dur', 'arc', 'spin', 'ease']) delete out[k]; }
    else {
      const f = (at - tm) / dur, arc = num(p.arc);
      out.at = [r3(from[0] + (to[0] - from[0]) * f), r3(from[1] + (to[1] - from[1]) * f + arc * 4 * f * (1 - f)), r3(from[2] + (to[2] - from[2]) * f)];
      out.tm = 0; out.dur = r3(tm + dur - at);
      if (arc) out.arc = r3(arc * (1 - f) * (1 - f));
    }
  }
  return out;
}

/** An effect after a moment of its shot: later by that much when its time has not come; begun before the part when its
 *  particles may still be in the air (an effect is its particles by their age, so it goes on over the cut as it was);
 *  nothing when it is long over. */
function fxAfter(f: Rec, at: number): Rec | null {
  const t = num(f.t);
  return t + num(f.dur, 0) + 3.5 > at ? { ...f, t: r3(t - at) } : null;
}

/** A moment of a shot where it cannot be cut: an actor enters, rocks or tips there (those do not go on over a cut). */
export function cutBreaks(shot: PlanShot, at: number): boolean {
  for (const spec of Object.values(shot.actors)) for (const a of (spec.act as Rec[] | undefined) ?? []) {
    if ((a.enter !== undefined || a.cycle !== undefined || a.tip !== undefined) && at > num(a.t) - 0.05) return true;
  }
  return false;
}

/** A shot cut in two at `at` seconds (a moment on the grid of frames): the first part as it was, only shorter; the
 *  second with every actor where and how it was at that moment, what was left to do, the things and the effects of the
 *  rest of the time, and the lens the caller gives. */
export function splitShot(shot: PlanShot, at: number, cam: Rec): [PlanShot, PlanShot] {
  if (!(at > 0 && at < shot.dur)) throw new Error(`разрез плана в ${at} с, а план длится ${shot.dur} с`);
  const { fx, props, beam, ...rest } = shot;
  const fx2 = (fx ?? []).map((f) => fxAfter(f, at)).filter((f): f is Rec => !!f), props2 = (props ?? []).map((p) => propAfter(p, at)).filter((p): p is Rec => !!p);
  // a beam of sun creeps on over the cut as a thing of the place moves (its point of the floor is its `at`)
  const beam2 = beam ? propAfter(beam as Rec, at) : null;
  // (`continued`: the part goes on from a moment of a shot, it does not begin anything)
  const second: PlanShot = { ...rest, continued: true, dur: shot.dur - at, actors: Object.fromEntries(Object.entries(shot.actors).map(([k, v]) => [k, actorAt(v, at)])), cam,
    ...(fx2.length ? { fx: fx2 } : {}), ...(props2.length ? { props: props2 } : {}), ...(beam2 ? { beam: beam2 } : {}) };
  return [{ ...shot, dur: at }, second];
}
