// The manner `purpose`, the stager's default since 3 Dec 2026 (the owner after compare.mp4 of the test minute: «слишком
// много рандомных движений… в рефе всё по существу»): a body moves only by what its beat asks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Stage } from '../src/stager.ts';

type Act = { t?: number; pose?: string; lift?: number; face?: string };
const stage = (o: Record<string, unknown> = {}) => {
  const st = new Stage({
    id: 't', cast: { A: { role: 'a', outfit: 1 }, B: { role: 'b', outfit: 1 } },
    speakers: { A: { color: '#fff', voice: 'va' }, B: { color: '#000', voice: 'vb' } }, voice: { model: 'm' },
    take: () => ({ file: '/t.wav', seconds: 3 }), gestures: { A: 'fidgety', B: 'fidgety' }, ...o,
  } as never);
  st.scene([0, 0, 0, 0], { A: { place: [0, 0, 0] }, B: { place: [0, -4, 180] } });
  return st;
};
const LINE = { who: 'A', text: 'We are going BACK now, all of us together!' };
const poses = (acts: Act[] | undefined) => (acts ?? []).filter((x) => x.pose !== undefined);

test('purpose: a line is said with the mouth alone, the listener stands, a new face starts no jolt, the render adds no life', () => {
  const st = stage();
  st.beat({ lens: 'wide', on: 'A', say: LINE } as never);
  st.beat({ lens: 'wide', on: 'B', say: { who: 'B', text: 'What?!' }, set: { B: { face: 'fear' } } } as never);
  const plan = st.plan() as { life: unknown; shots: { actors: Record<string, { act?: Act[] }> }[] };
  for (const s of plan.shots) for (const [who, a] of Object.entries(s.actors)) {
    assert.equal(poses(a.act).length, 0, `${who}: без жестов сам по себе`);
    assert.ok(!(a.act ?? []).some((x) => typeof x.lift === 'number'), `${who}: без прыжков`);
  }
  assert.deepEqual(plan.life, { breath: 0, sway: 0, look: 0 });
  // the films' stage.mjs say life: true: in purpose it is still the eyes and the mouth; shares given are kept
  const said = stage({ life: true }); said.beat({ lens: 'wide', on: 'A', say: LINE } as never);
  assert.deepEqual((said.plan() as { life: unknown }).life, { breath: 0, sway: 0, look: 0 });
  const own = stage({ life: { breath: 0.5 } }); own.beat({ lens: 'wide', on: 'A', say: LINE } as never);
  assert.deepEqual((own.plan() as { life: unknown }).life, { breath: 0.5 });
  // the manner of before is one word away
  const calm = stage({ manner: 'calm' });
  calm.beat({ lens: 'wide', on: 'A', say: LINE } as never);
  const c = calm.plan() as { life: unknown; shots: { actors: Record<string, { act?: Act[] }> }[] };
  assert.ok(poses(c.shots[0].actors.A.act).length > 0);
  assert.equal(c.life, true);
});

test('purpose: the gesture a beat names comes on the stressed word and the hands go back after the line', () => {
  const st = stage();
  st.beat({ lens: 'wide', on: 'A', say: LINE, gesture: 'point_forward' } as never);
  st.beat({ lens: 'wide', on: 'A', say: { who: 'B', text: 'Fine.' }, gesture: { B: 'shrug' } } as never);
  const plan = st.plan() as { shots: { actors: Record<string, { act?: Act[] }> }[] };
  const a = poses(plan.shots[0].actors.A.act);
  assert.deepEqual(a.map((x) => x.pose), ['point_forward', 'rest']);
  assert.ok(a[0].t! > 0.3, 'на ударном BACK, не на первом слове');
  assert.equal(poses(plan.shots[0].actors.B.act).length, 0, 'слушатель стоит');
  assert.deepEqual(poses(plan.shots[1].actors.B.act).map((x) => x.pose), ['shrug', 'rest']);
});

