// Point 4 of the coordinator (14 Nov): the face and the figure of a key hero do not cross the caption band. In the
// granny-loud probe the caption at 69% of the height lay right on the tiny one at the giant's feet (0-2.5 s), and the
// tiny one is the second hero of the frame (on the key word), not the camera subject the band was checked for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ResolvedShot } from '@sancho/schema';
import { judge, CAPTION_FIGURE, type FrameMeasure, type FrameRules } from '../src/index.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const F = JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures/full-70s-frame-check.json'), 'utf8')).rules.frame as FrameRules;
const shot = { n: 1, t0: 0, t1: 2, actors: { Giant: {}, Tiny: {} }, cam: { on: 'Giant' } } as unknown as ResolvedShot;
type Box = FrameMeasure['head'];
const box = (x0: number, y0: number, x1: number, y1: number): Box => [x0, y0, x1, y1, true] as unknown as Box;
const frame = (tiny: { head: Box; body: Box; key: boolean }): FrameMeasure => ({
  t: 1, shot: 1, who: 'Giant', head: box(0.42, 0.2, 0.58, 0.3), body: box(0.35, 0.2, 0.65, 0.95), tag: null, headH: 0.1, bodyH: 0.75, turn: 0, cover: 0, coverBy: null,
  others: [{ who: 'Tiny', head: tiny.head, tag: null, body: tiny.body, key: tiny.key }], texts: {},
}) as FrameMeasure;
const caption = (fs: ReturnType<typeof judge>) => fs.filter((f) => f.requirement === '5.5').map((f) => f.text);

test('the caption band (63-77% of the height) over the tiny hero on the key word is a finding: face or figure', () => {
  assert.deepEqual(F.caption_band, [0.63, 0.77]);
  // the tiny one stands at 60-80% of the height: its face at 64-67% is under the caption
  assert.deepEqual(caption(judge(frame({ head: box(0.5, 0.64, 0.53, 0.67), body: box(0.49, 0.64, 0.54, 0.8), key: true }), shot, F)), ['лицо Tiny под титром']);
  // its face just above the band, but most of its small figure under it
  const f = caption(judge(frame({ head: box(0.5, 0.58, 0.53, 0.62), body: box(0.49, 0.58, 0.54, 0.76), key: true }), shot, F));
  assert.equal(f.length, 1);
  assert.match(f[0], /фигура Tiny под титром \(\d+%\)/);
});

test('an actor off the key word, a big figure whose face is clear, and a figure above the band are not findings', () => {
  assert.deepEqual(caption(judge(frame({ head: box(0.5, 0.64, 0.53, 0.67), body: box(0.49, 0.64, 0.54, 0.8), key: false }), shot, F)), []);
  // a medium shot of a second hero: face at 30%, the body runs through the band to the bottom (taller than small)
  assert.ok(0.65 > CAPTION_FIGURE.small);
  assert.deepEqual(caption(judge(frame({ head: box(0.6, 0.25, 0.7, 0.35), body: box(0.55, 0.25, 0.75, 0.9), key: true }), shot, F)), []);
  assert.deepEqual(caption(judge(frame({ head: box(0.5, 0.4, 0.53, 0.43), body: box(0.49, 0.4, 0.54, 0.58), key: true }), shot, F)), []);
});
