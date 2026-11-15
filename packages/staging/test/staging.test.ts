// Staging by recipes (docs/adr/0012): the recipes as data, a recipe on a spot in numbers, the ranking of spots, the spots
// found on a known geometry, the spots file tied to the library, the intent checked, the room on the map.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadWorld } from '@sancho/gates';
import { RECIPES, RECIPE, recipeOrder } from '../src/recipes.ts';
import { stageShot, rankChoices, shortList, keyWord, dirYaw, fwd, rayAt, backgroundScore, type StageInput } from '../src/stage.ts';
import { findSpots, INDOOR } from '../src/spots.ts';
import { loadSpots, SPOT_PLACES } from '../src/spots-data.ts';
import { checkIntent, roomFor } from '../src/build.ts';
import { HERO_UNIT, type Spot } from '../src/types.ts';

const near = (a: number, b: number, eps = 0.02) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);
const openSpot = (over: Partial<Spot> = {}): Spot => ({ id: 'p-g01', kind: 'ground', x: 0, z: 0, dy: 0, ground: 0, free: 50, ceiling: null, heights: [1, 3, 8, 20], rays: [1, 3, 8, 20].map(() => Array(16).fill(null)), refs: [], ...over });

test('the ten recipes are whole: roles, camera in hero heights, neighbours that exist, no long dashes in their words', () => {
  assert.equal(RECIPES.length, 10);
  for (const r of RECIPES) {
    assert.ok(r.camera.dist > 0.3 && r.camera.dist < 4, `${r.id} dist`);
    assert.ok(r.camera.fov >= 40 && r.camera.fov <= 80, `${r.id} fov`);
    assert.ok(Math.abs(r.camera.side) <= 90, `${r.id} side`);
    for (const n of r.neighbours) assert.ok(RECIPE[n], `${r.id}: neighbour ${n}`);
    assert.ok(r.source.length > 10, `${r.id}: where the numbers come from`);
    assert.doesNotMatch(r.title + r.source, /[\u2013\u2014]/);
  }
  assert.deepEqual(recipeOrder('growth').map((r) => r.id), ['growth', 'giant_low', 'establish']);
  assert.throws(() => recipeOrder('nope'), /рецепта «nope» нет/);
});

const base = (over: Partial<StageInput> = {}): StageInput => ({
  phrase: { w: 10, place: 'p', recipe: 'two', roles: { hero: 'A', partner: 'B' }, emotion: 'fear' },
  recipe: RECIPE.two, spot: openSpot(), choice: { recipe: 'two', spot: 'p-g01', side: 1, dir: 4, score: 1 },
  at: [100, 5, 200], sizes: { scale: () => 1 }, key: 11, n: 3, check: 'word', props: new Set(['backpack']), nextW: 14, ...over,
});

test('a recipe on a spot: the lens at its distance and height from the hero, the hero turned by the side, the mirror flips the partner', () => {
  const s = stageShot(base()) as { cam: { eye: number[]; look: number[]; fov: number; with: string }; actors: Record<string, { place: number[]; act: { w: number }[] }>; at: number[]; in_frame: string[] };
  const H = HERO_UNIT, R = RECIPE.two;
  const [cx, cz] = fwd(dirYaw(4));
  near(s.cam.eye[0], cx * R.camera.dist * H); near(s.cam.eye[2], cz * R.camera.dist * H);
  near(s.cam.eye[1], R.camera.height * H);
  assert.equal(s.cam.fov, R.camera.fov);
  near(s.actors.A.place[2], dirYaw(4) + R.camera.side);
  assert.deepEqual(s.at, [100, 5, 200, 0]);
  assert.deepEqual(s.in_frame, ['A', 'B']);
  assert.equal(s.cam.with, 'B');
  // the partner's late key word stays inside the shot
  assert.ok(s.actors.B.act.every((a) => a.w < 14));
  const m = stageShot(base({ choice: { recipe: 'two', spot: 'p-g01', side: -1, dir: 4, score: 1 } })) as typeof s;
  near(m.actors.A.place[2], dirYaw(4) - R.camera.side);
  // the partner on the other side of the hero's line
  const side = (q: typeof s) => { const h = q.actors.A.place, p = q.actors.B.place, r = fwd(h[2] - 90); return (p[0] - h[0]) * r[0] + (p[1] - h[1]) * r[1]; };
  assert.ok(side(s) > 0 && side(m) < 0);
  assert.equal(JSON.stringify(stageShot(base())), JSON.stringify(stageShot(base())));
});

