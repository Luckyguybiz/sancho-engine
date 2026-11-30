// Planted steps (ADR 0012, decision 27): a walk whose feet stand where they stepped. The way is rounded at its
// corners; a foot that stands does not move; the body arrives when the plan says; a run has a flight; a leg reaches its
// foot with a knee; the engine gives the knees to the renderer beside the schema's fields; a plan that does not ask
// for the steps gets the frame it got.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CFrame, Episode, Vec3 } from '@sancho/schema';
import { REFERENCE_STEP_LOOK } from '../src/steps.ts';
import { angles, evaluate, legTo, mul, point, rad, resolveEpisode, roundRoute, routeAt, stepsAt, type EvalContext, type Legs, type PoseLibrary, type RigMetrics, type Rules, type WalkKey } from '../src/index.ts';

const LEGS: Legs = { len: 2, hip: 0.5, halfX: 0.5, halfZ: 0.5 };
const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) < eps;
const key = (path: [number, number][], o: Partial<WalkKey> = {}): WalkKey => ({ t: 0, path, gait: 'walk', ...o });

test('the way: a corner becomes an arc, shorter than the corner, with no jump of place or of direction', () => {
  const r = roundRoute([[0, 0], [10, 0], [10, 10]], 2);
  assert.ok(r.len < 20 && r.len > 18, `длина ${r.len}`);
  let prev = routeAt(r, 0);
  for (let d = 0.05; d <= r.len; d += 0.05) {
    const q = routeAt(r, d);
    assert.ok(Math.hypot(q.x - prev.x, q.z - prev.z) < 0.051, `скачок места на ${d}`);
    assert.ok(q.dir[0] * prev.dir[0] + q.dir[1] * prev.dir[1] > Math.cos(rad(3)), `скачок направления на ${d}`);
    prev = q;
  }
  const end = routeAt(r, r.len);
  assert.ok(near(end.x, 10) && near(end.z, 10) && near(end.dir[0], 0) && near(end.dir[1], 1));
  // the arc stays inside the corner, never farther from it than its radius
  assert.ok(Math.hypot(routeAt(r, r.len / 2).x - 10, routeAt(r, r.len / 2).z) < 2);
});

test('a walk: the body arrives at the plan\'s moment, the feet end side by side under the hips', () => {
  const k = key([[0, -12]], { dur: 2 });
  const from: [number, number, number] = [0, 0, 0];
  assert.deepEqual([stepsAt(-0.1, from, k, 1, LEGS)!.x, stepsAt(-0.1, from, k, 1, LEGS)!.active], [0, false], 'до слова стоит');
  const end = stepsAt(2, from, k, 1, LEGS)!;
  assert.ok(near(end.x, 0) && near(end.z, -12) && !end.active);
  assert.ok(near(end.feet.Right.x, 0.5) && near(end.feet.Left.x, -0.5) && near(end.feet.Right.z, -12) && end.feet.Right.planted && end.feet.Left.planted);
  // without a length of its own the walk takes the way over the gait's speed (8 studs a second)
  assert.ok(!stepsAt(1.49, from, key([[0, -12]]), 1, LEGS)!.active === false && !stepsAt(1.51, from, key([[0, -12]]), 1, LEGS)!.active);
});

test('a foot that stands does not move: between two frames a planted foot is where it was, or it has made a step', () => {
  for (const k of [key([[0, -12]], { dur: 2 }), key([[9, -3], [9, -14]], { gait: 'run' }), key([[6, 0]], { dur: 1.4 })]) {
    const from: [number, number, number] = [0, 0, 0];
    let prev = stepsAt(0, from, k, 1, LEGS)!, steps = 0;
    const air = { Right: true, Left: true };
    for (let x = 1 / 480; x < 3; x += 1 / 480) {
      const s = stepsAt(x, from, k, 1, LEGS)!;
      for (const side of ['Right', 'Left'] as const) {
        const a = prev.feet[side], b = s.feet[side];
        if (a.planted && b.planted && !air[side]) assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < 1e-9, `${side} проехала на ${x.toFixed(3)} с: ${Math.hypot(a.x - b.x, a.z - b.z)}`);
        if (!b.planted) { if (!air[side]) steps++; air[side] = true; } else if (a.planted) air[side] = false;
        assert.ok(b.up >= 0);
      }
      prev = s;
    }
    assert.ok(steps >= 2, `шагов ${steps}`);
  }
});

