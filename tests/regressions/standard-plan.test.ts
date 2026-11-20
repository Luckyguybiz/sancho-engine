// The standard of a cartoon on a plan (ADR 0012, decision 38; the owner's words of 20 Nov 2026 about act 1: «тихие
// места, где просто показывается лицо, и ничего не происходит», «темп озвучки будто маленький», «не хватает движений»).
// A plan of talking heads misses every rule of the speech, of the shots and of the bodies; a plan where the heroes talk
// while they run and jump holds the standard. The check draws nothing: it needs a library, not a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodePng } from '@sancho/assets/png';
import { writeBlockyLibrary } from '@sancho/assets/blocky-library';
import { Stage } from '@sancho/backend-own/stager';

const TOOL = fileURLToPath(new URL('../../packages/backends/own/tools/render-blocky.ts', import.meta.url));
function tile(c: [number, number, number]): Buffer {
  const data = new Uint8Array(16 * 16 * 4);
  for (let i = 0; i < 256; i++) data.set([...c, 255], i * 4);
  return encodePng({ width: 16, height: 16, channels: 4, data });
}
const TEXTURES: Record<string, Buffer> = { dirt: tile([134, 96, 67]), grass_block_top: tile([160, 160, 160]), grass_block_side: tile([134, 96, 67]), grass_block_side_overlay: tile([150, 150, 150]),
  // the library always carries the cake (a prop of the engine's own)
  cake_top: tile([250, 250, 250]), cake_side: tile([180, 90, 40]), cake_bottom: tile([150, 70, 30]), cake_inner: tile([200, 110, 60]) };
const CAST = { A: { role: 'jj', outfit: 1 }, B: { role: 'mikey', outfit: 1 } }, SPEAKERS = { A: { color: '#ff5a4d' }, B: { color: '#58e04a' } };

function checkPlan(dir: string, lib: string, name: string, plan: Record<string, unknown>): { out: string; code: number | null } {
  const file = path.join(dir, `${name}.json`);
  fs.writeFileSync(file, JSON.stringify(plan));
  const r = spawnSync(process.execPath, [TOOL, file, path.join(dir, 'x.mp4'), '--lib', lib, '--check', '--table'], { encoding: 'utf8', maxBuffer: 1 << 24 });
  // what the tool says on its error stream is a part of the answer when it could not check at all
  return { out: r.stdout + (r.status !== 0 && r.status !== 1 ? r.stderr : r.stdout ? '' : r.stderr), code: r.status };
}

test('the standard on a plan: talking heads miss the speech, the shots and the bodies; talk on the run holds it', { timeout: 240000 }, () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-standard-'));
  try {
    const tex = path.join(tmp, 'block'), lib = path.join(tmp, 'lib');
    fs.mkdirSync(tex);
    for (const [n, b] of Object.entries(TEXTURES)) fs.writeFileSync(path.join(tex, `${n}.png`), b);
    writeBlockyLibrary({ out: lib, textures: tex, scenes: [{ id: 'yard', steps: [{ ground: { area: [-16, -16, 16, 16] } }] }] });

    // ---- talking heads: a long line on a face that starts a second after the cut, a face with nothing, a wide shot with nothing
    const dull = new Stage({ id: 'dull', cast: CAST, speakers: SPEAKERS });
    // (a library made without the engine's own poses has the block world's few: every actor names one)
    dull.scene([0, 0, 0, 0], { A: { place: [0, 0, 180], pose: 'hands_hips' }, B: { place: [5, 0, 180], pose: 'hands_hips' } });
    dull.beat({ lens: 'face', on: 'A', cast: [], move: 'still', say: { who: 'A', text: 'This is a long line that I say without moving at all.', t: 1.0 } })
      .beat({ lens: 'face', on: 'B', cast: [], dur: 1.6, move: 'still' })
      .beat({ lens: 'wide', on: 'A', dur: 8 });
    const a = checkPlan(tmp, lib, 'dull', dull.plan());
    assert.equal(a.code, 1);
    const missed = (key: string) => new RegExp(`^  ${key}`, 'm').test(a.out);
    for (const key of ['wpm:', 'speech:', 'silence:', 'late A:', 'empty: план 2', 'empty: план 3', 'face pair: планы 1 и 2', 'hang A: план 1', 'faces:', 'action:', 'still A:', 'still B:', 'frozen A: план 1', 'frozen B: план 2']) {
      assert.ok(missed(key), `промах «${key}» найден\n${a.out}`);
    }
    assert.match(a.out, /\| актёр в кадре неподвижен \| не больше 10% своего экранного времени \| {2}\| A 100%, B 100% \| НЕТ \|/);
    assert.match(a.out, /\| крупных и по грудь планов \| не больше 35% планов \| {2}\| 67% \(2 из 3\) \| НЕТ \|/);

    // ---- the same heroes talk while they run and jump: every shot has a voice from its first moment and a body in motion
    const hops = (n: number, step = 0.4) => Array.from({ length: n }, (_, i) => ({ t: Math.round(i * step * 100) / 100, lift: 0.6, dur: step, ease: 'linear' }));
    const live = new Stage({ id: 'live', cast: CAST, speakers: SPEAKERS });
    live.scene([0, 0, 0, 0], { A: { place: [-8, -2, -90], pose: 'hands_hips' }, B: { place: [8, 3, 90], pose: 'hands_hips' } });
    live.beat({ lens: 'wide', on: 'A', cast: [], dur: 2.6, say: { who: 'A', text: 'Run with me now, we have no time to lose!', t: 0.1 }, acts: { A: [{ t: 0, walk: [[8, -2]], gait: 'run', dur: 2.6 }] } })
      .beat({ lens: 'full', on: 'B', cast: [], dur: 2.6, say: { who: 'B', text: 'I am jumping as high as I can, look at me!', t: 0.1 }, acts: { B: hops(7) } })
      .beat({ lens: 'close', on: 'A', cast: [], dur: 2.6, say: { who: 'A', text: 'Stop jumping and help me dig this hole!', t: 0.1 }, acts: { A: hops(7) } })
      .beat({ lens: 'wide', on: 'B', cast: [], dur: 2.6, say: { who: 'B', text: 'Fine, fine, I am coming right now, wait!', t: 0.1 }, acts: { B: [{ t: 0, walk: [[-8, 3]], gait: 'run', dur: 2.6 }] } });
    const plan = live.plan() as { lines: { dur?: number }[] };
    for (const l of plan.lines) l.dur = 2.2;
    const b = checkPlan(tmp, lib, 'live', plan);
    assert.match(b.out, /^стандарт: выполнен$/m, b.out);
    assert.match(b.out, /пропусков нет/, b.out);
    assert.equal(b.code, 0);
    assert.match(b.out, /\| актёр в кадре неподвижен \| не больше 10% своего экранного времени \| {2}\| A 0%, B 0% \| да \|/);
    assert.match(b.out, /\| средние и общие планы с телом в действии \| не меньше 45% планов \| {2}\| 75% \(3 из 4\) \| да \|/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
