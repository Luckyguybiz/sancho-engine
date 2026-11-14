import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { packFrame } from '@sancho/backend-studio';
import { loadConfig } from '@sancho/pipeline';
import { bakedState, type BakedCast } from '../src/baked.ts';

let build = '';
try { build = path.join(loadConfig().projectRoot, 'production/scripts-2026-11-13/granny-loud/engine/build'); } catch { build = ''; }
const baked = build && fs.existsSync(build) ? fs.readdirSync(build).find((f) => /^baked-[0-9a-f]+\.json$/.test(f)) : undefined;
const episode = build ? path.join(build, 'reference/episode.json') : '';
const skip = baked && fs.existsSync(episode) ? false : 'нет черновика granny-loud с запечёнными кадрами';

test('a baked Studio frame comes back as the state Studio was given: packing it again gives the same frame', { skip }, () => {
  const d = JSON.parse(fs.readFileSync(path.join(build, baked!), 'utf8')) as { header: { fps: number; frames: number; actors: string[] }; frames: Parameters<typeof bakedState>[1][] };
  const cast = (JSON.parse(fs.readFileSync(episode, 'utf8')) as { episode: { cast: BakedCast } }).episode.cast;
  let n = 0;
  for (let i = 0; i < d.frames.length; i += 50) {
    const st = bakedState(d.header, d.frames[i], i, cast);
    assert.deepEqual(packFrame(st, d.header.actors), d.frames[i], `кадр ${i}`);
    n++;
  }
  assert.ok(n > 50);
});
