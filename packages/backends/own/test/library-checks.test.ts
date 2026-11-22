// What the library of a film is held to (ADR 0012, decision 53): three mouths of a face told apart, mobs of the game.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blank } from '../src/game-text.ts';
import { faceArtIssues, mobIssues, pictureDiff } from '../src/library-checks.ts';

test('the mouths of a face: a mouth of speech drawn as the shut one is a miss', () => {
  const face = (dots: number) => { const img = blank(32, 32); for (let i = 0; i < dots; i++) img.data.set([200, 40, 40, 255], (24 * 32 + 8 + i) * 4); return img; };
  assert.equal(pictureDiff(face(0), face(10)), 10);
  // joy: its open mouth is its shut one (the library of the second film); calm: three mouths of their own
  const faces: Record<string, ReturnType<typeof blank>> = { joy: face(4), 'joy.m1': face(12), 'joy.m2': face(4), calm: face(2), 'calm.m1': face(10), 'calm.m2': face(18) };
  assert.deepEqual(faceArtIssues(['joy', 'calm'], (n) => faces[n] ?? null, 6).map((x) => [x.pair, x.points]), [['joy/joy.m2', 0]]);
});

test('a mob of the game is its model and texture, not blocks', () => {
  const tex: Record<string, string> = { bat: 'blocky/atlas', bat_up: 'blocky/atlas', zombie: 'game/entity/zombie', umbrella: 'blocky/atlas' };
  assert.deepEqual(mobIssues(Object.keys(tex), (k) => tex[k] ?? null).map((x) => x.kind), ['bat', 'bat_up']);
});
