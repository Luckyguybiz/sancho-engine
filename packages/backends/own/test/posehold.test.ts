// A pose of an action held on (the coordinator, 4 Dec 2026: video 9 c08 hands up ~10 s, video 6 m11 a trophy 18 s): the
// check finds it in a plan, the stager names it in its notes and with `poseBack` puts the pose back by itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isActionPose, poseHolds } from '../src/posehold.ts';
import { Stage } from '../src/stager.ts';

type Act = { t?: number; pose?: string };
type Plan = { shots: { dur: number; actors: Record<string, { pose?: string; act?: Act[] }> }[]; lines: { t: number; who: string }[]; _notes?: string[] };

test('a pose of an action: the set and the runs a plan holds it', () => {
  assert.ok(isActionPose('scared_hands_up') && isActionPose('hold_up_trophy') && isActionPose('point_forward'));
  assert.ok(!isActionPose('rest') && !isActionPose('hug') && !isActionPose('open_palms_explain') && !isActionPose(undefined));
  const shots = [
    { dur: 2, actors: { A: { act: [{ t: 1, pose: 'hold_up_trophy' }] }, B: {} } },
    { dur: 2, actors: { A: { pose: 'hold_up_trophy' }, B: {} } },
    { dur: 2, actors: { A: { pose: 'hold_up_trophy', act: [{ t: 1.5, pose: 'rest' }] }, B: {} } },
  ];
  assert.deepEqual(poseHolds(shots, [], { seconds: 3 }), [{ who: 'A', pose: 'hold_up_trophy', from: 1, seconds: 4.5, shot: 1, over: [] }]);
  assert.deepEqual(poseHolds(shots, [], { seconds: 5 }), [], 'не дольше нормы');
  assert.equal(poseHolds(shots, [{ t: 2, who: 'B' }, { t: 3, who: 'B' }], { seconds: 5, lines: 2 })[0].over[0], 'B', 'через две чужие реплики');
  // a hero out of a shot ends its run
  assert.deepEqual(poseHolds([shots[0], { dur: 2, actors: { B: {} } }, shots[1]], [], { seconds: 1.5 }).map((h) => h.seconds), [2]);
});

const stage = (o: Record<string, unknown> = {}) => {
  const st = new Stage({
    id: 't', cast: { A: { role: 'a', outfit: 1 }, B: { role: 'b', outfit: 1 } },
    speakers: { A: { color: '#fff', voice: 'va' }, B: { color: '#000', voice: 'vb' } }, voice: { model: 'm' },
    take: () => ({ file: '/t.wav', seconds: 2 }), ...o,
  } as never);
  st.scene([0, 0, 0, 0], { A: { place: [0, 0, 0] }, B: { place: [0, -4, 180] } });
  st.beat({ lens: 'wide', on: 'A', say: { who: 'A', text: 'Look at this!' }, set: { A: { pose: 'hold_up_trophy' } } } as never);
  for (let i = 0; i < 3; i++) st.beat({ lens: 'wide', on: 'B', say: { who: 'B', text: 'Wow, that is great.' } } as never);
  return st.plan() as Plan;
};

test('the stager: a pose set once is named in the notes; with poseBack it goes back to the pose before it', () => {
  const kept = stage();
  assert.ok(kept.shots.every((s) => s.actors.A.pose === 'hold_up_trophy'), 'без poseBack поза как в сценарии');
  assert.ok((kept._notes ?? []).some((n) => /поза hold_up_trophy у A держится/.test(n)), JSON.stringify(kept._notes));
  const back = stage({ poseBack: 2.5 });
  const all = back.shots.flatMap((s, i) => [{ i, pose: s.actors.A.pose }, ...(s.actors.A.act ?? []).filter((x) => x.pose).map((x) => ({ i, pose: x.pose }))]);
  assert.ok(all.some((x) => x.pose === 'rest'), JSON.stringify(all));
  assert.equal(back.shots.at(-1)!.actors.A.pose ?? 'rest', 'rest');
  assert.ok(poseHolds(back.shots, back.lines, { seconds: 3.5 }).length === 0, 'держится не дольше poseBack и шага');
  assert.ok(!(back._notes ?? []).some((n) => /держится/.test(n)));
});
