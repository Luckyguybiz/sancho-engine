// What of a library a shot depends on (library-deps.ts, 26 Nov 2026): a prop added to the library, a tile added to the
// atlas, a mesh of another prop changed leave the key text of a shot that does not show them as it was; what the shot
// shows changes it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encodePng } from '@sancho/assets/png';
import { libraryDeps, meshCells, stateNames } from '../src/library-deps.ts';

const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
/** a library of the test in a folder: files by their paths, the manifest written from them */
function library(dir: string, files: Record<string, string | Uint8Array>): void {
  fs.rmSync(dir, { recursive: true, force: true });
  for (const [p, body] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), body); }
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ version: 1, entries: Object.entries(files).map(([p, body]) => ({ path: p, sha256: sha(body), bytes: body.length, kind: 'x' })) }));
}
/** an atlas of 64 px (four cells of 32): each cell one colour */
const atlas = (cells: number[]) => {
  const data = new Uint8Array(64 * 64 * 4);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) { const c = Math.floor(y / 32) * 2 + Math.floor(x / 32); data.set([cells[c], cells[c], cells[c], 255], (y * 64 + x) * 4); }
  return encodePng({ width: 64, height: 64, channels: 4, data });
};
const mesh = (u: number, v: number) => JSON.stringify({ positions: [0, 0, 0], normals: [0, 1, 0], uvs: [u, v, u + 0.1, v, u + 0.1, v + 0.1, u, v + 0.1], colors: [1, 1, 1], indices: [0, 1, 2] });
const partOf = (id: string) => ({ shape: 'mesh', mesh: { id }, textureId: 'blocky/atlas' });
const base = (): Record<string, string | Uint8Array> => ({
  'library.json': JSON.stringify({ zoneIndex: 'zones/index.json' }),
  'zones/index.json': '["z"]',
  'zones/z.json': JSON.stringify({ id: 'z', parts: [partOf('blocky/zone-z')] }),
  'meshes/blocky_zone-z.json': mesh(0.1, 0.1),          // cell 0
  'props/crab.json': JSON.stringify({ id: 'crab', parts: [partOf('blocky/prop-crab')] }),
  'meshes/blocky_prop-crab.json': mesh(0.6, 0.1),       // cell 1
  'characters/hero.json': JSON.stringify({ id: 'hero', skin: { image: 'blocky/skin-hero' } }),
  'images/blocky_skin-hero.png': 'skin 1',
  'images/blocky_atlas.png': atlas([10, 20, 0, 0]),
  'poses/poses.json': '{}',
});