test('a run is not a fast walk: it flies between its steps, leans and bends its elbows; a walk keeps a foot on the ground', () => {
  const from: [number, number, number] = [0, 0, 0];
  let flight = 0, lean = 0, elbow = 0, grounded = 0, n = 0;
  for (let x = 0.3; x < 1.2; x += 1 / 240) {
    const r = stepsAt(x, from, key([[0, -30]], { gait: 'run' }), 1, LEGS)!, w = stepsAt(x, from, key([[0, -30]]), 1, LEGS)!;
    if (!r.feet.Right.planted && !r.feet.Left.planted) flight++;
    if (w.feet.Right.planted || w.feet.Left.planted) grounded++;
    lean = Math.max(lean, r.lean - w.lean); elbow = Math.max(elbow, r.elbow - w.elbow); n++;
  }
  assert.ok(flight > n * 0.2, `в воздухе ${flight} из ${n}`);
  assert.equal(grounded, n, 'шагом хотя бы одна ступня всегда на земле');
  assert.ok(lean > 8 && elbow > 40, `наклон ${lean}, локоть ${elbow}`);
});

test('a turn before the way: who faces away turns on the spot with two steps, then goes', () => {
  // faces -Z, the way goes to +X: a quarter turn to the right
  const k = key([[10, 0]], { dur: 2 }), from: [number, number, number] = [0, 0, 0];
  const early = stepsAt(0.08, from, k, 1, LEGS)!;
  assert.ok(near(early.x, 0) && near(early.z, 0) && early.yaw < -5 && early.yaw > -85, `на месте, поворот ${early.yaw}`);
  assert.ok(!early.feet.Right.planted && early.feet.Left.planted, 'первой шагает нога стороны поворота');
  const later = stepsAt(0.5, from, k, 1, LEGS)!;
  assert.ok(near(later.yaw, -90) && later.x > 0.3);
  // a way straight ahead starts at once
  assert.ok(stepsAt(0.08, from, key([[0, -10]], { dur: 2 }), 1, LEGS)!.dist > 0);
});

test('a leg to its foot: the sole is where it was asked, the knee bends forward; too far is as far as the leg goes', () => {
  const sole = (leg: { cf: CFrame; bend: number }) => point(mul(leg.cf, angles(-rad(leg.bend), 0, 0)), [0, -1, 0]);
  const hip: Vec3 = [1, 2, 3], fwd: Vec3 = [0, 0, -1];
  for (const target of [[1, 0.3, 2.4], [1.2, 0.1, 3.5], [1, 0.02, 3]] as Vec3[]) {
    const leg = legTo(hip, target, fwd, 2), s = sole(leg);
    assert.ok(Math.hypot(s[0] - target[0], s[1] - target[1], s[2] - target[2]) < 1e-6, `ступня ${s} вместо ${target}`);
    assert.ok(leg.bend > 0 && leg.bend < 180);
    // the knee (the leg's origin) is in front of the line from the hip to the sole
    assert.ok(leg.cf[2] < (hip[2] + target[2]) / 2 + 1e-9, 'колено вперёд');
  }
  const far = legTo(hip, [1, 0, -2], fwd, 2), s = sole(far);
  assert.ok(near(Math.hypot(s[0] - hip[0], s[1] - hip[1], s[2] - hip[2]), 2, 1e-6) && far.bend < 0.01);
});

