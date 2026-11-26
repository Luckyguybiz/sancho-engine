// Who sits with his legs out before him has them on the ground (26 Nov 2026: the lines of float «до 0.19 стада над
// блоком» of both films). A pose is hips of 90 degrees and a torso that leans 6: the legs went with the torso, their far
// end under the floor, the body was lifted onto its heels and its seat hung over the ground.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CFrame, Episode, Vec3 } from '@sancho/schema';
import { evaluate, resolveEpisode, type EvalContext, type RigMetrics, type Rules } from '../src/index.ts';

const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const at = (v: Vec3): CFrame => [v[0], v[1], v[2], ...I] as unknown as CFrame;
const r6: RigMetrics = {
  torso_size: [2, 2, 1], head_size: [2, 1.2, 1], arm_size: [1, 2, 1], torso_rel: at([0, 3, 0]),
  rest: { Head: at([0, 1.5, 0]), 'Right Arm': at([1.5, 0, 0]), 'Left Arm': at([-1.5, 0, 0]), 'Right Leg': at([0.5, -2, 0]), 'Left Leg': at([-0.5, -2, 0]) },
};
const RULES = { hook: { seconds: 0, min_orbit: 0, physical_poses: [] }, crowd: { min_actors: 99 } } as unknown as Rules;
const GROUND = 2;

function ctxOf(pose: Record<string, unknown>): EvalContext {
  const episode: Episode = {
    schema: 'sancho-episode/1', id: 't/sit', fps: 30, start: 0, end: 4, lead: 0, hide: [], audio: {}, rules: false, hookCheck: false,
    words: [{ i: 0, word: 'go', start: 0, end: 0.2 }], cast: { A: { role: 'a', outfit: 1 } },
    shots: [{ w: 0, at: [10, GROUND, -5, 0], actors: { A: { place: [0, 0, 0], pose: 'sit' } }, cam: { on: 'A', eye: [0, 4, 12], look: [0, 3, 0], fov: 40 } }],
  } as unknown as Episode;
  return { episode, resolved: resolveEpisode(episode, RULES), poses: { rest: {}, sit: pose } as never, rigs: { a__1: r6 }, frame: { top: 0, head_target: 0.2, hero_target: 0.3 } };
}
/** the lowest of a part of this rig (a torso of 2x2x1, a leg of 1x2x1) */
const low = (c: CFrame, half: Vec3) => c[1] - Math.abs(c[6]) * half[0] - Math.abs(c[7]) * half[1] - Math.abs(c[8]) * half[2];

test('a sitter whose torso leans keeps his legs flat on the ground and his seat on it (#260 and the lines of float of 26 Nov)', () => {
  // (this rig: the hips two studs over the soles, a leg half a stud thick from its middle: a drop of 1.5 sits it down)
  // (a lean the other way lifts the feet off the ground, the seat stays on it: the pose's own picture, left)
  for (const lean of [0, 6, 12]) {
    const a = evaluate(ctxOf({ rhip: [90, 0, 0], lhip: [90, 0, 0], torso: [lean, 0, 0], drop: 1.5 }), 1).actors[0];
    const parts = a.parts as Record<string, CFrame>;
    for (const leg of ['Right Leg', 'Left Leg']) {
      assert.ok(Math.abs(low(parts[leg], [0.5, 1, 0.5]) - GROUND) < 0.03, `наклон ${lean}: ${leg} низом на земле, а не ${(low(parts[leg], [0.5, 1, 0.5]) - GROUND).toFixed(3)}`);
      assert.ok(Math.abs(parts[leg][7]) < 0.03, `наклон ${lean}: ${leg} лежит ровно`);
    }
    // the hips: the bottom of the torso at its middle, half a leg's thickness over the ground
    const hips = parts.Torso[1] - parts.Torso[7] * 1;
    assert.ok(Math.abs(hips - (GROUND + 0.5)) < 0.03, `наклон ${lean}: бёдра на земле, а не на ${(hips - GROUND - 0.5).toFixed(3)} выше`);
  }
});

test('a body that falls or sits down through the floor is still lifted out of it', () => {
  // (legs that stand under a drop of a whole stud: nothing lies, the lift of before)
  const a = evaluate(ctxOf({ drop: 1 }), 1).actors[0], parts = a.parts as Record<string, CFrame>;
  assert.ok(Math.abs(low(parts['Right Leg'], [0.5, 1, 0.5]) - GROUND) < 1e-6);
});
