import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { headBoxes } from '../src/accessory-boxes.ts';

test('head boxes: the classic head at its Scale, a hat mesh with Scale and Offset placed by its offset', () => {
  const lib = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-heads-'));
  try {
    fs.mkdirSync(path.join(lib, 'meshes'));
    // head mesh 1.2 tall, 1 wide; a hat mesh 1 x 0.5 x 1
    fs.writeFileSync(path.join(lib, 'meshes', 'avatar_heads_head.mesh.json'), JSON.stringify({ min: [-0.5, -0.6, -0.5], max: [0.5, 0.6, 0.5], positions: [] }));
    fs.writeFileSync(path.join(lib, 'meshes', '7.json'), JSON.stringify({ min: [-0.5, -0.25, -0.5], max: [0.5, 0.25, 0.5], positions: [] }));
    const c = {
      id: 'baker', head: { kind: 'classic' as const, scale: [1.25, 1.25, 1.25] },
      outfits: { '1': { accessories: [{ name: 'Hat', attach: 'Head', offset: [0, 1, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], mesh: { id: 'rbxassetid://7', scale: [2, 2, 2], offset: [0, 0.1, 0] } }] } },
    };
    const h = headBoxes(lib, c, '1')!;
    assert.deepEqual(h.head, { center: [0, 0, 0], size: [1.0417, 1.25, 1.0417] });
    assert.deepEqual(h.accessories[0].center, [0, 1.1, 0]);
    assert.deepEqual(h.accessories[0].size, [2, 1, 2]);
    assert.deepEqual(h.withAccessories, { center: [0, 0.4875, 0], size: [2, 2.225, 2] });
    // a kid's Head part (0.68 of 2 x 1 x 1) scales the head
    assert.deepEqual(headBoxes(lib, { ...c, bodySizes: { Head: [1.36, 0.68, 0.68] } }, '1')!.head.size, [0.7083, 0.85, 0.7083]);
  } finally { fs.rmSync(lib, { recursive: true, force: true }); }
});
