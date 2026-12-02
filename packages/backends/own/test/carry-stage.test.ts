// A carry in a beat (`held`): the held hero and who holds it get no gesture or start by themselves, the arms of the grip
// stay (the test minute of 2 Dec 2026: a gesture on «EAT» and «BACK!» took the hands 0.7 to 1.1 studs off the held body).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Stage } from '../src/stager.ts';

type Actor = { act?: Record<string, unknown>[]; held?: { by: string; grip?: string } };
const shotOf = (held?: Record<string, { by: string; grip?: string }>) => {
  const st = new Stage({
    id: 't', manner: 'calm', cast: { A: { role: 'a', outfit: 1 }, B: { role: 'b', outfit: 1 } },
    speakers: { A: { color: '#fff', voice: 'va' }, B: { color: '#000', voice: 'vb' } }, voice: { model: 'm' },
    take: () => ({ file: '/t.wav', seconds: 3 }), gestures: { A: 'fidgety', B: 'fidgety' },
  } as never);
  st.scene([0, 0, 0, 0], { A: { place: [0, 0, 0], pose: 'lift_carry' }, B: { place: [0, -2, 0], pose: 'hang_arms_up' } });
  st.beat({ lens: 'wide', on: 'A', say: { who: 'A', text: 'We are going BACK now, all of us together!' }, ...(held ? { held } : {}) } as never);
  return (st.plan() as { shots: { actors: Record<string, Actor> }[] }).shots[0].actors;
};

test('who holds and who is held keep the arms of the grip: no gesture by itself; the held one carries the field', () => {
  const free = shotOf(), carried = shotOf({ B: { by: 'A', grip: 'lift' } });
  assert.ok((free.A.act ?? []).some((x) => x.pose !== undefined), 'без ноши говорящий жестикулирует');
  assert.equal((carried.A.act ?? []).filter((x) => x.pose !== undefined).length, 0, 'держащий без жестов');
  assert.equal((carried.B.act ?? []).filter((x) => x.pose !== undefined).length, 0, 'несомый без жестов');
  assert.deepEqual(carried.B.held, { by: 'A', grip: 'lift' });
  assert.equal(carried.A.held, undefined);
});