test('the cells of the atlas a mesh falls into, read from its file as bytes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libdeps-'));
  try {
    fs.writeFileSync(path.join(dir, 'm.json'), JSON.stringify({ positions: [1, 2, 3], uvs: [0.1, 0.1, 0.6, 0.1, 0.6, 0.6, 1e-3, 0.99], indices: [0] }));
    assert.deepEqual(meshCells(path.join(dir, 'm.json'), 64), [0, 1, 2, 3]);
    fs.writeFileSync(path.join(dir, 'n.json'), mesh(0.6, 0.6));
    assert.deepEqual(meshCells(path.join(dir, 'n.json'), 64), [3]);
    fs.writeFileSync(path.join(dir, 'e.json'), '{"positions":[]}');
    assert.deepEqual(meshCells(path.join(dir, 'e.json'), 64), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the page of the words font is not a file of every frame: a library that gets it keeps the key of its shots; a font file of the page changes them', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libdeps-')), lib = path.join(dir, 'lib'), keep = path.join(dir, 'keep');
  try {
    const deps = (files: Record<string, string | Uint8Array>) => { library(lib, files); return libraryDeps(lib, keep)!; };
    const names = ['z', 'hero'];
    const plain = { ...base(), 'fonts/Montserrat-Black.ttf': 'ttf 1' };
    const a = deps(plain);
    assert.equal(a.was(names), a.of(names), 'no page of words: one key');
    const paged = { ...plain, 'fonts/words.json': '{"font":"ariblk"}', 'fonts/ariblk.json': '{}', 'fonts/ariblk.png': 'page 1', 'fonts/words.log': 'log' };
    const b = deps(paged);
    assert.equal(b.of(names), a.of(names), 'the page of the words font added: the shots are the same');
    assert.notEqual(b.was(names), b.of(names), 'the key these shots had while the page was a file of every frame');
    assert.equal(deps({ ...paged, 'fonts/ariblk.png': 'page 2' }).of(names), a.of(names), 'the page drawn again: the words are in the key by their pictures');
    assert.notEqual(deps({ ...plain, 'fonts/Montserrat-Black.ttf': 'ttf 2' }).of(names), a.of(names), 'a font file the page loads: every shot');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a shot depends on what it shows: a new prop, a new tile, another prop\'s mesh leave it; its own zone, hero, prop and tile change it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libdeps-')), lib = path.join(dir, 'lib'), keep = path.join(dir, 'keep');
  try {
    const of = (files: Record<string, string | Uint8Array>, names: string[]) => { library(lib, files); return libraryDeps(lib, keep)!.of(names); };
    const plain = ['z', 'hero', 'joy'], withCrab = ['z', 'hero', 'wh:crab'];
    const a = of(base(), plain), ac = of(base(), withCrab);
    assert.notEqual(a, ac, 'a shot with the crab is another shot');
    assert.equal(of(base(), plain), a, 'the same library, the same text');
    // a new prop with its mesh and its tile in a free cell of the atlas
    const more = { ...base(), 'props/fish.json': JSON.stringify({ id: 'fish', parts: [partOf('blocky/prop-fish')] }), 'meshes/blocky_prop-fish.json': mesh(0.1, 0.6), 'images/blocky_atlas.png': atlas([10, 20, 30, 0]) };
    assert.equal(of(more, plain), a, 'a new prop and its tile: the shot without it is the same');
    assert.equal(of(more, withCrab), ac);
    // the crab's mesh changed: only the shots with the crab
    const crab2 = { ...base(), 'meshes/blocky_prop-crab.json': mesh(0.61, 0.1) };
    assert.equal(of(crab2, plain), a);
    assert.notEqual(of(crab2, withCrab), ac);
    // the pixels of a tile of the zone changed: every shot of the zone; of the crab's tile: the shots with the crab
    assert.notEqual(of({ ...base(), 'images/blocky_atlas.png': atlas([11, 20, 0, 0]) }, plain), a);
    assert.equal(of({ ...base(), 'images/blocky_atlas.png': atlas([10, 21, 0, 0]) }, plain), a);
    assert.notEqual(of({ ...base(), 'images/blocky_atlas.png': atlas([10, 21, 0, 0]) }, withCrab), ac);
    // the hero's picture, the zone, a file every frame reads
    assert.notEqual(of({ ...base(), 'images/blocky_skin-hero.png': 'skin 2' }, plain), a);
    assert.equal(of({ ...base(), 'images/blocky_skin-hero.png': 'skin 2' }, ['z', 'wh:crab']), of(base(), ['z', 'wh:crab']), 'a shot without the hero');
    assert.notEqual(of({ ...base(), 'meshes/blocky_zone-z.json': mesh(0.12, 0.1) }, plain), a);
    assert.notEqual(of({ ...base(), 'library.json': JSON.stringify({ zoneIndex: 'zones/index.json', look: 1 }) }, plain), a);
    // the zone's note of the scene it was built from (`source`) is not what the page draws
    const z = (hash: string) => JSON.stringify({ id: 'z', source: { place: 'blocky:z', sha256: hash }, parts: [partOf('blocky/zone-z')] });
    assert.equal(of({ ...base(), 'zones/z.json': z('one') }, plain), of({ ...base(), 'zones/z.json': z('two') }, plain));
    // poses are read by the states, which are in the key themselves
    assert.equal(of({ ...base(), 'poses/poses.json': '{"a":1}' }, plain), a);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a library without a manifest of entries gives no dependencies: the caller keys by the whole manifest', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libdeps-'));
  try {
    fs.writeFileSync(path.join(dir, 'manifest.json'), '{"files":[]}');
    assert.equal(libraryDeps(dir), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the zone of a state named by its place stands for the chunks of the library: a change of the world changes the key (the beach, 26 Nov 2026; #244: the rods of the tower mended in the world stayed in the picture)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libdeps-')), lib = path.join(dir, 'lib'), keep = path.join(dir, 'keep');
  try {
    const of = (files: Record<string, string | Uint8Array>, names: string[]) => { library(lib, files); return libraryDeps(lib, keep)!.of(names); };
    const indexed = (): Record<string, string | Uint8Array> => ({ ...base(), 'zones/index.json': JSON.stringify([{ id: 'z', chunk: 'z' }]) });
    // (what stateNames gives for a state of a plan: its place by its coordinates)
    const names = new Set<string>();
    stateNames({ zone: 'at:0,0,0', actors: [{ character: 'hero', face: 'joy' }], props: [], fx: [], labels: [], light: {} } as never, names);
    assert.ok(names.has('zone:at:0,0,0'));
    const a = of(indexed(), [...names]);
    // the world changed: the mesh of the zone is another one
    assert.notEqual(of({ ...indexed(), 'meshes/blocky_zone-z.json': mesh(0.15, 0.1) }, [...names]), a, 'the mesh of the zone');
    assert.notEqual(of({ ...indexed(), 'zones/z.solid.json': 'solids 2' }, [...names]), of({ ...indexed(), 'zones/z.solid.json': 'solids 1' }, [...names]), 'a file of the chunk');
    // a zone named by its id is the same chunk; no zone at all has no chunk
    assert.equal(of(indexed(), ['zone:z', 'hero', 'joy']), a);
    assert.notEqual(of(indexed(), ['zone:none', 'hero', 'joy']), a);
    assert.equal(of({ ...indexed(), 'meshes/blocky_zone-z.json': mesh(0.15, 0.1) }, ['zone:none', 'hero', 'joy']), of(indexed(), ['zone:none', 'hero', 'joy']), 'a cast sheet does not see the world');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