test('extraMoves: a change of pose, a hop or a turn with no action of the beat is named; one by an action, an effect or a reason is not', async () => {
  const { extraMoves, lifeExtras } = await import('../src/purpose.ts');
  // a listener that shifts its weight and hops: three moves without a purpose
  assert.deepEqual(extraMoves({ pose: 'rest', act: [{ t: 1, pose: 'think' }, { t: 2.2, lift: 0.3 }, { t: 3, turn: 20 }] } as never).map((e) => e.t), [1, 2.2, 3]);
  // a pose at the cut is how it stands; a throw by its effect, and back after it; a gesture the beat named
  assert.equal(extraMoves({ pose: 'rest', act: [{ t: 0, pose: 'arms_crossed' }] } as never).length, 0);
  assert.equal(extraMoves({ pose: 'rest', act: [{ t: 1, pose: 'throw_up_r' }, { t: 2.5, pose: 'rest' }] } as never, [{ t: 1.2 }]).length, 0);
  assert.equal(extraMoves({ pose: 'rest', act: [{ t: 1, pose: 'point_forward', why: 'gesture' }, { t: 2, pose: 'rest', why: 'gesture' }] } as never).length, 0);
  // a walk is an action: the pose with it belongs to it; the crouch before a strong pose of an action goes with it
  assert.equal(extraMoves({ pose: 'rest', act: [{ t: 0.5, walk: [[0, -4]], dur: 1 }, { t: 1.8, pose: 'wave_hi' }] } as never).length, 0);
  assert.equal(extraMoves({ pose: 'rest', act: [{ t: 0.84, lift: 0.12, dur: 0.16 }, { t: 1, pose: 'scared_hands_up', why: 'gesture' }] } as never).length, 0);
  // the render's own life and the runner's look back
  assert.equal(lifeExtras({ life: { breath: 0, sway: 0, look: 0 } }, true).length, 0);
  assert.equal(lifeExtras({ life: true, lines: [{}, {}] }, false).length, 2);
  assert.equal(lifeExtras({ life: { breath: 0, sway: 0, look: 0 }, steps: { look: { run: { lookBack: 70 } } } }, true).length, 1);
});

test('shoulderShot: the partner\'s body at a side with the speaker\'s face open is a shot over the shoulder, not a block', async () => {
  const { shoulderShot } = await import('../src/plan-checks.ts');
  const cf = (x: number, y: number, z: number, back = false) => [x, y, z, back ? -1 : 1, 0, 0, 0, 1, 0, 0, 0, back ? -1 : 1];
  const half = () => ({ Head: [1, 1, 1], Torso: [1, 1, 0.5] }) as never;
  const scene = (facing: boolean, partnerX: number) => ({
    camera: { cf: cf(0, 0, 0), fovY: 50 }, props: [], labels: [], fx: [], light: {},
    actors: [
      { id: 'B', visible: true, scale: 1, root: cf(0, -2, -10, facing), parts: { Head: cf(0, 0, -10, facing), Torso: cf(0, -2, -10, facing) } },
      { id: 'A', visible: true, scale: 1, root: cf(partnerX, -2, -3), parts: { Head: cf(partnerX, 0, -3), Torso: cf(partnerX, -2, -3) } },
    ],
  }) as never;
  const side = { share: 0.4, side: 0.6, body: 0.35 };
  assert.equal(shoulderShot(scene(true, 1.8), 'B', half, 16 / 9, side), true, 'плечо справа, лицо открыто');
  assert.equal(shoulderShot(scene(false, 1.8), 'B', half, 16 / 9, side), false, 'говорящий спиной');
  assert.equal(shoulderShot(scene(true, 0), 'B', half, 16 / 9, side), false, 'чужая голова на лице');
  assert.equal(shoulderShot(scene(true, 1.8), 'B', half, 16 / 9, { ...side, body: 0 }), false, 'блок мира, не тело');
  assert.equal(shoulderShot(scene(true, 1.8), 'B', half, 16 / 9, { ...side, side: 0 }), false, 'посередине');
});
