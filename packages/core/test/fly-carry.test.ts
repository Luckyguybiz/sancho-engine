// Who carries another in flight keeps the arms of its grip (the test minute of 2 Dec 2026: the hover's arms out and the
// dive's arms forward took the hands off the held body, carry gaps of 1.6 to 2 studs in 10 shots of 10).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CFrame, Episode, Vec3 } from '@sancho/schema';
import { evaluate, resolveEpisode, type EvalContext, type PoseLibrary, type RigMetrics, type Rules } from '../src/index.ts';

const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const at = (v: Vec3): CFrame => [v[0], v[1], v[2], ...I] as unknown as CFrame;
const r6: RigMetrics = {
  torso_size: [2, 2, 1], head_size: [2, 1.2, 1], arm_size: [1, 2, 1], torso_rel: at([0, 3, 0]),
  rest: { Head: at([0, 1.5, 0]), 'Right Arm': at([1.5, 0, 0]), 'Left Arm': at([-1.5, 0, 0]), 'Right Leg': at([0.5, -2, 0]), 'Left Leg': at([-0.5, -2, 0]) },
};
const RULES = { hook: { seconds: 0, min_orbit: 0, physical_poses: [] }, crowd: { min_actors: 99 } } as unknown as Rules;
const POSES: PoseLibrary = { rest: {}, grip: { rshoulder: [80, 0, 0], lshoulder: [80, 0, 0] } };

function ctxOf(actors: Record<string, unknown>): EvalContext {
  const episode: Episode = {
    schema: 'sancho-episode/1', id: 't/fly-carry', fps: 30, start: 0, end: 4, lead: 0, hide: [], audio: {}, rules: false, hookCheck: false,
    words: [{ i: 0, word: 'go', start: 0, end: 0.2 }], cast: { A: { role: 'a', outfit: 1 }, B: { role: 'a', outfit: 1 } },
    shots: [{ w: 0, at: [0, 0, 0, 0], actors, cam: { on: 'A', eye: [0, 4, 30], look: [0, 3, 0], fov: 40 } }] as Episode['shots'],
  };
  return { episode, resolved: resolveEpisode(episode, RULES), poses: POSES, rigs: { a__1: r6 }, frame: { top: 0, head_target: 0.2, hero_target: 0.3 } };
}
const fly = { t: 0, fly: [[0, 0, 2], [0, -30, 2]], dur: 2, ease: 'linear' };
const arm = (held: boolean) => {
  const s = evaluate(ctxOf({ A: { place: [0, 0, 0, 2], pose: 'grip', act: [fly] }, B: { place: [0, -2, 0, 2], ...(held ? { held: { by: 'A', grip: 'under_arms' } } : {}) } }), 1);
  return s.actors.find((a) => a.id === 'A')!.joints['Right Shoulder'];
};

test('a flying holder keeps the arms of its grip; one that holds nobody puts them forward along its way', () => {
  const holding = arm(true), free = arm(false);
  assert.ok(holding && free, 'плечо есть');
  assert.notDeepEqual(holding, free, 'руки летящего без ноши другие');
  // the grip's arms with the same pose and no flight
  const still = evaluate(ctxOf({ A: { place: [0, 0, 0, 2], pose: 'grip' }, B: { place: [0, -2, 0, 2], held: { by: 'A', grip: 'under_arms' } } }), 1).actors.find((a) => a.id === 'A')!.joints['Right Shoulder'];
  assert.deepEqual(holding, still, 'руки хвата те же, что без полёта');
});
