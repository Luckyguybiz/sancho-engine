// The mouth of who speaks (ADR 0012, decision 53): chosen by the pictures of the face, not by their names, and held to
// the rule `mouth` (the picture changes at least twice a second of speech while the face is seen).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mouthSteps, mouthWindows, type Mouth } from '../src/mouth.ts';

/** the faces of Lily's joy in the library of the second film: its open mouth (.m2) is the very picture of the shut one */
const lilyJoy = (a: Mouth, b: Mouth) => (a === '.m2' ? '' : a) === (b === '.m2' ? '' : b);
const distinct = (a: Mouth, b: Mouth) => a === b;
/** a take that is loud all along (the line «Just one bite?» at 0:24: every step over the open threshold) */
const loud = Array.from({ length: 24 }, () => 0.7);

test('the mouths by the names (as it was): a loud take on a face whose open mouth is the shut one does not move it, and the rule sees it', () => {
  // the old choice: open on a loud step, by its name
  const old = mouthSteps(loud, () => false).map((m) => (m ? (m === '.m2' ? '' : m) : ''));
  // 30 frames a second, the picture of the face on each frame of 1.2 s of the line
  const pics = Array.from({ length: 36 }, (_, f) => old[Math.min(old.length - 1, Math.floor(f / 3))]);
  const w = mouthWindows(pics, 30, 2);
  assert.equal(w.length, 1);
  assert.equal(w[0].changes, 0, 'рот Lily не меняется');
  assert.ok(w[0].changes < w[0].need, 'это пропуск правила mouth');
});

test('the mouths by the pictures: a voiced step shows a mouth drawn open, a mouth held flaps, a gap shuts it', () => {
  const steps = mouthSteps(loud, lilyJoy);
  assert.ok(steps.every((m, i) => m === '.m1' || (i > 0 && m === '')), `${steps.join(',')}`);
  // never more than three steps of one picture while the voice sounds
  let run = 1;
  for (let i = 1; i < steps.length; i++) { run = lilyJoy(steps[i], steps[i - 1]) ? run + 1 : 1; assert.ok(run <= 3, `шаг ${i}`); }
  const pics = Array.from({ length: 36 }, (_, f) => steps[Math.floor(f / 3)] || 'shut');
  assert.deepEqual(mouthWindows(pics, 30, 2).filter((x) => x.changes < x.need), [], 'правило mouth выполнено');
  // a face with three mouths of its own: a loud step is the open one, a quieter the half open, a gap the shut
  assert.deepEqual(mouthSteps([0.7, 0.7, 0.3, 0.3, 0, 0], distinct), ['.m2', '.m1', '']);
  // nothing to flap with: a face without an open picture keeps its mouth
  assert.deepEqual(mouthSteps([0.7, 0.7], () => true), ['.m2']);
});

test('the windows of a line: a face not seen and a silent take are not counted, the last part from half a second', () => {
  const pics = [...Array.from({ length: 30 }, (_, f) => (f % 5 ? 'a' : 'b')), ...Array.from({ length: 20 }, () => null)];
  const w = mouthWindows(pics, 30, 2);
  assert.deepEqual(w.map((x) => [x.from, x.need]), [[0, 2]], 'вторая секунда без лица в кадре не считается');
  assert.ok(w[0].changes >= 2);
  assert.deepEqual(mouthWindows(Array.from({ length: 30 }, () => 'a'), 30, 2, () => 0.2), [], 'тишина дубля не речь');
  assert.deepEqual(mouthWindows(Array.from({ length: 45 }, () => 'a'), 30, 2).map((x) => [x.len, x.need]), [[1, 2], [0.5, 1]]);
});