// ---------------------------------------------------------------- through the engine
const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const at = (v: Vec3): CFrame => [v[0], v[1], v[2], ...I] as unknown as CFrame;
const r6: RigMetrics = {
  torso_size: [2, 2, 1], head_size: [2, 1.2, 1], arm_size: [1, 2, 1], torso_rel: at([0, 3, 0]),
  rest: { Head: at([0, 1.5, 0]), 'Right Arm': at([1.5, 0, 0]), 'Left Arm': at([-1.5, 0, 0]), 'Right Leg': at([0.5, -2, 0]), 'Left Leg': at([-0.5, -2, 0]) },
};
const RULES = { hook: { seconds: 0, min_orbit: 0, physical_poses: [] }, crowd: { min_actors: 99 } } as unknown as Rules;
const POSES: PoseLibrary = { rest: {}, lean_turn: { torso: [14, 18, 0] }, lean_other: { torso: [6, -22, 4] }, lean_far: { torso: [0, 0, 24] }, run_happy: { rhip: [45, 0, 0], lhip: [-35, 0, 0], rshoulder: [-40, 10, 0], lshoulder: [50, 10, 0], torso: [12, 0, 0] }, chair: { rhip: [90, 0, 0], lhip: [90, 0, 0], rknee: 90, lknee: 80 }, chair_turned: { rhip: [90, 0, 0], lhip: [90, 0, 0], rknee: 90, lknee: 80, torso: [10, 40, 0] } };
/** a leg of the game's proportions (4 by 12 pixels of a torso 12 tall: two thirds of a stud wide, two long); the r6
 *  above has legs a stud wide */
const blocky = { ...r6, half: { 'Right Leg': [1 / 3, 1, 1 / 3], 'Left Leg': [1 / 3, 1, 1 / 3] } } as RigMetrics;
function ctxOf(act: unknown[], steps: boolean, pose?: string, rig: RigMetrics = r6): EvalContext {
  const episode: Episode = {
    schema: 'sancho-episode/1', id: 't/steps', fps: 30, start: 0, end: 4, lead: 0, hide: [], audio: {}, rules: false, hookCheck: false,
    words: [{ i: 0, word: 'go', start: 0, end: 0.2 }], cast: { A: { role: 'a', outfit: 1 }, B: { role: 'a', outfit: 1 } },
    shots: [{ w: 0, at: [0, 0, 0, 0], actors: { A: { place: [0, 0, 0], act, ...(pose ? { pose } : {}) }, B: { place: [20, 0, 0] } }, cam: { on: 'B', eye: [20, 4, 12], look: [20, 3, 0], fov: 40 } }] as Episode['shots'],
  };
  return { episode, resolved: resolveEpisode(episode, RULES), poses: POSES, rigs: { a__1: rig }, frame: { top: 0, head_target: 0.2, hero_target: 0.3 }, ...(steps ? { steps: true } : {}) };
}
type Walker = { parts: Record<string, CFrame>; bend?: Record<string, number> };
const actor = (ctx: EvalContext, t: number) => evaluate(ctx, t).actors.find((a) => a.id === 'A') as unknown as Walker;
/** the middle of the bottom of a leg, and its lowest corner */
const soleOf = (a: Walker, side: string): { at: Vec3; low: number } => {
  const f = mul(a.parts[`${side} Leg`], angles(-rad(a.bend?.[`${side} Leg`] ?? 0), 0, 0)), p = point(f, [0, -1, 0]);
  return { at: p, low: p[1] - Math.abs(f[6]) * 0.5 - Math.abs(f[8]) * 0.5 };
};

test('through the engine: the knees reach the renderer, a sole on the ground stays where it stands, nothing sinks', () => {
  const ctx = ctxOf([{ t: 0.2, walk: [[0, -10], [8, -10]], dur: 2.6 }], true);
  let kneeMax = 0, slid = 0, low = Infinity, prev = actor(ctx, 0);
  for (let f = 1; f <= 100; f++) {
    const a = actor(ctx, f / 30);
    kneeMax = Math.max(kneeMax, a.bend?.['Right Leg'] ?? 0, a.bend?.['Left Leg'] ?? 0);
    for (const side of ['Right', 'Left']) {
      const p = soleOf(prev, side), q = soleOf(a, side);
      low = Math.min(low, q.low);
      if (p.low < 0.03 && q.low < 0.03) slid += Math.hypot(q.at[0] - p.at[0], q.at[2] - p.at[2]);
    }
    prev = a;
  }
  assert.ok(kneeMax > 25, `колено гнётся до ${kneeMax}`);
  assert.ok(slid < 0.25, `ступни проехали ${slid} стада за 18 стадов пути`);
  assert.ok(low > -0.06, `ниже земли на ${-low}`);
  // it stands where the way ends, on straight legs, with no bend left
  const end = actor(ctx, 3.5);
  assert.ok(near(end.parts.Torso[0], 8, 1e-6) && near(end.parts.Torso[2], -10, 1e-6) && near(end.parts.Torso[1], 3, 1e-3));
  assert.ok((end.bend?.['Right Leg'] ?? 0) < 1 && (end.bend?.['Left Leg'] ?? 0) < 1);
});

