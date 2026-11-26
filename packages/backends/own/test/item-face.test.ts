// A flat item of the game in a hand turns its face to the lens about its own upright (item-face.ts; the sheets of the
// draft of episode 1, 26 Nov 2026: a book, a potion, an ingot seen by their edge in about forty shots).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CFrame, SceneState } from '@sancho/schema';
import { itemsToLens } from '../src/item-face.ts';

const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
/** a state with the lens at `eye` and one prop: its face (local z) along the world's x, its upright the world's y */
const stateOf = (eye: number[], cf: number[]): SceneState => ({
  camera: { cf: [...eye, ...I], fovY: 40 },
  props: [{ id: 'JJ1book', asset: 'wh:book', cf: cf as unknown as CFrame, scale: 1, visible: true }, { id: 'set1chair', asset: 'wh:chair', cf: cf as unknown as CFrame, scale: 1, visible: true }],
} as unknown as SceneState);
// (columns: right, up, face; here right = -z, up = y, face = x)
const EDGE_ON = [2, 5, 0, 0, 0, 1, 0, 1, 0, -1, 0, 0];
const face = (c: CFrame) => [c[5], c[8], c[11]], up = (c: CFrame) => [c[4], c[7], c[10]];
const near = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]) < 1e-9);

test('a flat item seen by its edge turns its face to the lens, on its place, about its own upright', () => {
  const out = itemsToLens(stateOf([2, 5, 10], EDGE_ON), (id) => id === 'JJ1book');
  const book = out.props[0].cf, chair = out.props[1].cf;
  assert.ok(near(face(book), [0, 0, 1]), `лицом к объективу: ${face(book)}`);
  assert.ok(near(up(book), [0, 1, 0]), 'стоит так же');
  assert.deepEqual([book[0], book[1], book[2]], [2, 5, 0], 'на своём месте');
  assert.deepEqual([...chair], EDGE_ON, 'не названный предмет не тронут');
});

test('the lens higher or lower than the item: it turns about its upright only, as far as that goes', () => {
  const book = itemsToLens(stateOf([2, 25, 10], EDGE_ON), () => true).props[0].cf;
  assert.ok(near(face(book), [0, 0, 1]) && near(up(book), [0, 1, 0]));
});

test('an item that faces the lens already, and a lens on the line of its upright, leave the state as it is', () => {
  const facing = stateOf([2, 5, 10], [2, 5, 0, ...I]);
  assert.equal(itemsToLens(facing, () => true), facing);
  const over = stateOf([2, 30, 0], EDGE_ON);
  assert.equal(itemsToLens(over, () => true), over);
});

test('the same face always: a lens that goes round the item never flips it', () => {
  // (the lens a hair to one side of the back of the item, then a hair to the other: the face follows it, half a turn)
  for (const z of [0.01, -0.01]) {
    const book = itemsToLens(stateOf([-8, 5, z], EDGE_ON), () => true).props[0].cf;
    assert.ok(face(book)[0] < -0.99, `лицо к объективу за спиной предмета: ${face(book)}`);
  }
});
