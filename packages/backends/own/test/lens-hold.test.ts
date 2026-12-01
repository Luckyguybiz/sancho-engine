// A standing lens (lens-hold.ts): the owner of 1 Dec 2026 on video 9, «Вот это закрепление камеры мне вообще не
// нравится». The lens stands; a hero who steps about stays in the frame without the lens moving; a hero who walks off
// is followed by a turn, smooth and late; the stager's plans say `lens: 'hold'` and carry no orbit of a recipe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOLD_DEAD, heldLens, holdTrack } from '../src/lens-hold.ts';
import type { Vec3 } from '@sancho/schema';

const walk = (fn: (u: number) => Vec3, dur = 3, step = 1 / 15) => Array.from({ length: Math.round(dur / step) + 1 }, (_, i) => ({ u: i * step, at: fn(i * step) }));

test('a hero who steps about inside the dead zone: the lens does not move at all', () => {
  const track = holdTrack(walk((u) => [Math.sin(u * 6) * 0.8, 0.3 * Math.abs(Math.sin(u * 9)), Math.cos(u * 5) * 0.6]));
  for (let u = 0; u <= 3; u += 0.1) assert.deepEqual(track(u), [0, 0, 0]);
});

test('a hero who walks off: the lens turns after him late and smoothly, and catches up when he stops', () => {
  // walks 8 studs along x in 2 s, then stands
  const track = holdTrack(walk((u) => [Math.min(u, 2) * 4, 0, 0], 4));
  const x = (u: number) => track(u)[0];
  assert.equal(x(0.3), 0, 'в мёртвой зоне ещё стоит');
  assert.ok(x(1) > 0 && x(1) < 4 - HOLD_DEAD, `поворачивается позже героя: ${x(1)}`);
  for (let u = 0.05; u < 4; u += 0.05) assert.ok(x(u) >= x(u - 0.05) - 1e-9, 'только вперёд, без рывков назад');
  // speed has no jump: the second smoothing starts the turn softly
  const v = (u: number) => (x(u + 0.05) - x(u)) / 0.05;
  for (let u = 0.1; u < 3.8; u += 0.05) assert.ok(Math.abs(v(u + 0.05) - v(u)) < 1.2, `ровно: ${u.toFixed(2)}`);
  assert.ok(Math.abs(x(4) - (8 - HOLD_DEAD)) < 0.6, `догнал остановившегося: ${x(4)}`);
  assert.equal(track(1)[1], 0, 'по высоте не качается (прыжки и шаги)');
});

test('the lens: eye stands, a push of the beat comes nearer along the first aim, the aim moves by the track', () => {
  const eye: Vec3 = [0, 5, 10], look: Vec3 = [0, 4, 0];
  assert.deepEqual(heldLens(eye, look, [0, 0, 0]), { eye, look });
  const p = heldLens(eye, look, [2, 0, 0], 0.08, 1);
  assert.ok(Math.abs(p.eye[2] - 9.2) < 1e-9 && p.look[0] === 2);
});

test('the stager: its plans say lens hold and carry no orbit or push of a recipe; a beat that names a push gets a slow one; `alive` keeps the lens of before', async () => {
  const { Stage, HOLD_PUSH } = await import('../src/stager.ts');
  const plan = (o: Record<string, unknown>, beat: Record<string, unknown> = {}) => {
    const st = new Stage({ id: 't', cast: { A: { role: 'a', outfit: 1 }, B: { role: 'b', outfit: 1 } }, swing: 6, ...o } as never);
    st.scene([0, 0, 0, 0], { A: { place: [0, 0, 0] }, B: { place: [4, 0, 180] } });
    for (const lens of ['wide', 'medium', 'close', 'high', 'face']) st.beat({ on: 'A', lens, dur: 1.5, ...beat } as never);
    return st.plan();
  };
  const held = plan({});
  assert.equal(held.lens, 'hold');
  for (const sh of held.shots as { cam: Record<string, unknown> }[]) assert.ok(!sh.cam.orbit && !sh.cam.push, JSON.stringify(sh.cam));
  const pushed = plan({}, { move: 'push', amount: 0.3 });
  for (const sh of pushed.shots as { cam: Record<string, number> }[]) assert.ok(sh.cam.push > 0 && sh.cam.push <= HOLD_PUSH && !sh.cam.orbit);
  const alive = plan({ lens: 'alive' });
  assert.equal(alive.lens, undefined);
  assert.ok((alive.shots as { cam: Record<string, unknown> }[]).some((sh) => sh.cam.orbit));
});