test('through the engine: a turn on the spot lifts a foot and slides none; without the steps the frame is what it was', () => {
  // (a turn of 0.8 s: a faster one turns on its feet with no steps, see below)
  const ctx = ctxOf([{ t: 0.5, turn: 90, dur: 0.8 }], true);
  let lifted = 0, slid = 0, prev = actor(ctx, 0.4);
  for (let f = 13; f <= 45; f++) {
    const a = actor(ctx, f / 30);
    for (const side of ['Right', 'Left']) {
      const p = soleOf(prev, side), q = soleOf(a, side);
      if (q.low > 0.05) lifted++;
      if (p.low < 0.03 && q.low < 0.03) slid += Math.hypot(q.at[0] - p.at[0], q.at[2] - p.at[2]);
    }
    prev = a;
  }
  assert.ok(lifted > 4 && slid < 0.12, `поднята ${lifted} кадров, проехали ${slid}`);
  // off by default: the walk of ADR 0008, no knees in the state
  const plain = ctxOf([{ t: 0.2, walk: [0, -10], dur: 2 }], false);
  assert.equal(actor(plain, 1).bend, undefined);
  assert.ok(Math.abs(actor(plain, 1).parts.Torso[2]) > 1);
});

test('the knees of a pose reach the renderer; who sits turns its shoulders and its legs stay where they lie', () => {
  const sit = (pose: string, steps: boolean) => actor(ctxOf([], steps, pose), 0.5);
  const straight = sit('chair', true), turned = sit('chair_turned', true), loose = sit('chair_turned', false);
  assert.deepEqual([straight.bend?.['Right Leg'], straight.bend?.['Left Leg']], [90, 80]);
  for (const leg of ['Right Leg', 'Left Leg']) {
    assert.ok(turned.parts[leg].every((v, i) => Math.abs(v - straight.parts[leg][i]) < 1e-9), `${leg} осталась на месте`);
    assert.ok(loose.parts[leg].some((v, i) => Math.abs(v - straight.parts[leg][i]) > 0.05), 'без шагов с опорой ноги идут за корпусом, как раньше');
  }
  // the shoulders did turn
  assert.ok(Math.abs(turned.parts.Torso[3] - straight.parts.Torso[3]) > 0.1);
});

test('a shot from behind on purpose (cam.back): the hero does not turn its head to the lens', () => {
  const make = (back: boolean): EvalContext => {
    const episode: Episode = {
      schema: 'sancho-episode/1', id: 't/back', fps: 30, start: 0, end: 2, lead: 0, hide: [], audio: {}, rules: false, hookCheck: false,
      words: [{ i: 0, word: 'go', start: 0, end: 0.2 }], cast: { A: { role: 'a', outfit: 1 } },
      shots: [{ w: 0, at: [0, 0, 0, 0], actors: { A: { place: [0, 0, 0] } }, cam: { on: 'A', eye: [3, 4, 10], look: [0, 3, 0], fov: 40, ...(back ? { back: true } : {}) } }] as Episode['shots'],
    };
    return { episode, resolved: resolveEpisode(episode, RULES), poses: POSES, rigs: { a__1: r6 }, frame: { top: 0, head_target: 0.2, hero_target: 0.3 } };
  };
  /** degrees between where the head looks and the way to the lens, on the ground plane */
  const away = (ctx: EvalContext): number => {
    const st = evaluate(ctx, 1), h = (st.actors[0] as unknown as Walker).parts.Head;
    const look = [-h[5], -h[11]], to = [st.camera.cf[0] - h[0], st.camera.cf[2] - h[2]];
    return (Math.acos((look[0] * to[0] + look[1] * to[1]) / (Math.hypot(look[0], look[1]) * Math.hypot(to[0], to[1]))) * 180) / Math.PI;
  };
  assert.ok(away(make(false)) < 36, `без пометки герой доворачивается к объективу: ${away(make(false)).toFixed(1)}`);
  assert.ok(away(make(true)) > 150, `с пометкой смотрит, куда смотрел: ${away(make(true)).toFixed(1)}`);
});

