// DEFECTS E3, B2: a Studio recording (the reference picture) goes in parts of whole shots and refuses to start when the
// disk would fall under 8 GB; a build folder keeps only what the current build stands on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pruneBuild } from '../../packages/pipeline/src/build.ts';
import { pictureParts, diskReserve } from '../../packages/pipeline/tools/studio-picture.ts';

test('parts are whole shots of about 25 s and cover every frame once', () => {
  const shots = Array.from({ length: 60 }, (_, i) => ({ t0: i * 2, t1: (i + 1) * 2 })); // 120 s
  const parts = pictureParts(shots, 30, 3600);
  assert.equal(parts[0][0], 0);
  assert.equal(parts[parts.length - 1][1], 3599);
  for (let i = 1; i < parts.length; i++) assert.equal(parts[i][0], parts[i - 1][1] + 1);
  for (const [a, b] of parts) { assert.equal(a % 60, 0, 'a part starts on a shot'); assert.ok((b - a + 1) / 30 <= 26 + 2); }
  assert.ok(parts.length >= 4);
});

test('a capture that would leave less than 8 GB free does not start', () => {
  assert.throws(() => diskReserve(117, 10e9), /диск: свободно 10\.0 ГБ, для записи 117 с нужно 13\.6 ГБ/);
  assert.doesNotThrow(() => diskReserve(25, 10e9));
});

test('a build folder keeps the current outputs, the reports and the releases', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'prune-'));
  const make = (f: string, bytes = 10) => { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), Buffer.alloc(bytes)); };
  for (const f of ['baked-new.json', 'baked-new.json.manifest.json', 'baked-old.json', 'picture-new.mp4', 'picture-old.mp4', 'picture-old.mp4.manifest.json', 'final-new.mp4',
    'final-new.tmp-123.mp4', 'final-x.failed-9.mp4', 'picture-new.short-40.mp4', 'gates-aaaa.json', 'gates-bbbb.json', 'build-log.json', 'release/x-v1.mp4', 'finish-work/mix.wav', 'reference/episode.json']) make(f);
  const freed = pruneBuild(d, ['baked-new.json', 'picture-new.mp4', 'final-new.mp4'].map((f) => path.join(d, f)));
  const left = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? left(path.join(dir, e.name)).map((x) => `${e.name}/${x}`) : [e.name])).sort();
  assert.deepEqual(left(d), ['baked-new.json', 'baked-new.json.manifest.json', 'build-log.json', 'final-new.mp4', 'gates-aaaa.json', 'gates-bbbb.json', 'picture-new.mp4', 'reference/episode.json', 'release/x-v1.mp4']);
  assert.ok(freed > 0);
});
