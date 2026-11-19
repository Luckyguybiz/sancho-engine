// What of a block world stops a body and the sight (ADR 0012, decision 26): whole cubes merged into boxes, glass that
// stops a body and not the sight, plants and carpets that stop nothing; how deep a turned box sits in them, where a
// way meets them, what carries a foot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BlockGrid } from '../src/blocky-mesh.ts';
import { STOPS_BODY, STOPS_SIGHT, Solids, solidBoxes } from '../src/blocky-solid.ts';
import type { CFrame } from '../src/contract.ts';

const grid = () => {
  const g = new BlockGrid();
  for (let x = 0; x < 6; x++) for (let z = 0; z < 6; z++) g.set(x, 0, z, 'grass_block');
  for (let x = 1; x < 4; x++) for (let y = 1; y < 3; y++) g.set(x, y, 2, 'oak_planks');
  g.set(4, 1, 2, 'glass'); g.set(0, 1, 0, 'poppy'); g.set(5, 1, 5, 'red_carpet'); g.set(5, 1, 0, 'oak_fence');
  return g;
};
const at = (x: number, y: number, z: number): CFrame => [x, y, z, 1, 0, 0, 0, 1, 0, 0, 0, 1];
// a block is 2 studs here; the top of the ground (block y = 0) is the height 0
const world = () => new Solids([{ block: 2, origin: [0, -2, 0], boxes: solidBoxes(grid()) }]);

test('the boxes of a grid: cubes of a kind grow into one box, glass lets the sight through, a plant and a carpet are nothing', () => {
  const boxes = solidBoxes(grid());
  assert.deepEqual(boxes.find((b) => b[1] === 0), [0, 0, 0, 6, 1, 6, STOPS_BODY | STOPS_SIGHT], 'земля одной коробкой');
  assert.deepEqual(boxes.find((b) => b[0] === 1 && b[1] === 1), [1, 1, 2, 4, 3, 3, STOPS_BODY | STOPS_SIGHT], 'стена одной коробкой');
  assert.deepEqual(boxes.find((b) => b[0] === 4 && b[1] === 1), [4, 1, 2, 5, 2, 3, STOPS_BODY], 'стекло держит тело и пропускает взгляд');
  const fence = boxes.find((b) => b[0] > 5 && b[0] < 6)!;
  assert.ok(fence && fence[6] === STOPS_BODY && fence[3] - fence[0] < 0.5, 'столб забора тонкий и держит тело');
  assert.equal(boxes.length, 4, 'цветок и ковёр не коробки');
});

test('a turned box in the world: on the ground it touches nothing, in a wall it is as deep as its least way out', () => {
  const w = world();
  assert.equal(w.depth({ cf: at(1, 1, 1), half: [0.4, 1, 0.4] }, STOPS_BODY), 0, 'стоит на земле');
  // the wall is x 2..8, y 0..4, z 4..6: a box that reaches 0.3 into its south face
  assert.ok(Math.abs(w.depth({ cf: at(5, 1, 6.5), half: [0.4, 1, 0.8] }, STOPS_BODY) - 0.3) < 1e-9);
  // turned by 45 degrees its corner reaches in
  const c = Math.SQRT1_2;
  const turned = w.depth({ cf: [5, 1, 6.9, c, 0, c, 0, 1, 0, -c, 0, c], half: [0.8, 1, 0.8] }, STOPS_BODY);
  assert.ok(turned > 0.2 && turned < 0.25, `углом на ${turned}`);
  assert.equal(w.depth({ cf: at(5, 1, 7.2), half: [0.4, 1, 0.4] }, STOPS_BODY), 0, 'рядом со стеной');
  assert.ok(w.depth({ cf: at(9, 1, 5), half: [0.4, 0.4, 0.4] }, STOPS_BODY) > 0.3 && w.depth({ cf: at(9, 1, 5), half: [0.4, 0.4, 0.4] }, STOPS_SIGHT) === 0, 'в стекле: тело да, взгляд нет');
});

test('a way through the world: where the wall stands on it, through glass, over the wall; what carries a foot', () => {
  const w = world();
  assert.ok(Math.abs(w.segment([5, 1, 10], [5, 1, 0], STOPS_SIGHT)! - 4) < 1e-9, 'стена в четырёх стадах');
  assert.equal(w.segment([9, 1, 10], [9, 1, 0], STOPS_SIGHT), null, 'сквозь стекло видно');
  assert.ok(w.segment([9, 1, 10], [9, 1, 0], STOPS_BODY) !== null);
  assert.equal(w.segment([5, 5, 10], [5, 5, 0], STOPS_SIGHT), null, 'над стеной');
  assert.equal(w.floor([1, 0.05, 1]), 0);
  assert.equal(w.floor([5, 4.02, 5]), 4, 'на стене');
  assert.equal(w.floor([40, 0, 40]), null, 'за краем мира');
  assert.ok(w.inside([5, 1, 5], STOPS_BODY) && !w.inside([5, 1, 8], STOPS_BODY));
});