test('a pose of a gait stands while the body does not go: before its way and after it the feet are together and the arms hang', () => {
  // (the owner's note #142 of 25 Nov 2026: a hero that had run to its place stood frozen in the pose of a run)
  const ctx = ctxOf([{ t: 0.5, walk: [[0, -8]], dur: 1.5, gait: 'run' }], true, 'run_happy');
  /** how far apart the soles are on the ground, and how far the right arm is from hanging (0: straight down) */
  const stance = (a: Walker) => {
    const r = soleOf(a, 'Right').at, l = soleOf(a, 'Left').at, arm = a.parts['Right Arm'];
    return { feet: Math.hypot(r[0] - l[0], r[2] - l[2]), arm: Math.acos(Math.max(-1, Math.min(1, arm[7]))) * 180 / Math.PI };
  };
  const before = stance(actor(ctx, 0.1)), after = stance(actor(ctx, 3.6));
  assert.ok(before.feet < 1.2 && before.arm < 3, `до пути стоит: ступни ${before.feet.toFixed(2)}, рука ${before.arm.toFixed(0)}`);
  assert.ok(after.feet < 1.2 && after.arm < 3, `после пути стоит: ступни ${after.feet.toFixed(2)}, рука ${after.arm.toFixed(0)}`);
  // on its way the body runs: at some moment the feet are far apart
  let widest = 0;
  for (let f = 18; f <= 60; f++) widest = Math.max(widest, stance(actor(ctx, f / 30)).feet);
  assert.ok(widest > 1.8, `в пути шаг широкий: ${widest.toFixed(2)}`);
  // a body with the pose of a run and no way in its shot is left as the plan has it (the rule midstride tells it)
  const held = stance(actor(ctxOf([], true, 'run_happy'), 1));
  assert.ok(held.feet > 1.8 && held.arm > 20, `без пути поза как в плане: ступни ${held.feet.toFixed(2)}, рука ${held.arm.toFixed(0)}`);
});

test('a hop of a body that stands: the legs go up as they stood, no knee bends for a frame under a torso that leans and turns', () => {
  // (the owner's note #150 «у всех во всём видео дрожат колени», the manager's #174 and #177: the feet of a hop were
  // feet in the air, each held to its height by corrections that did not settle; a knee bent by 4 or 13 degrees for
  // one frame and stood straight in the next)
  const ctx = ctxOf([{ t: 0.2, pose: 'lean_other', dur: 0.42, ease: 'smooth' }, { t: 0.3, lift: 0.2, dur: 0.28, ease: 'linear' }, { t: 0.9, lift: 0.07, dur: 0.3 }], true, 'lean_turn');
  let worst = 0, pop = 0, up = 0, prev = [0, 0], apart = Infinity, wide = 0;
  for (let f = 0; f <= 45; f++) {
    const a = actor(ctx, f / 30), now = [a.bend?.['Right Leg'] ?? 0, a.bend?.['Left Leg'] ?? 0];
    worst = Math.max(worst, ...now);
    pop = Math.max(pop, Math.abs(now[0] - prev[0]), Math.abs(now[1] - prev[1]));
    prev = now;
    up = Math.max(up, a.parts.Torso[1] - 3);
    // the feet stay as far apart as they stood
    const r = soleOf(a, 'Right').at, l = soleOf(a, 'Left').at, d = Math.hypot(r[0] - l[0], r[2] - l[2]);
    apart = Math.min(apart, d); wide = Math.max(wide, d);
  }
  assert.ok(up > 0.15, `тело подпрыгнуло на ${up.toFixed(2)}`);
  assert.ok(worst < 3 && pop < 2, `колено в подскоке: до ${worst.toFixed(1)}°, скачок за кадр до ${pop.toFixed(1)}°`);
  assert.ok(wide - apart < 0.05, `ступни в подскоке разошлись на ${(wide - apart).toFixed(3)}`);
});

