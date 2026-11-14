import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluateTree, primitive, toMesh, type CsgTree } from '../src/csg.ts';

/** Volume of a closed triangle mesh (divergence theorem). */
function volume(m: { positions: number[]; indices: number[] }): number {
  let v = 0;
  const p = (i: number) => [m.positions[3 * i], m.positions[3 * i + 1], m.positions[3 * i + 2]];
  for (let k = 0; k < m.indices.length; k += 3) {
    const [a, b, c] = [p(m.indices[k]), p(m.indices[k + 1]), p(m.indices[k + 2])];
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return v;
}
const I = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];
const at = (x: number, y: number, z: number) => [x, y, z, ...I.slice(3)];
const part = (shape: string, size: number[], cf = I, color = [200, 100, 50]): CsgTree => ({ kind: 'part', shape, size, cf, color });

test('csg: every primitive is closed with faces pointing out', () => {
  for (const s of ['Block', 'Cylinder', 'Ball', 'WedgePart', 'CornerWedgePart']) {
    const m = toMesh(evaluateTree(part(s, [2, 2, 2])));
    const v = volume(m);
    const want = { Block: 8, Cylinder: Math.PI * 2, Ball: (4 / 3) * Math.PI, WedgePart: 4, CornerWedgePart: 8 / 3 }[s]!;
    // a faceted ball (16 x 8) holds about 94% of the sphere
    assert.ok(v > 0 && Math.abs(v - want) / want < (s === 'Ball' ? 0.08 : 0.03), `${s}: объём ${v.toFixed(3)} вместо ${want.toFixed(3)}`);
  }
  assert.throws(() => primitive('Torus', [1, 1, 1]), /не поддерживается/);
});

test('csg: a union of two blocks, a hole cut by a negated block, an intersection', () => {
  const a = part('Block', [2, 2, 2]), b = part('Block', [2, 2, 2], at(1, 0, 0), [10, 20, 30]);
  assert.ok(Math.abs(volume(toMesh(evaluateTree({ kind: 'union', children: [a, b] }))) - 12) < 1e-6, 'объединение: 8 + 8 - 4');
  const hole = toMesh(evaluateTree({ kind: 'union', children: [part('Block', [4, 4, 4]), { kind: 'negate', children: [part('Block', [2, 2, 8])] }] }));
  assert.ok(Math.abs(volume(hole) - (64 - 16)) < 1e-6, 'вырез сквозь куб');
  assert.ok(Math.abs(volume(toMesh(evaluateTree({ kind: 'intersect', children: [a, b] }))) - 4) < 1e-6, 'пересечение');
  // the faces of the cut keep the colour of the negated part, as Roblox paints the hole
  const cut = toMesh(evaluateTree({ kind: 'union', children: [part('Block', [4, 4, 4], I, [255, 0, 0]), { kind: 'negate', children: [part('Block', [2, 2, 8], I, [0, 0, 255])] }] }));
  const blue = cut.colors.filter((_, i) => i % 3 === 2 && cut.colors[i] === 1).length;
  assert.ok(blue > 0, 'грани выреза цвета вычитаемой детали');
});

test('csg: the same tree gives the same bytes', () => {
  const t: CsgTree = { kind: 'union', children: [part('Cylinder', [3, 1, 1]), { kind: 'negate', children: [part('Ball', [1.2, 1.2, 1.2], at(1, 0, 0))] }] };
  assert.equal(JSON.stringify(toMesh(evaluateTree(t))), JSON.stringify(toMesh(evaluateTree(t))));
});
