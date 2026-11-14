// Motion gates over every frame of the episode (requirements 6.2 and the motion part of 4.6): a camera jump (a cut, a
// punch-in, a whip) lands on a word; no camera jitter outside the shakes the plan asks for on a key word; nothing frozen
// longer than the target (Gneef: no still frame at all, docs EMOTION_PACING_GREENBRO.md); nobody pops in, out or jumps
// across the floor in the middle of a shot. Computed from evaluate(): no recording needed.
import type { Vec3, SceneState, GateFinding } from '@sancho/schema';
import { evaluate, rigMetricsOf, type EvalContext } from '@sancho/core';

export interface MotionRules {
  jump_deg: number;      // the view turns more than this in one frame: a jump
  jump_move: number;     // or the lens moves more than this share of its distance to the subject in one frame
  jump_fov: number;      // or the field of view changes more than this share in one frame (punch-in)
  word_tol: number;      // a jump this close to the start of a word is on the word (seconds)
  jitter_flips: number;  // this many reversals of the camera's motion within jitter_window is jitter
  jitter_window: number;
  jitter_min_s: number;  // a tremor this short is a blow on a word (a shout's jolt), longer is jitter (coordinator 15 Nov)
  shake_len: number;     // a shake the plan asks for lasts this long from its key word (ShotRig: 0.35 s)
  freeze_max_s: number;  // nothing moves for longer than this: frozen
  teleport: number;      // a torso moves more than this many rig units in one frame inside a shot
  pop_ratio: number;     // and this many times more than in the frames around it: a pop, not a fast move (a jump starts fast and slows)
}
/** the tremors that are jitter: longer than jitter_min_s (a short blow on a word, as a shout's jolt of 0.2 s, is asked
 *  for: «короткий удар на слове да, дрожь дольше 0,2 с нет», coordinator 15 Nov; v9 flagged 0.07 and 0.1 s in 2a, 2b) */
export const longJitter = (jitter: [number, number][], R: Pick<MotionRules, 'jitter_min_s'>): [number, number][] => jitter.filter(([a, b]) => b - a > R.jitter_min_s + 1e-9);

export const MOTION_RULES: MotionRules = { jump_deg: 5, jump_move: 0.06, jump_fov: 0.04, word_tol: 0.15, jitter_flips: 3, jitter_window: 0.5, jitter_min_s: 0.2, shake_len: 0.35, freeze_max_s: 0.5, teleport: 0.6, pop_ratio: 3 };

