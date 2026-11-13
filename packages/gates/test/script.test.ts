// Script gates: a script written for the engine passes; a broken one fails each requirement with its number.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scriptGates, planAudioGates } from '../src/index.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (p: string) => JSON.parse(fs.readFileSync(path.join(HERE, p), 'utf8'));
const cat = read('fixtures/catalogs-2026-11-13.json');
const good = read('../../core/test/fixtures/lib/script-grandpa-stories.json');

test('a script written for the engine passes the script gates', () => {
  assert.deepEqual(scriptGates(good, cat), []);
});

test('each broken rule fails with its requirement number', () => {
  const bad = structuredClone(good);
  bad.title = 'In This World, Grandpa Tells Stories — And Every One of Them Comes True Tonight';
  bad.phrases = bad.phrases.slice(0, 20).map((p: { zone: string; actors: { act?: string; pose?: string; move?: string | null; role: string }[]; effect?: string[]; scale?: unknown[] }) => ({
    ...p, zone: 'classroom', effect: [], scale: [], actors: p.actors.map((a) => ({ ...a, act: a.pose, move: null })) }));
  bad.phrases[3].actors[0].role = 'astronaut';
  const req = new Set(scriptGates(bad, cat).map((f) => f.requirement));
  for (const r of ['2.1', '2.2', '2.3', '2.6', '2.7', '2.8']) assert.ok(req.has(r), `requirement ${r}`);
});

test('music and sounds only from the catalog', () => {
  const f = planAudioGates({ music: 'library/audio/music/investigations.ogg', sfx: [{ id: 'energy-up', t: 1 }, { id: 'ai-whoosh', t: 2 }] }, cat);
  assert.deepEqual(f.map((x) => x.requirement).sort(), ['3.3', '3.4']);
});