test('a torso that leans and turns over feet that stand: the knees stay straight for a small lean and give smoothly for a large one', () => {
  const knees = (ctx: EvalContext) => {
    let worst = 0, pop = 0, prev = [0, 0];
    for (let f = 0; f <= 40; f++) {
      const a = actor(ctx, f / 30), now = [a.bend?.['Right Leg'] ?? 0, a.bend?.['Left Leg'] ?? 0];
      worst = Math.max(worst, ...now); pop = Math.max(pop, Math.abs(now[0] - prev[0]), Math.abs(now[1] - prev[1])); prev = now;
    }
    return { worst, pop };
  };
  // the torso turns through the middle and rolls 4 degrees: nothing bends (a knee used to go to 23 degrees in a frame)
  const small = knees(ctxOf([{ t: 0.2, pose: 'lean_other', dur: 0.42, ease: 'smooth' }], true, 'lean_turn'));
  assert.ok(small.worst < 3 && small.pop < 2, `малый наклон: колено до ${small.worst.toFixed(1)}°, скачок ${small.pop.toFixed(1)}°`);
  // it rolls far to a side: the leg on that side gives at the knee, a little more every frame
  const far = knees(ctxOf([{ t: 0.2, pose: 'lean_far', dur: 0.6, ease: 'smooth' }], true, 'rest'));
  assert.ok(far.worst > 20 && far.pop < 16, `большой наклон: колено до ${far.worst.toFixed(1)}°, скачок ${far.pop.toFixed(1)}°`);
});

test('a turn on the spot bends the knees gently: no jump between two frames, a spin too fast for steps turns on its feet', () => {
  // (the beach, 26 Nov 2026, the owner's #238, #251 «дёргаются коленки везде у всех»: 107 knees went from 0 to 35-87
  // degrees or back in one frame in the film's turns on the spot)
  const jumps = (act: unknown[], t0: number, t1: number) => {
    const ctx = ctxOf(act, true, undefined, blocky);
    let most = 0, bent = 0, prev = actor(ctx, t0);
    for (let f = Math.round(t0 * 30) + 1; f <= Math.round(t1 * 30); f++) {
      const a = actor(ctx, f / 30);
      for (const leg of ['Right Leg', 'Left Leg']) { most = Math.max(most, Math.abs((a.bend?.[leg] ?? 0) - (prev.bend?.[leg] ?? 0))); bent = Math.max(bent, a.bend?.[leg] ?? 0); }
      prev = a;
    }
    return { most, bent };
  };
  const slow = jumps([{ t: 0.1, turn: 40, dur: 1.8 }], 0, 2.2);
  assert.ok(slow.bent > 10 && slow.most < 30, `медленный поворот: колено до ${slow.bent.toFixed(0)}, скачок за кадр ${slow.most.toFixed(1)}`);
  const quick = jumps([{ t: 0.5, turn: 90, dur: 0.8 }], 0.4, 1.5);
  assert.ok(quick.most < 30, `поворот на 90 за 0,8 с: скачок за кадр ${quick.most.toFixed(1)}`);
  // a turn of 90 in half a second is too quick for two steps: on its feet, knees straight
  assert.ok(jumps([{ t: 0.5, turn: 90, dur: 0.5 }], 0.4, 1.3).bent < 1);
  // a spin of 248 degrees in 0.4 s is no steps: the knees stay straight
  const spin = jumps([{ t: 0.1, turn: 248, dur: 0.4 }], 0, 0.8);
  assert.ok(spin.bent < 1, `быстрый разворот без шагов: колено ${spin.bent.toFixed(1)}`);
  // a hop in the middle of a turn: the steps go on in the air, no frame where a foot comes back alone
  const hop = jumps([{ t: 0.1, turn: 60, dur: 1.2 }, { t: 0.5, lift: 0.3, dur: 0.4 }], 0, 1.6);
  assert.ok(hop.most < 30, `подскок в повороте: скачок за кадр ${hop.most.toFixed(1)}`);
});

