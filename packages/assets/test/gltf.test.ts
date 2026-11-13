import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseGlb, writeGlb } from '../src/gltf.ts';

test('GLB round trip: named nodes, world transform applied, indices kept', () => {
  const glb = writeGlb([
    { name: 'SX_1', positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), indices: new Uint32Array([0, 1, 2]) },
    { name: 'SX_2', positions: new Float32Array([0, 0, 0, 0, 0, 1, 1, 0, 0]), indices: new Uint32Array([0, 1, 2]), translation: [10, 0, 0] },
  ]);
  const nodes = parseGlb(glb);
  assert.deepEqual(nodes.map((n) => n.name), ['SX_1', 'SX_2']);
  assert.deepEqual([...nodes[1].primitives[0].positions.slice(0, 3)], [10, 0, 0]);
  assert.deepEqual([...nodes[0].primitives[0].indices], [0, 1, 2]);
});