test('a growth starts small and grows on the key word, the camera frames the full size; a tiny partner rides on the shoulder', () => {
  const g = stageShot(base({ recipe: RECIPE.growth, phrase: { w: 10, place: 'p', recipe: 'growth', roles: { hero: 'G', partner: 'B', ref: 'C' }, action: { do: 'grow', from: 0.4 } }, sizes: { scale: (n) => (n === 'G' ? 4 : 1) } })) as { actors: Record<string, { grow?: number; act: { grow?: number; w: number; lift?: number }[] }>; cam: { eye: number[]; scale_ref: string }; scale_shot: boolean; fx: { type: string }[] };
  assert.equal(g.actors.G.grow, 0.4);
  assert.ok(g.actors.G.act.some((a) => a.grow === 1 && a.w === 11));
  assert.ok(g.actors.G.act.some((a) => a.lift === 0.3), 'a shout is a hop');
  assert.ok(Math.hypot(g.cam.eye[0], g.cam.eye[2]) > 30, 'distance by the full size of a scale-4 giant');
  assert.equal(g.cam.scale_ref, 'C');
  assert.equal(g.scale_shot, true);
  assert.equal(g.fx[0].type, 'poof');
  const w = stageShot(base({ recipe: RECIPE.face_close, phrase: { w: 10, place: 'p', recipe: 'face_close', roles: { hero: 'A', partner: 'T', thing: 'backpack' } }, sizes: { scale: (n) => (n === 'T' ? 0.15 : 1), shoulder: () => ({ up: 4, out: 1.5 }) } })) as { actors: Record<string, { place: number[]; props?: { kind: string }[] }>; in_frame: string[] };
  near(w.actors.T.place[3], 4.15);
  assert.ok(w.in_frame.includes('T'));
  assert.equal(w.actors.A.props?.[0].kind, 'backpack');
});

test('the key word: the one asked, else the first accent word, else the longest', () => {
  const words = ['In', 'this', 'world,', 'the', 'louder'].map((word) => ({ word }));
  assert.equal(keyWord(words, 0, 5, new Set(['louder'])), 4);
  assert.equal(keyWord(words, 0, 4, new Set()), 2);
  assert.equal(keyWord(words, 0, 5, new Set(), 1), 1);
  assert.throws(() => keyWord(words, 0, 3, new Set(), 4));
});

test('ranking: a lens behind a wall is refused, a background at some distance wins, a kept spot comes first, the order is stable', () => {
  const rays = [1, 3, 8, 20].map(() => Array(16).fill(30));
  const walled = openSpot({ id: 'p-g02', rays: rays.map((r) => r.map((d, i) => (i === 4 ? 2 : d))) });
  const ranked = rankChoices([walled], RECIPE.two, HERO_UNIT);
  assert.ok(ranked.length > 0 && ranked.every((c) => c.dir !== 4), 'no lens through the wall');
  assert.ok(backgroundScore(15, 5) > backgroundScore(null, 5));
  assert.ok(backgroundScore(15, 5) > backgroundScore(2, 5));
  const two = [openSpot({ id: 'a', rays }), openSpot({ id: 'b', rays })];
  assert.equal(rankChoices(two, RECIPE.two, 5, 'b')[0].spot, 'b');
  assert.deepEqual(rankChoices(two, RECIPE.two, 5), rankChoices(two, RECIPE.two, 5));
  assert.equal(shortList(rankChoices(two, RECIPE.two, 5), 1, 2).length, 2);
  // a giant does not fit a low room, a surface recipe needs a surface
  assert.equal(rankChoices([openSpot({ ceiling: 10 })], RECIPE.giant_low, 20).length, 0);
  assert.equal(rankChoices([openSpot()], RECIPE.tiny_surface, 0.75).length, 0);
  near(rayAt(walled, 4, 2) as number, 2);
});

