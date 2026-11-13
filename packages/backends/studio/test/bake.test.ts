// The baked rows must have the layout player.luau reads (1-based Lua indices in the comments).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { packFrame } from '../src/bake.ts';
import type { SceneState, CFrame } from '@sancho/schema';

const C = (x: number): CFrame => [x, x + 1, x + 2, 1, 0, 0, 0, 1, 0, 0, 0, 1];
const st: SceneState = {
  version: 1, t: 1, frame: 30, fps: 30, shot: '1', zone: 'z', camera: { cf: C(10), fovY: 46, target: [1, 2, 3] },
  actors: [
    { id: 'A', character: 'dad', outfit: '1', root: C(0), scale: 1, joints: {}, face: 'joy', visible: true,
      parts: { Torso: C(0), Head: C(100), 'Right Arm': C(200), 'Left Arm': C(300), 'Right Leg': C(400), 'Left Leg': C(500) } },
    { id: 'B', character: 'max', outfit: '1', root: C(0), scale: 1, joints: {}, face: 'calm', visible: false },
  ],
  props: [{ id: 'A1bill', asset: 'part', cf: C(7), visible: true, part: { shape: 'box', cf: C(7), size: [0.9, 0.04, 0.45], color: [104, 178, 96], material: 'SmoothPlastic', transparency: 0, reflectance: 0, castShadow: false } }],
  labels: [{ id: 'Tag_A', text: '$5', cf: C(20), size: [1.4, 0.6, 0.08], style: { font: 'GothamBlack', fg: [1, 2, 3], bg: [4, 5, 6], pixelsPerStud: 132, lit: false }, faces: ['Front', 'Back'], visible: true }],
  fx: [], light: { preset: 'x', sunDirection: [0, 1, 0], brightness: 1, ambient: [0, 0, 0], outdoorAmbient: [0, 0, 0], exposure: 0, envDiffuse: 0, envSpecular: 0, shadowSoftness: 0, clockTime: 12, colorCorrection: [] },
};

test('packed frame layout matches player.luau', () => {
  const f = packFrame(st, ['A', 'B']);
  assert.equal(f.c.length, 16);                 // cf 1..12, fovY 13, target 14..16
  assert.equal(f.c[12], 46);
  assert.deepEqual(f.c.slice(13), [1, 2, 3]);
  const a = f.a[0] as (string | number)[];
  assert.equal(a[0], 'joy');                    // face at 1
  assert.equal(a.length, 1 + 6 * 12);           // Torso 2..13, Head 14..25, RA, LA, RL, LL
  assert.equal(a[13], 100);                     // Head x at Lua index 14
  assert.equal(f.a[1], 0);                      // hidden actor
  const l = f.l[0];
  assert.equal(l[0], 'Tag_A'); assert.equal(l[1], '$5');
  assert.equal(l[2], 20);                       // cf 3..14
  assert.deepEqual(l.slice(14, 17), [1.4, 0.6, 0.08]);   // size 15..17
  assert.deepEqual(l.slice(17, 20), [1, 2, 3]);          // fg 18..20
  assert.deepEqual(l.slice(20, 23), [4, 5, 6]);          // bg 21..23
  assert.equal(l[23], 132);                               // ppu 24
  const p = f.p[0];
  assert.equal(p[0], 'prop:A1bill'); assert.equal(p[1], 1); // key 1, shape 2 (Block)
  assert.deepEqual(p.slice(14, 17), [0.9, 0.04, 0.45]);     // size 15..17
  assert.equal(p[20], 'SmoothPlastic'); assert.equal(p[21], 0); // material 21, transparency 22
});

test('a warehouse prop is a row with its model name in the shape slot and the scale in the size slots', () => {
  const f = packFrame({ ...st, props: [{ id: 'A1soda_can', asset: 'wh:soda_can', cf: C(9), scale: 0.5, visible: true }] }, ['A']);
  const p = f.p[0];
  assert.equal(p[0], 'prop:A1soda_can'); assert.equal(p[1], 'wh:soda_can'); // player: type(r[2]) == "string"
  assert.equal(p[2], 9);                                                     // cf 3..14
  assert.deepEqual(p.slice(14, 17), [0.5, 0.5, 0.5]);                       // k at 15
});
