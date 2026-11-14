// The composition of a shot from its phrase (coordinator, 14 Nov). These failed on the old autoplan, which stood every
// actor on the zone mark the script named (left and right are 18 studs from the centre) and framed one hero alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compose, schemeClass, autoplan, type ComposeActor, type ScriptJson, type ZoneInfo } from '../src/index.ts';
import type { Word } from '@sancho/schema';

const A = (key: string, scale = 1, o: Partial<ComposeActor> = {}): ComposeActor => ({ key, role: key.toLowerCase(), scale, ...o });
const dist = (c: ReturnType<typeof compose>, a: string, b: string) => {
  const p = c.placed.find((x) => x.key === a)!, q = c.placed.find((x) => x.key === b)!;
  return Math.hypot(p.dx - q.dx, p.dz - q.dz);
};
const base = { extras: ['townswoman', 'jogger'], recent: [] as string[], index: 0 };

test('a tiny one stands by the shoe of an ordinary person and the camera is on the tiny one', () => {
  const c = compose([A('Max'), A('GrannyTiny', 0.15)], 'Max', 0, base);
  assert.equal(c.scheme, 'macro_tiny');
  assert.equal(c.cam.on, 'GrannyTiny');
  assert.ok(dist(c, 'Max', 'GrannyTiny') < 2, 'within reach of the shoe');
});

test('a giant has a person of ordinary size at its feet, an extra when the phrase has nobody', () => {
  const c = compose([A('MomGiant', 3)], 'MomGiant', 0, base);
  assert.equal(c.scheme, 'giant_low_up');
  const extra = c.placed.find((p) => p.extra);
  assert.ok(extra, 'an extra of ordinary size stands in');
  assert.equal(extra!.role, 'townswoman');
  assert.ok(dist(c, 'MomGiant', extra!.key) < 4, 'at the giant\'s feet');
  assert.equal(c.cam.rig, 'low', 'the first giant is seen from its feet up');
  // with an ordinary actor in the phrase, that actor is the reference and no extra comes
  const d = compose([A('Lily'), A('MomGiant', 3)], 'Lily', 0, base);
  assert.ok(!d.placed.some((p) => p.extra));
  assert.equal(d.cam.on, 'MomGiant');
});

test('two actors stand together, turned towards each other and the lens, framed as a pair', () => {
  const c = compose([A('Lily'), A('Max')], 'Lily', 0, base);
  assert.equal(c.scheme, 'two_shot');
  assert.ok(dist(c, 'Lily', 'Max') < 3.5, 'a pair, not 18 studs apart');
  assert.equal(c.cam.with, 'Max');
  for (const p of c.placed) assert.ok(Math.abs(p.yaw) <= 35, 'each one within 35 degrees of the lens');
});

test('someone lying is seen from above, three and more make a group shot', () => {
  assert.equal(compose([A('Joe', 1, { act: 'lying_back' })], 'Joe', 0, base).cam.rig, 'high');
  const g = compose([A('A'), A('B'), A('C')], 'A', 0, base);
  assert.equal(g.scheme, 'crowd');
  assert.ok(g.cam.group);
  for (const p of g.placed) assert.ok(Math.hypot(p.dx, p.dz) < 5, 'the group stands close to the hero');
});

test('never three shots of the same class in a row: singles, a run of giants, a run of tiny ones', () => {
  for (const make of [() => [A('Max', 1, { emotion: 'calm' })], () => [A('MomGiant', 3), A('Lily')], () => [A('MomGiant', 3)], () => [A('GrannyTiny', 0.15), A('Max')]]) {
    const recent: string[] = [];
    for (let i = 0; i < 8; i++) recent.push(schemeClass(compose(make(), make()[0].key, 0, { ...base, recent, index: i })));
    for (let i = 2; i < recent.length; i++) assert.ok(!(recent[i] === recent[i - 1] && recent[i] === recent[i - 2]), recent.join(' '));
  }
});

test('the autoplan keeps the phrase cast together and names it for the frame gate', () => {
  const zone: ZoneInfo = { floor: 0, marks: { center: { pos: [0, 0, 0], yaw: 0 }, left: { pos: [0, 0, -18], yaw: 0 }, right: { pos: [0, 0, 18], yaw: 0 } } };
  const script: ScriptJson = { slug: 't', cast: ['max', 'lily', 'townswoman'], phrases: [
    { n: 1, text: 'Lily was holding my hand.', key: 'hand', zone: 'city', actors: [{ role: 'lily', name: 'Lily', mark: 'left' }, { role: 'max', name: 'Max', mark: 'right' }] },
    { n: 2, text: 'Mom grew taller.', key: 'taller', zone: 'city', actors: [{ role: 'mom', name: 'Mom', scale: 3, mark: 'back' }] },
  ] };
  const words: Word[] = 'Lily was holding my hand. Mom grew taller.'.split(' ').map((w, i) => ({ i, word: w, start: i * 0.4, end: i * 0.4 + 0.3 }));
  const plan = autoplan(script, words, { city: zone });
  const [s1, s2] = plan.shots;
  const p = (s: typeof s1, k: string) => s.actors[k].place as number[];
  assert.ok(Math.hypot(p(s1, 'Lily')[0] - p(s1, 'Max')[0], p(s1, 'Lily')[1] - p(s1, 'Max')[1]) < 3.5, 'Lily and Max are a pair, not 36 studs apart');
  assert.deepEqual(s1.in_frame, ['Lily', 'Max']);
  assert.deepEqual(s2.in_frame, ['MomGiant']);
  assert.ok(Object.keys(s2.actors).some((k) => k.endsWith('Extra')), 'the lone giant gets a person of ordinary size');
});
