// The blocks of the first video's village (ADR 0012, decision 58): cherry and birch wood with their stairs, slabs, doors,
// logs and trapdoors, white stones (calcite, diorite, quartz), pink cherry leaves in their own colour, a plant in a flower
// pot, a bed made of blocks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BlockGrid, blockModel, gridTiles, parseBlock } from '../src/blocky-mesh.ts';
import { buildScene } from '../src/blocky-scene.ts';

test('the village blocks have models: woods, stones, stairs and slabs of them, a cherry door', () => {
  for (const b of ['cherry_planks', 'birch_planks', 'calcite', 'diorite', 'polished_diorite', 'smooth_quartz', 'quartz_block', 'white_terracotta', 'light_gray_concrete', 'light_blue_concrete',
    'cherry_stairs[facing=north]', 'smooth_quartz_stairs[facing=south]', 'cherry_slab', 'smooth_quartz_slab', 'stripped_cherry_log[axis=y]', 'cherry_log[axis=x]', 'cherry_door[half=upper,facing=south]', 'cherry_trapdoor', 'composter']) {
    assert.doesNotThrow(() => blockModel(parseBlock(b)), b);
  }
  assert.equal(blockModel(parseBlock('calcite')).solid, true);
  // cherry leaves keep their own pink: no tint of the plains
  const leaves = blockModel(parseBlock('cherry_leaves')).elements![0].faces.up!;
  assert.equal(leaves.tex, 'cherry_leaves'); assert.equal(leaves.tint, undefined);
  assert.equal(blockModel(parseBlock('oak_leaves')).elements![0].faces.up!.tint, 'foliage');
});

test('a plant in a pot: the pot of the game\'s size, the plant over it smaller; a bed of blocks: a mattress on legs, a pillow at the head', () => {
  const pot = blockModel(parseBlock('potted_pink_tulip'));
  assert.deepEqual([pot.elements![0].from, pot.elements![0].to], [[5, 0, 5], [11, 6, 11]]);
  assert.equal(pot.cross!.tex, 'pink_tulip'); assert.equal(pot.crossLift, 4); assert.equal(pot.crossSize, 0.75);
  assert.throws(() => blockModel(parseBlock('potted_nothing')), /нет модели/);
  const g = new BlockGrid(); g.set(0, 1, 0, 'potted_poppy');
  assert.deepEqual(gridTiles(g).sort(), ['dirt', 'flower_pot', 'poppy'].sort(), 'горшок, земля и цветок');
  const head = blockModel(parseBlock('red_bed[part=head,facing=north]')), foot = blockModel(parseBlock('red_bed[part=foot,facing=north]'));
  assert.equal(head.stand, 9); assert.equal(foot.elements!.length, 5); assert.equal(head.elements!.length, 6, 'подушка у изголовья');
  assert.equal(head.elements![0].faces.up!.tex, 'red_wool');
});

test('trees of four kinds and a forest: on top of the hills, apart from each other, never in an avoided place', () => {
  const count = (g: BlockGrid, name: string) => { let n = 0; for (const [, , , st] of g.entries()) if (st.name === name) n++; return n; };
  for (const [kind, log, leaves] of [['oak', 'oak_log', 'oak_leaves'], ['birch', 'birch_log', 'birch_leaves'], ['spruce', 'spruce_log', 'spruce_leaves'], ['cherry', 'cherry_log', 'cherry_leaves']] as const) {
    const g = buildScene({ id: 't', steps: [{ ground: { area: [-4, -4, 4, 4] } }, { tree: [0, 1, 0], kind, seed: 3 }] });
    assert.ok(count(g, log) >= 4 && count(g, leaves) >= 12, `${kind}: ${count(g, log)} брёвен, ${count(g, leaves)} листьев`);
    assert.equal(count(g, 'oak_log') > 0, kind === 'oak');
  }
  // a spruce is a cone: its widest ring is low, a single leaf on the top
  const sp = buildScene({ id: 't', steps: [{ ground: { area: [-4, -4, 4, 4] } }, { tree: [0, 1, 0], kind: 'spruce', height: 8, seed: 1 }] });
  assert.equal(sp.get(0, 10, 0)?.name, 'spruce_leaves'); assert.equal(sp.get(1, 10, 0), undefined);
  // birch and spruce leaves take the game's own colours, not the plains'
  assert.equal(blockModel(parseBlock('spruce_leaves')).elements![0].faces.up!.tint, 'spruce');
  assert.equal(blockModel(parseBlock('birch_leaves')).elements![0].faces.up!.tint, 'birch');
  // a forest: trees stand on the ground (on hills too), at least `gap` apart, none in the avoided rectangle
  const f = buildScene({ id: 't', steps: [{ ground: { area: [-30, -30, 30, 30], hills: { from: 10, height: 6, seed: 2 } } },
    { forest: { area: [-28, -28, 28, 28], chance: 0.2, seed: 5, kinds: ['oak', 'spruce'], gap: 4, avoid: [[-8, -8, 8, 8]] } }] });
  const trunks: [number, number, number][] = [];
  for (const [x, y, z, st] of f.entries()) if (/_log$/.test(st.name) && !/_log$/.test(f.get(x, y - 1, z)?.name ?? '')) trunks.push([x, y, z]);
  assert.ok(trunks.length > 10, `деревьев ${trunks.length}`);
  for (const [x, y, z] of trunks) {
    assert.equal(f.get(x, y - 1, z)?.name, 'grass_block', `дерево ${x},${z} стоит на траве`);
    assert.ok(!(Math.abs(x) <= 8 && Math.abs(z) <= 8), `дерево в запретном месте ${x},${z}`);
  }
  for (const a of trunks) for (const b of trunks) if (a !== b) assert.ok(Math.abs(a[0] - b[0]) >= 4 || Math.abs(a[2] - b[2]) >= 4, 'деревья не ближе промежутка');
  assert.ok(trunks.some(([, y]) => y > 1), 'есть деревья на холмах');
});

test('the town blocks: walls of stone, pumpkins and melons, brick and stone steps', () => {
  for (const b of ['cobblestone_wall', 'stone_brick_wall', 'pumpkin', 'melon', 'brick_stairs[facing=east]', 'brick_slab', 'stone_stairs', 'green_concrete', 'terracotta', 'moss_block']) assert.doesNotThrow(() => blockModel(parseBlock(b)), b);
  const wall = blockModel(parseBlock('stone_brick_wall'));
  assert.deepEqual([wall.elements![0].from, wall.elements![0].to], [[4, 0, 4], [12, 16, 12]]); assert.equal(wall.elements![0].faces.up!.tex, 'stone_bricks');
});

