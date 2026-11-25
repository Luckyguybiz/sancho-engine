// A cut on the grid of frames: the first frame of a shot belongs to that shot, and a body does the same at the same
// frame of its shot wherever the shot stands in the film. (The starts of shots are kept to four places, a frame's time
// is not: 32 frames at 30 a second are 1.0666667 s, kept as 1.0667.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CFrame, Episode, Vec3 } from '@sancho/schema';
import { evaluate, resolveEpisode, shotIndexAt, shotTime, type EvalContext, type RigMetrics, type Rules } from '../src/index.ts';

const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const at = (v: Vec3): CFrame => [v[0], v[1], v[2], ...I] as unknown as CFrame;
const r6: RigMetrics = {
  torso_size: [2, 2, 1], head_size: [2, 1.2, 1], arm_size: [1, 2, 1], torso_rel: at([0, 3, 0]),
  rest: { Head: at([0, 1.5, 0]), 'Right Arm': at([1.5, 0, 0]), 'Left Arm': at([-1.5, 0, 0]), 'Right Leg': at([0.5, -2, 0]), 'Left Leg': at([-0.5, -2, 0]) },
};
const RULES = { hook: { seconds: 0, min_orbit: 0, physical_poses: [] }, crowd: { min_actors: 99 } } as unknown as Rules;
/** two shots: A stands at x = 0, then at x = 10 with a happy face from its first moment; `frames`: the length of the first */
function ctxOf(frames: number, lead = 0): EvalContext {
  const starts = [lead, lead + frames / 30];
  const episode: Episode = {
    schema: 'sancho-episode/1', id: 't/cuts', fps: 30, start: 0, end: starts[1] + 2, lead: 0, hide: [], audio: {}, rules: false, hookCheck: false,
    words: starts.map((s, i) => ({ i, word: `shot${i + 1}`, start: s, end: s + 0.1 })), cast: { A: { role: 'a', outfit: 1 }, B: { role: 'a', outfit: 1 } },
    shots: [
      { w: 0, at: [0, 0, 0, 0], actors: { A: { place: [0, 0, 0], face: 'calm' }, B: { place: [20, 0, 0] } }, cam: { on: 'B', eye: [20, 4, 12], look: [20, 3, 0], fov: 40 } },
      { w: 1, at: [0, 0, 0, 0], actors: { A: { place: [10, 0, 0], face: 'calm', act: [{ t: 0, face: 'happy' }, { t: 0.5, cycle: 'shake', cdur: 0.5 }] }, B: { place: [20, 0, 0] } }, cam: { on: 'B', eye: [20, 4, 12], look: [20, 3, 0], fov: 40 } },
    ] as Episode['shots'],
  };
  return { episode, resolved: resolveEpisode(episode, RULES), poses: { rest: {} }, rigs: { a__1: r6 }, frame: { top: 0, head_target: 0.2, hero_target: 0.3 }, steps: true };
}
type Posed = { face: string; parts: Record<string, CFrame> };
const actor = (ctx: EvalContext, t: number) => evaluate(ctx, t).actors.find((a) => a.id === 'A') as unknown as Posed;

test('the first frame after a cut is the new shot, whichever way its start was rounded', () => {
  // 31 frames: 1.0333333 s is kept as 1.0333 (down); 32 frames: 1.0666667 s as 1.0667 (up, the frame is before it)
  for (const frames of [30, 31, 32]) {
    const ctx = ctxOf(frames), cut = frames / 30;
    assert.equal(shotIndexAt(ctx.resolved.shots, cut), 1, `кадр ${frames} это второй план`);
    assert.equal(shotIndexAt(ctx.resolved.shots, cut - 1 / 30), 0, `кадр ${frames - 1} это первый план`);
    const a = actor(ctx, cut);
    assert.ok(Math.abs(a.parts.Torso[0] - 10) < 1e-6, `после склейки на кадре ${frames} герой на новом месте: x ${a.parts.Torso[0]}`);
    assert.equal(a.face, 'happy', `лицо нового плана с первого кадра (кадр ${frames})`);
    assert.ok(Math.abs(actor(ctx, cut - 1 / 30).parts.Torso[0]) < 1e-6, 'кадр до склейки ещё старый план');
  }
});

test('a body does the same at the same frame of its shot wherever the shot stands in the film', () => {
  assert.equal(shotTime(32 / 30, 1.0667, 30), 0);
  assert.equal(shotTime(47 / 30, 1.0667, 30), 15 / 30);
  assert.equal(shotTime(1.2345, 1.0667, 30), 1.2345 - 1.0667);   // off the grid of frames: the time as it is
  // the same second shot after first shots of 30, 31 and 32 frames, and with the whole film moved by 12 frames: at
  // every frame of the shot the head (it shakes from 0.5 s to 1 s of the shot) stands the same
  const head = (frames: number, lead: number, k: number) => actor(ctxOf(frames, lead), lead + (frames + k) / 30).parts.Head;
  for (const k of [0, 1, 14, 15, 16, 29, 30, 31]) {
    const want = head(30, 0, k);
    for (const [frames, lead] of [[31, 0], [32, 0], [32, 12 / 30], [31, 0.4]] as const) {
      const got = head(frames, lead, k);
      assert.ok(got.every((v, i) => Math.abs(v - (i === 0 ? want[i] : want[i])) < 1e-5), `кадр ${k} плана после ${frames} кадров и сдвига ${lead}: ${got.slice(3, 6)} против ${want.slice(3, 6)}`);
    }
  }
});
