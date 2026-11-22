// What the library of a film is held to (ADR 0012, decisions 52 and 53): the rules `face art` and `mob` through the
// checks of packages/assets, a hero or a thing at a time, a miss the plan names let through.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encodePng } from '@sancho/assets/png';
import { faceArtMisses, mobMisses } from '../src/library-checks.ts';

test('face art and mob on a library: the faces of a hero with one mouth for all, a bat of blocks', () => {
  const lib = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-libcheck-'));
  try {
    for (const d of ['characters', 'images', 'props']) fs.mkdirSync(path.join(lib, d));
    // a hero whose every face is the same picture: its mouths never move; a second hero is not cast
    const face = encodePng({ width: 32, height: 32, channels: 4, data: new Uint8Array(32 * 32 * 4).fill(200) });
    fs.writeFileSync(path.join(lib, 'images', 'face.png'), face);
    const faces = Object.fromEntries(['calm', 'calm.m1', 'calm.m2', 'joy', 'joy.m1', 'joy.m2', 'sick'].map((n) => [n, 'face']));
    for (const id of ['hero', 'other']) fs.writeFileSync(path.join(lib, 'characters', `${id}.json`), JSON.stringify({ id, skin: { image: 'skin' }, faces }));
    // a bat built of blocks (no model of the game), a cake that is no creature
    fs.writeFileSync(path.join(lib, 'props', 'bat.json'), JSON.stringify({ id: 'bat', parts: [{ textureId: 'blocky/atlas' }] }));
    fs.writeFileSync(path.join(lib, 'props', 'cake.json'), JSON.stringify({ id: 'cake', parts: [] }));
    const misses = faceArtMisses(lib, ['hero']);
    assert.equal(misses.length, 1);
    assert.match(misses[0], /^face art hero: \d+ замечаний к лицам/);
    assert.ok(/рты/.test(misses[0]) || /нет лиц/.test(misses[0]), misses[0]);
    assert.deepEqual(faceArtMisses(lib, ['hero'], (gap) => gap === 'face art hero'), [], 'промах, названный планом');
    assert.deepEqual(mobMisses(lib, ['bat', 'cake']).map((x) => x.split(':')[0]), ['mob bat']);
    assert.match(mobMisses(lib, ['bat'])[0], /сложено из блоков/);
    assert.deepEqual(mobMisses(lib, ['bat'], (gap) => gap === 'mob bat'), []);
  } finally { fs.rmSync(lib, { recursive: true, force: true }); }
});