test('a run whose look has no dip stands on a straight leg: the hips stay at the length of the leg through a stance (the knee thrown for a frame, 26 Nov 2026)', () => {
  const k = key([[0, -30]], { dur: 2, gait: 'run' }), from: [number, number, number] = [0, 0, 0];
  const flat = { walk: REFERENCE_STEP_LOOK.walk, run: { ...REFERENCE_STEP_LOOK.run, dip: 0 } };
  // (the reference look itself has no dip since 30 Nov 2026: the dip of the engine's own run is asked by its number)
  const dipped = { walk: REFERENCE_STEP_LOOK.walk, run: { ...REFERENCE_STEP_LOOK.run, dip: 0.05 } };
  assert.equal(REFERENCE_STEP_LOOK.run.dip, 0);
  let lowDip = Infinity, lowFlat = Infinity;
  for (let i = 0; i <= 60; i++) {
    const a = stepsAt(i / 30, from, k, 1, LEGS, dipped)!, b = stepsAt(i / 30, from, k, 1, LEGS, flat)!;
    if (!a.active) continue;
    lowDip = Math.min(lowDip, a.lift); lowFlat = Math.min(lowFlat, b.lift);
    // the feet, the way and the swing of the arms are the same: only the height of the hips differs
    assert.deepEqual([b.x, b.z, b.yaw, b.feet, b.swing], [a.x, a.z, a.yaw, a.feet, a.swing]);
  }
  assert.ok(lowDip < -0.04 * LEGS.len, `с провалом бёдра ниже длины ноги: ${lowDip}`);
  assert.ok(lowFlat > lowDip + 0.04 * LEGS.len, `без провала выше: ${lowFlat} против ${lowDip}`);
});

test('a hop alone with no length of its own lasts 0.3 s; an act with its length, a turn, a pose or a way keeps its own', async () => {
  const { actDur, HOP_DUR } = await import('../src/reach.ts');
  assert.equal(HOP_DUR, 0.3);
  assert.equal(actDur({ t: 0.5, lift: 0.4 }), 0.3);
  assert.equal(actDur({ t: 0.5, lift: 0.4, dur: 0.18 }), 0.18, 'a length the plan gives is kept');
  assert.equal(actDur({ t: 0.5, turn: 30 }), 0.22);
  assert.equal(actDur({ t: 0.5, lift: 0.4, turn: 30 }), 0.22, 'a hop with a turn in one act is that act');
  assert.equal(actDur({ t: 0.5, pose: 'wave' }), 0.22);
  assert.equal(actDur({ t: 0, lift: 1, move: [2, 0] }), 0.22, 'a jump along a way');
});

test('a fast walk or a run never throws a knee straight and back in its swing (the rule knee: 0, 45, 0, 0, 100)', () => {
  // a knee that goes one way more than 8 degrees and back the next frame, the frames around it quiet
  const throws = (b: number[]) => { let n = 0; for (let k = 2; k + 2 < b.length; k++) { const d0 = b[k] - b[k - 1], d1 = b[k + 1] - b[k], by = Math.min(Math.abs(d0), Math.abs(d1)); if (Math.abs(d0) > 8 && Math.abs(d1) > 8 && d0 * d1 < 0 && Math.abs(b[k - 1] - b[k - 2]) <= by / 3 && Math.abs(b[k + 2] - b[k + 1]) <= by / 3) n++; } return n; };
  for (const act of [{ t: 0.2, walk: [[0, -16]], gait: 'run' }, { t: 0.2, walk: [[0, -16]], dur: 1.2 }, { t: 0.2, walk: [[0, -6]], gait: 'run' }]) {
    const ctx = { ...ctxOf([act], true, undefined, blocky), stepLook: 'reference' as const };
    const R: number[] = [], L: number[] = [];
    for (let f = 0; f <= 90; f++) { const a = actor(ctx, f / 30 + 1e-7); R.push(a.bend?.['Right Leg'] ?? 0); L.push(a.bend?.['Left Leg'] ?? 0); }
    assert.equal(throws(R) + throws(L), 0, `${JSON.stringify(act)}: R ${R.map(Math.round).join(' ')}`);
    // the foot in the air is on a bent leg: a run lifts the heel behind
    assert.ok(Math.max(...R, ...L) > 60);
  }
});
