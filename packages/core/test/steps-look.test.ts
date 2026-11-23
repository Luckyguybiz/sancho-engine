// The look of the planted steps (ADR 0012, decision 55): the cartoons made from skins swing straight arms as wide as the
// legs and keep the body upright; the engine's own gait stays what it was; a plan or a context names the look.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CFrame, Episode, Vec3 } from '@sancho/schema';
import { DEFAULT_STEP_LOOK, REFERENCE_STEP_LOOK, evaluate, resolveEpisode, stepsAt, type EvalContext, type Legs, type PoseLibrary, type RigMetrics, type Rules, type WalkKey } from '../src/index.ts';

const LEGS: Legs = { len: 1.875, hip: 0.3125, halfX: 0.3125, halfZ: 0.3125 };
const key = (o: Partial<WalkKey> = {}): WalkKey => ({ t: 0, path: [[0, -20]], gait: 'walk', dur: 3.4, ...o });
/** the widest swing of the arms, the lean and the elbows over a walk */
function sweep(look?: Parameters<typeof stepsAt>[5], k = key()) {
  let arms = 0, lean = 0, elbow = 0, steps = 0, was = 0;
  for (let x = 0; x < (k.dur ?? 2); x += 1 / 240) {
    const s = stepsAt(x, [0, 0, 0], k, 1, LEGS, look)!;
    arms = Math.max(arms, Math.abs(s.swing.Right), Math.abs(s.swing.Left)); lean = Math.max(lean, s.lean); elbow = Math.max(elbow, s.elbow);
    const sign = Math.sign(s.swing.Right);
    if (sign && sign !== was) { steps++; was = sign; }
  }
  return { arms, lean, elbow, steps };
}

test('the reference look: arms as wide as the legs, straight, the body upright; the engine\'s own look as it was', () => {
  const own = sweep(), plain = sweep(DEFAULT_STEP_LOOK), ref = sweep(REFERENCE_STEP_LOOK);
  assert.deepEqual(own, plain, 'без вида шаг прежний');
  assert.ok(Math.abs(own.arms - 20) < 0.5 && Math.abs(own.lean - 4) < 0.01 && Math.abs(own.elbow - 10) < 0.01, JSON.stringify(own));
  assert.ok(Math.abs(ref.arms - 34) < 0.5, `руки ${ref.arms}`);
  assert.equal(ref.lean, 0); assert.equal(ref.elbow, 0);
  // the legs are the same: the same steps at the same moments
  assert.equal(ref.steps, own.steps);
  for (const x of [0.4, 1.1, 2.3]) assert.deepEqual(stepsAt(x, [0, 0, 0], key(), 1, LEGS, REFERENCE_STEP_LOOK)!.feet, stepsAt(x, [0, 0, 0], key(), 1, LEGS)!.feet);
  // a run: wider still, a little lean, the elbows bent less than the engine's own
  const run = sweep(REFERENCE_STEP_LOOK, key({ gait: 'run', dur: 1.6 })), runOwn = sweep(undefined, key({ gait: 'run', dur: 1.6 }));
  assert.ok(Math.abs(run.arms - 50) < 0.5 && run.lean === 8 && run.elbow === 30, JSON.stringify(run));
  assert.ok(Math.abs(runOwn.arms - 38) < 0.5 && runOwn.elbow === 70);
});

// ---------------------------------------------------------------- through the engine
const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const at = (v: Vec3): CFrame => [v[0], v[1], v[2], ...I] as unknown as CFrame;
const rig: RigMetrics = {
  torso_size: [1.25, 1.875, 0.625], head_size: [1.25, 1.25, 1.25], arm_size: [0.625, 1.875, 0.625], torso_rel: at([0, 2.8125, 0]),
  rest: { Head: at([0, 1.5625, 0]), 'Right Arm': at([0.9375, 0, 0]), 'Left Arm': at([-0.9375, 0, 0]), 'Right Leg': at([0.3125, -1.875, 0]), 'Left Leg': at([-0.3125, -1.875, 0]) },
};
const RULES = { hook: { seconds: 0, min_orbit: 0, physical_poses: [] }, crowd: { min_actors: 99 } } as unknown as Rules;
const POSES: PoseLibrary = { rest: {} };
function ctxOf(stepLook?: EvalContext['stepLook']): EvalContext {
  const episode: Episode = {
    schema: 'sancho-episode/1', id: 't/look', fps: 30, start: 0, end: 4, lead: 0, hide: [], audio: {}, rules: false, hookCheck: false,
    words: [{ i: 0, word: 'go', start: 0, end: 0.2 }], cast: { A: { role: 'a', outfit: 1 } },
    shots: [{ w: 0, at: [0, 0, 0, 0], actors: { A: { place: [0, 0, 0], pose: 'rest', act: [{ t: 0.2, walk: [[0, -20]], dur: 3.4 }] } }, cam: { on: 'A', eye: [8, 4, 0], look: [0, 3, -10], fov: 40, back: true } }] as Episode['shots'],
  };
  return { episode, resolved: resolveEpisode(episode, RULES), poses: POSES, rigs: { a__1: rig }, frame: { top: 0, head_target: 0.2, hero_target: 0.3 }, steps: true, ...(stepLook ? { stepLook } : {}) };
}
/** the angle between the right arm and the torso in degrees, at a moment */
const armAngle = (ctx: EvalContext, t: number) => {
  const a = evaluate(ctx, t).actors.find((x) => x.id === 'A') as unknown as { parts: Record<string, number[]> };
  const up = (cf: number[]) => [cf[4], cf[7], cf[10]];
  const u = up(a.parts['Right Arm']), v = up(a.parts.Torso);
  return (Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2]))) * 180) / Math.PI;
};

test('through the engine: the reference look swings the arms wider on the same steps; the context without it is the engine\'s own', () => {
  let own = 0, ref = 0, named = 0;
  for (let f = 10; f < 100; f++) { own = Math.max(own, armAngle(ctxOf(), f / 30)); ref = Math.max(ref, armAngle(ctxOf('reference'), f / 30)); named = Math.max(named, armAngle(ctxOf(REFERENCE_STEP_LOOK), f / 30)); }
  assert.ok(own > 15 && own < 25, `своя ходьба: рука до ${own}`);
  assert.ok(ref > 30 && ref < 38, `ходьба референса: рука до ${ref}`);
  assert.ok(Math.abs(named - ref) < 1e-9, 'вид по имени и по числам один');
});