// a room 20 x 20 with a floor, one wall at z = -8 and a desk at the middle
const room = loadWorld({ place: 't', parts: [
  ['Hub.Zones.t.Set.Floor', [0, -0.5, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], [20, 1, 20], 0, true, 'block'],
  ['Hub.Zones.t.Set.Wall', [0, 5, -8.5, 1, 0, 0, 0, 1, 0, 0, 0, 1], [20, 10, 1], 0, true, 'block'],
  ['Hub.Zones.t.Set.Roof', [0, 12.5, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], [20, 1, 20], 0, true, 'block'],
  ['Hub.Zones.t.Set.Desk', [3, 1.25, 3, 1, 0, 0, 0, 1, 0, 0, 0, 1], [3, 2.5, 2], 0, true, 'block'],
] });

test('spots on a known room: ground under the roof, a desk top as a surface, the wall measured by the rays', () => {
  const p = findSpots(room, 't', [0, 0, 0], 0, { ...INDOOR, reach: 8, refs: {}, hide: [] });
  const g = p.spots.filter((s) => s.kind === 'ground'), d = p.spots.filter((s) => s.kind === 'surface');
  assert.ok(g.length > 3, 'ground spots');
  assert.ok(d.length >= 1, 'the desk');
  near(d[0].dy, 2.5);
  assert.ok(Math.abs(d[0].x - 3) <= 1.5 && Math.abs(d[0].z - 3) <= 1);
  for (const s of g) near(s.ceiling as number, 12, 0.6);
  // yaw 0 looks along -z: the wall is that far
  const s0 = g[0], toWall = s0.rays[0][0] as number;
  near(toWall, s0.z + 8, 0.2);
  assert.deepEqual(findSpots(room, 't', [0, 0, 0], 0, { ...INDOOR, reach: 8, refs: {}, hide: [] }), p);
});

test('the spots file belongs to the library it was found from, every place of the stage has spots', () => {
  const f = loadSpots();
  for (const z of Object.keys(SPOT_PLACES)) assert.ok(f.places[z]?.spots.length >= 10, z);
  assert.ok(f.places.classroom.spots.some((s) => s.kind === 'surface'));
  assert.ok(f.places.city.spots.some((s) => s.refs.some((r) => r.name === 'bus')));
});

test('the intent is checked before anything is staged', () => {
  const words = Array.from({ length: 30 }, (_, i) => ({ word: `w${i}` }));
  const cast = { A: {}, B: {} };
  assert.deepEqual(checkIntent({ episode: 'e', base: 'director', variant: 'recipes', phrases: [{ w: 0, place: 'city', recipe: 'two', roles: { hero: 'A', partner: 'B' } }] }, words, cast, ['city']), []);
  const bad = checkIntent({ episode: 'e', base: 'director', variant: 'recipes', phrases: [
    { w: 5, place: 'moon', recipe: 'two', roles: { hero: 'A' } },
    { w: 3, place: 'city', recipe: 'nope', roles: { hero: 'Z' } },
  ] }, words, cast, ['city']);
  assert.equal(bad.length, 4);
  assert.match(bad.join('\n'), /место|рецепт|каст|расти/);
});

test('room on the map: an actor through the desk and a lens in the wall are refused before the gates', () => {
  const shot = (place: number[], eye: number[]) => ({ at: [0, 0, 0, 0], in_frame: ['A'], actors: { A: { place } }, cam: { on: 'A', eye, look: [place[0], 2.5, place[1]] } });
  const sizes = { scale: () => 1 };
  assert.equal(roomFor(room, shot([-4, 0, 0, 0], [-4, 3, 5]), sizes, []), null);
  assert.match(String(roomFor(room, shot([3, 3, 0, 0], [3, 3, 7]), sizes, [])), /тело/);
  assert.match(String(roomFor(room, shot([-4, -2, 0, 0], [-4, 3, -8.4]), sizes, [])), /объектив/);
});