export interface MotionStats {
  frames: number; seconds: number;
  jumps: { t: number; shot: number; kind: 'cut' | 'jump'; word: string | null; dt: number }[]; // dt: seconds to the nearest word start
  jumpsPerMin: number; frozenShare: number;
  frozen: [number, number][]; jitter: [number, number][];
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const lookOf = (s: SceneState): Vec3 => [-s.camera.cf[5], -s.camera.cf[8], -s.camera.cf[11]];
const eyeOf = (s: SceneState): Vec3 => [s.camera.cf[0], s.camera.cf[1], s.camera.cf[2]];
const deg = (a: Vec3, b: Vec3) => (Math.acos(Math.max(-1, Math.min(1, dot(a, b) / (len(a) * len(b) || 1)))) * 180) / Math.PI;
const r2 = (x: number) => Math.round(x * 100) / 100;
const comma = (x: number) => String(r2(x)).replace('.', ',');

export function motionGates(ctx: EvalContext, R: MotionRules = MOTION_RULES): { findings: GateFinding[]; stats: MotionStats } {
  const ep = ctx.episode, shots = ctx.resolved.shots;
  const fps = ep.fps;
  const t0 = shots[0].t0, t1 = shots[shots.length - 1].t1;
  const starts = ep.words.map((w) => ({ t: w.start - ep.start, word: w.word })).filter((w) => w.t > t0 - 1 && w.t < t1 + 1);
  const nearest = (t: number) => starts.reduce<{ t: number; word: string } | null>((b, w) => (!b || Math.abs(w.t - t) < Math.abs(b.t - t) ? w : b), null);
  // half the torso at the size the actor has in the frame (it can grow inside a shot, ADR 0008)
  const k = (id: string, size?: number) => {
    const c = ep.cast[id];
    return (rigMetricsOf(ctx.rigs, ep.cast, id).torso_size[1] / 2) * (size ?? c.scale ?? 1);
  };
  // windows inside a shot where big camera motion is asked for: the whip after the cut and the shake on a key word
  const asked = (si: number, t: number) => {
    const s = shots[si], c = s.cam, u = t - s.t0;
    if (c.whip_dur && u < (c.whip_dur as number) + 1 / fps) return true;
    if (c.shake && c.shake_t !== undefined && u >= (c.shake_t as number) && u < (c.shake_t as number) + R.shake_len) return true;
    return false;
  };

  const findings: GateFinding[] = [];
  const add = (requirement: string, shot: number, t: number, text: string, severity: GateFinding['severity'] = 'error') => findings.push({ gate: 'motion', requirement, severity, shot, t: r2(t), text });
  const jumps: MotionStats['jumps'] = [];
  const frozen: [number, number][] = [], jitter: [number, number][] = [];
  let prev: SceneState | null = null, prevV: Vec3 | null = null, prevL: Vec3 | null = null;
  let inJump = false, frozenFrom = -1, frozenCount = 0;
  const flips: number[] = [];
  const n0 = Math.ceil(t0 * fps - 1e-6), n1 = Math.floor(t1 * fps - 1e-6);
  const shotNo = (s: SceneState) => Number(s.shot);
  const popped = new Set<string>();
  const moves = new Map<string, { si: number; d0: number; d1: number; t1: number }>();
  for (let n = n0; n <= n1; n++) {
    const t = n / fps;
    const s = evaluate(ctx, t);
    const si = shotNo(s) - 1;
    if (prev) {
      const cut = prev.shot !== s.shot;
      const eye = eyeOf(s), look = lookOf(s);
      const dist = Math.max(1, len(sub(s.camera.target ?? eye, eye)));
      const v = sub(eye, eyeOf(prev)), dl = sub(look, lookOf(prev));
      const da = deg(look, lookOf(prev)), dm = len(v) / dist, df = Math.abs(s.camera.fovY / prev.camera.fovY - 1);
      const jump = !cut && !asked(si, t) && (da > R.jump_deg || dm > R.jump_move || df > R.jump_fov);
      // 6.2 a cut or a jump: on a word
      if (cut || (jump && !inJump)) {
        const w = nearest(t);
        const dt = w ? Math.abs(w.t - t) : Infinity;
        jumps.push({ t: r2(t), shot: si + 1, kind: cut ? 'cut' : 'jump', word: w?.word ?? null, dt: r2(dt) });
        if (dt > R.word_tol) add('6.2', si + 1, t, `${cut ? 'склейка' : 'рывок камеры'} не на слове: ближайшее «${w?.word ?? ''}» в ${comma(w?.t ?? 0)} с`);
      }
      inJump = jump;
      // 6.2 jitter: the camera's motion reverses again and again (outside the shakes the plan asks for)
      if (!cut && !jump && !asked(si, t) && prevV && prevL) {
        const moving = (a: Vec3, eps: number) => len(a) > eps;
        const flipP = moving(v, 0.002 * dist) && moving(prevV, 0.002 * dist) && dot(v, prevV) < 0;
        const flipL = moving(dl, 0.0005) && moving(prevL, 0.0005) && dot(dl, prevL) < 0;
        if (flipP || flipL) {
          flips.push(t);
          while (flips.length && flips[0] < t - R.jitter_window) flips.shift();
          if (flips.length >= R.jitter_flips) {
            const last = jitter[jitter.length - 1];
            if (last && last[1] >= t - R.jitter_window) last[1] = r2(t);
            else jitter.push([r2(flips[0]), r2(t)]);
          }
        }
      }
      if (cut) { flips.length = 0; moves.clear(); }
      prevV = cut ? null : v; prevL = cut ? null : dl;
      // 6.2 frozen: the camera and every actor stand still and no effect plays
      let still = !cut && da < 0.02 && len(v) < 0.001 * dist && df < 1e-4 && s.fx.length === 0;
      for (const a of s.actors) {
        const b = prev.actors.find((x) => x.id === a.id);
        // 4.6 nobody pops in or out, or jumps across the floor, in the middle of a shot
        if (!cut && b && a.visible !== b.visible && !popped.has(`${si}:${a.id}`)) {
          popped.add(`${si}:${a.id}`);
          add('4.6', si + 1, t, `${a.id} ${a.visible ? 'появляется' : 'исчезает'} посреди плана`);
        }
        if (!a.visible || !b?.visible || !a.parts || !b.parts) continue;
        const kk = k(a.id, a.scale);
        // the pelvis (the tops of both legs) is where the body is: a bend of the torso on a snap is a gesture, not a jump
        const pelvis = (x: typeof a): Vec3 => {
          const l = [x.parts!['Right Leg'], x.parts!['Left Leg']].filter((c): c is NonNullable<typeof c> => !!c);
          if (!l.length) return [x.root[0], x.root[1], x.root[2]];
          const kk = k(x.id, x.scale);
          return [l.reduce((m, c) => m + c[0] + c[4] * kk, 0) / l.length, l.reduce((m, c) => m + c[1] + c[7] * kk, 0) / l.length, l.reduce((m, c) => m + c[2] + c[10] * kk, 0) / l.length];
        };
        const d = cut ? 0 : len(sub(pelvis(a), pelvis(b)));
        // the frame before this one: a pop when it moved far and many times more than the frames on both sides
        const h = moves.get(a.id);
        if (h && h.si === si && h.d1 > R.teleport * kk && h.d1 > R.pop_ratio * Math.max(h.d0, d, 1e-3) && !popped.has(`${si}:${a.id}:jump`)) {
          popped.add(`${si}:${a.id}:jump`);
          add('4.6', si + 1, h.t1, `${a.id} перескакивает на ${comma(h.d1)} ст. за кадр посреди плана`);
        }
        moves.set(a.id, { si, d0: h && h.si === si ? h.d1 : 0, d1: d, t1: t });
        if (still) for (const p of ['Head', 'Torso', 'Right Arm', 'Left Arm'] as const) {
          const x = a.parts[p], y = b.parts[p];
          if (x && y && len(sub([x[0], x[1], x[2]], [y[0], y[1], y[2]])) > 0.004 * kk) { still = false; break; }
        }
      }
      if (still) { if (frozenFrom < 0) frozenFrom = t - 1 / fps; frozenCount++; }
      if ((!still || n === n1) && frozenFrom >= 0) {
        const end = still ? t : t - 1 / fps;
        if (end - frozenFrom > R.freeze_max_s) {
          frozen.push([r2(frozenFrom), r2(end)]);
          add('6.2', si + 1, frozenFrom, `замерло ${comma(end - frozenFrom)} с (от ${comma(frozenFrom)} до ${comma(end)} с): ни камера, ни герои не двигаются`);
        }
        frozenFrom = -1;
      }
    }
    prev = s;
  }
  for (const [a, b] of longJitter(jitter, R)) add('6.2', shotNo(evaluate(ctx, a)), a, `дрожание камеры от ${comma(a)} до ${comma(b)} с`);
  const frames = n1 - n0 + 1, seconds = r2((n1 - n0) / fps);
  return { findings, stats: { frames, seconds, jumps, jumpsPerMin: r2((jumps.length / Math.max(seconds, 1e-6)) * 60), frozenShare: r2(frozenCount / Math.max(frames - 1, 1)), frozen, jitter } };
}
