// A second angle inside a shot (ADR 0012, decision 42; the standard's rules `cuts`, `shot median`, `shot p90`): a shot
// that holds a whole line is long, so it is cut in two at a moment and the second part is drawn by another lens. What
// was going on goes on: who walked walks the rest of its way from where it was, a pose taken stays taken, a thing in
// flight flies on, an effect that lasts lasts. Pure: a shot of a plan in, two shots out.

type Rec = Record<string, unknown>;
export interface PlanShot { dur: number; actors: Record<string, Rec>; cam: Rec; fx?: Rec[]; props?: Rec[]; [k: string]: unknown }

const r3 = (x: number) => Math.round(x * 1000) / 1000;
const num = (x: unknown, d = 0) => (typeof x === 'number' ? x : d);
const yawOf = (dx: number, dz: number) => { const y = r3((Math.atan2(-dx, -dz) * 180) / Math.PI); return y === -180 ? 180 : y; };

/** Where an actor of a shot is and how it stands at a moment of it, and what it still has to do after that moment
 *  (times from the moment). A walk under way is cut at the point it has reached (by the share of its time, along its
 *  way); a move under way by its share; a jump under way is dropped (the cut hides the landing). */
export function actorAt(spec: Rec, at: number, shotDur: number): Rec {
  let [x, z, yaw] = spec.place as number[];
  const dy = (spec.place as number[])[3];
  let pose = spec.pose as string | undefined, face = spec.face as string | undefined;
  const rest: Rec[] = [];
  for (const a of [...((spec.act as Rec[] | undefined) ?? [])].sort((p, q) => num(p.t) - num(q.t))) {
    const t = num(a.t);
    if (t >= at - 1e-6) { rest.push({ ...a, t: r3(t - at) }); continue; }
    if (a.walk !== undefined) {
      const w = a.walk as number[] | number[][], pts = (Array.isArray(w[0]) ? w : [w]) as number[][], end = a.dur === undefined ? shotDur : t + num(a.dur);
      const way = [[x, z], ...pts], lens = way.slice(1).map((p, i) => Math.hypot(p[0] - way[i][0], p[1] - way[i][1])), total = lens.reduce((s, l) => s + l, 0);
      let go = total * Math.min(1, (at - t) / Math.max(end - t, 1e-6)), i = 0;
      while (i < lens.length - 1 && go > lens[i]) { go -= lens[i]; i++; }
      const f = lens[i] > 1e-9 ? Math.min(1, go / lens[i]) : 1;
      if (lens[i] > 1e-9) yaw = yawOf(way[i + 1][0] - way[i][0], way[i + 1][1] - way[i][1]);
      x = r3(way[i][0] + (way[i + 1][0] - way[i][0]) * f); z = r3(way[i][1] + (way[i + 1][1] - way[i][1]) * f);
      if (end > at + 1e-6) rest.push({ ...a, t: 0, walk: [...(f < 1 - 1e-6 ? [way[i + 1]] : []), ...way.slice(i + 2)], dur: r3(end - at) });
      continue;
    }
    const f = Math.min(1, (at - t) / Math.max(num(a.dur, 0.22), 1e-6));
    if (Array.isArray(a.move)) {
      const m = a.move as number[];
      x = r3(x + m[0] * f); z = r3(z + m[1] * f); yaw = r3(yaw + num(m[2]) * f);
      if (f < 1 - 1e-6) rest.push({ ...a, t: 0, move: m.map((v) => r3(num(v) * (1 - f))), dur: r3(t + num(a.dur, 0.22) - at) });
    }
    if (typeof a.turn === 'number') {
      yaw = r3(yaw + a.turn * f);
      if (f < 1 - 1e-6) rest.push({ ...a, t: 0, turn: r3(a.turn * (1 - f)), dur: r3(t + num(a.dur, 0.22) - at) });
    }
    if (typeof a.pose === 'string') pose = a.pose;
    if (typeof a.face === 'string') face = a.face;
  }
  const { act: _act, place: _place, pose: _pose, face: _face, ...keep } = spec;
  return { place: dy === undefined || dy === null ? [x, z, yaw] : [x, z, yaw, dy], ...(pose ? { pose } : {}), ...(face ? { face } : {}), ...keep, ...(rest.length ? { act: rest.sort((p, q) => num(p.t) - num(q.t)) } : {}) };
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

/** An effect after a moment of its shot: later by that much, the rest of it when it lasts, nothing when it is over. */
function fxAfter(f: Rec, at: number): Rec | null {
  const t = num(f.t);
  if (t >= at - 1e-6) return { ...f, t: r3(t - at) };
  // an effect that goes on (it gives off its things at a rate for its `dur`); the others happen at their moment
  return typeof f.rate === 'number' && typeof f.dur === 'number' && t + f.dur > at + 0.1 ? { ...f, t: 0, dur: r3(t + f.dur - at) } : null;
}

/** A moment of a shot where a cut would show a jump: a body in a flight (a lift of a stud or more, a move with it). */
export function cutBreaks(shot: PlanShot, at: number): boolean {
  for (const spec of Object.values(shot.actors)) for (const a of (spec.act as Rec[] | undefined) ?? []) {
    const t = num(a.t), end = t + num(a.dur, 0.22);
    if (typeof a.lift === 'number' && Math.abs(a.lift) >= 1 && at > t - 0.05 && at < end + 0.05) return true;
    if ((a.enter !== undefined || a.cycle !== undefined || a.tip !== undefined) && at > t - 0.05) return true;
  }
  return false;
}

/** A shot cut in two at `at` seconds (a moment on the grid of frames): the first part as it was, only shorter; the
 *  second with every actor where and how it was at that moment, what was left to do, the things and the effects of the
 *  rest of the time, and the lens the caller gives. */
export function splitShot(shot: PlanShot, at: number, cam: Rec): [PlanShot, PlanShot] {
  if (!(at > 0 && at < shot.dur)) throw new Error(`разрез плана в ${at} с, а план длится ${shot.dur} с`);
  const { fx, props, ...rest } = shot;
  const fx2 = (fx ?? []).map((f) => fxAfter(f, at)).filter((f): f is Rec => !!f), props2 = (props ?? []).map((p) => propAfter(p, at)).filter((p): p is Rec => !!p);
  const second: PlanShot = { ...rest, dur: shot.dur - at, actors: Object.fromEntries(Object.entries(shot.actors).map(([k, v]) => [k, actorAt(v, at, shot.dur)])), cam,
    ...(fx2.length ? { fx: fx2 } : {}), ...(props2.length ? { props: props2 } : {}) };
  // a walk that lasts to the end of its shot keeps its pace in the shorter first part
  const first: PlanShot = { ...shot, dur: at, actors: Object.fromEntries(Object.entries(shot.actors).map(([k, v]) => [k, Array.isArray(v.act)
    ? { ...v, act: (v.act as Rec[]).map((a) => (a.walk !== undefined && a.dur === undefined ? { ...a, dur: r3(shot.dur - num(a.t)) } : a)) } : v])) };
  return [first, second];
}
