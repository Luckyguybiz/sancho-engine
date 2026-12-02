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
const CAST = { A: { role: 'jj', outfit: 1 }, B: { role: 'mikey', outfit: 1 } }, SPEAKERS = { A: { color: '#ff5555' }, B: { color: '#55ff55' } };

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
    // the game's particles lie beside its blocks (the effects of a film are drawn with them): the frames of its cloud
    fs.mkdirSync(path.join(tmp, 'particle'));
    for (let i = 0; i < 8; i++) fs.writeFileSync(path.join(tmp, 'particle', `generic_${i}.png`), tile([255, 255, 255]));
    // and the page of its font (the words over the frame are written with it)
    fs.mkdirSync(path.join(tmp, 'font'));
    fs.writeFileSync(path.join(tmp, 'font', 'ascii.png'), encodePng({ width: 128, height: 128, channels: 4, data: new Uint8Array(128 * 128 * 4).fill(255) }));
    writeBlockyLibrary({ out: lib, textures: tex, scenes: [{ id: 'yard', steps: [{ ground: { area: [-16, -16, 16, 16] } }] }] });
    // the words font of the series (ADR 0012, decision 53): a page of glyphs with its metrics, named by fonts/words.json
    const glyph = (adv: number): [number, number, number, number, number, number, number] => [adv, 0, 0, 600, 700, 2, 12];
    const page = new Uint8Array(256 * 256 * 4);
    for (let c = 33; c < 127; c++) for (let y = 4; y < 12; y++) for (let x = 2; x < 9; x++) page.set([255, 255, 255, 255], ((Math.floor(c / 16) * 16 + y) * 256 + (c % 16) * 16 + x) * 4);
    fs.writeFileSync(path.join(lib, 'fonts', 'round.png'), encodePng({ width: 256, height: 256, channels: 4, data: page }));
    fs.writeFileSync(path.join(lib, 'fonts', 'round.json'), JSON.stringify({ name: 'round', page: 'round.png', cell: 16, cols: 16, size: 12, em: 1000, ascender: 900, descender: -200, glyphs: Object.fromEntries([[32, [300, 0, 0, 0, 0, 2, 12]], ...Array.from({ length: 94 }, (_, i) => [i + 33, glyph(800)])]) }));
    fs.writeFileSync(path.join(lib, 'fonts', 'words.json'), JSON.stringify({ font: 'round' }));
    // (the faces of the painted heroes hold the rule `face art` since decision 52: no plan names them)
    const faceArt: { gap: string; why: string }[] = [];

    // ---- talking heads: a long line on a face that starts a second after the cut, a face with nothing, a wide shot with nothing
    // (and words in colours that are not the game's own)
    const dull = new Stage({ id: 'dull', cast: CAST, speakers: { A: { color: '#ff5a4d' }, B: { color: '#58e04a' } } });
    // (a library made without the engine's own poses has the block world's few: every actor names one)
    dull.scene([0, 0, 0, 0], { A: { place: [0, 0, 180], pose: 'hands_hips' }, B: { place: [5, 0, 180], pose: 'hands_hips' } });
    dull.beat({ lens: 'face', on: 'A', cast: [], move: 'still', say: { who: 'A', text: 'This is a long line that I say without moving at all.', t: 1.0 }, tag: [[0, 1, 'PLAN A', '#123456']] })
      .beat({ lens: 'face', on: 'B', cast: [], dur: 1.6, move: 'still' })
      .beat({ lens: 'wide', on: 'A', dur: 8 });
    const a = checkPlan(tmp, lib, 'dull', dull.plan({}, faceArt));
    assert.equal(a.code, 1);
    // (the rule water, on trial: the same plan with a pond named under A; B stands on its bank. A plan that names no
    // water is asked nothing)
    const wet = checkPlan(tmp, lib, 'wet', { ...dull.plan({}, faceArt), water: [{ area: [-2, -2, 2, 2], name: 'пруд' }] });
    assert.match(wet.out, /water A: план 1, с [\d.]+ по [\d.]+ с на поверхности воды \(пруд\)/, wet.out);
    assert.doesNotMatch(wet.out, /water B:/);
    assert.doesNotMatch(a.out, /^\s*water /m);
    // (frozen: since a05f9cb4 the hero of a shot is asked to act only in a silence. A speaks in shot 1, so its stillness
    // is told for the silent wide shot 3; B is silent in its shot 2)
    const missed = (key: string) => new RegExp(`^  ${key}`, 'm').test(a.out);
    for (const key of ['words: цвет надписи #123456', 'wpm:', 'speech:', 'silence:', 'late A:', 'empty: план 2', 'empty: план 3', 'face pair: планы 1 и 2', 'hang A: план 1', 'faces:', 'action:']) {
      assert.ok(missed(key), `промах «${key}» найден\n${a.out}`);
    }
    // (2 Dec 2026, the owner after video 10: «персонажи балуются». A body at rest breathes by the life of the render and
    // is calm to still, frozen and idle, the hero of the shot too: the fixers answered those rules with hops. A shot where
    // nothing happens is the rule pause's: the talking heads are caught by pause, empty and action, not by a hop asked)
    assert.match(a.out, /^ {2}pause: план 2/m, a.out);
    assert.match(a.out, /^ {2}pause: план 3/m, a.out);
    assert.doesNotMatch(a.out, /^ {2}(still|frozen|idle) [AB]/m, a.out);
    assert.match(a.out, /\| крупных и по грудь планов \| не больше 55% планов \| Takuto: около половины кадров крупные \| 67% \(2 из 3\) \| НЕТ \|/);

    // ---- the same heroes talk while they run and jump: every shot has a voice from its first moment and a body in motion
    // (on the face the hero turns from side to side as it jumps: the hops alone, small on a face, used to pass as a
    // gesture there by their knees, which bent for a frame and stood straight in the next; with the legs of a hop as
    // they stood the hops are 0.9 studs a second, under the norm of a gesture)
    const hops = (n: number, step = 0.4) => Array.from({ length: n }, (_, i) => ({ t: Math.round(i * step * 100) / 100, lift: 0.6, dur: step, ease: 'linear' }));
    // (the lens of before, `alive`: the plan below is also bent by hand into a push of 0.85 that the headroom rule must
    // catch; a standing lens, the stager's default since 1 Dec 2026, pushes only where a beat says, at most 0.08)
    // (and the run not cut, the body plain: the checks below count by the numbers of these shots, 2 Dec 2026)
    const live = new Stage({ id: 'live', cast: CAST, speakers: SPEAKERS, lens: 'alive', action: false, body: 'plain' });
    live.scene([0, 0, 0, 0], { A: { place: [-8, -2, -90], pose: 'hands_hips' }, B: { place: [8, 3, 90], pose: 'hands_hips' } });
    live.beat({ lens: 'wide', on: 'A', cast: [], dur: 2.6, say: { who: 'A', text: 'Run with me now, we have no time to lose!', t: 0.1 }, acts: { A: [{ t: 0, walk: [[8, -2]], gait: 'run', dur: 2.6 }] } })
      .beat({ lens: 'full', on: 'B', cast: [], dur: 2.6, say: { who: 'B', text: 'I am jumping as high as I can, look at me!', t: 0.1 }, acts: { B: hops(7) } })
      .beat({ lens: 'close', on: 'A', cast: [], dur: 2.6, say: { who: 'A', text: 'Stop jumping and help me dig this hole!', t: 0.1 }, acts: { A: [...hops(7), { t: 0.2, turn: 30, dur: 0.3 }, { t: 0.9, turn: -60, dur: 0.4 }, { t: 1.6, turn: 60, dur: 0.4 }] } })
      .beat({ lens: 'wide', on: 'B', cast: [], dur: 2.6, say: { who: 'B', text: 'Fine, fine, I am coming right now, wait!', t: 0.1 }, acts: { B: [{ t: 0, walk: [[-8, 3]], gait: 'run', dur: 2.6 }] } })
      // the end of an act: a shot of action without a word (the music is given air)
      .beat({ lens: 'wide', on: 'A', cast: [], dur: 1.6, acts: { A: [{ t: 0, walk: [[-8, -2]], gait: 'run', dur: 1.6 }] }, snd: [[0.1, '/sounds/step.ogg', -8]] });
    type LivePlan = { lines: { dur?: number }[]; shots: { fx?: { type: string; key?: string; on?: string }[]; actors: Record<string, { pose?: string; act?: { t?: number; lift?: number }[] }> }[] };
    const plan = live.plan({}, faceArt) as LivePlan;
    for (const l of plan.lines) l.dur = 2.2;
    // the stage has given every action of the map its effect of the game: the run its crumbs, the landings their dust
    assert.ok(plan.shots[0].fx?.some((f) => f.key === 'run' && f.type === 'kick') && plan.shots[1].fx?.some((f) => f.key === 'land'));
    const b = checkPlan(tmp, lib, 'live', plan);
    assert.match(b.out, /^стандарт: выполнен$/m, b.out);
    assert.match(b.out, /пропусков нет/, b.out);
    assert.equal(b.code, 0);
    assert.match(b.out, /\| актёр в кадре неподвижен \| [^|]*не больше 10% своего экранного времени[^|]*\| {2}\| A 0%, B 0% \| да \|/, b.out);
    assert.match(b.out, /\| средние и общие планы с телом в действии \| не меньше 45% планов \| {2}\| 80% \(4 из 5\) \| да \|/);
    assert.match(b.out, /\| у действия из карты есть эффект игры \|[^|]*\| {2}\| 0 действий без эффекта \| да \|/);
    assert.match(b.out, /\| музыке дан воздух \|/);

    // ---- a listener (the owner's notes #150, #151, #169 of 25 Nov 2026): A talks and hops, B stands in the same shot
    // and listens. B is at rest: the life of the pauses is enough, it is not idle, still or frozen
    const calm = new Stage({ id: 'calm', cast: CAST, speakers: SPEAKERS });
    calm.scene([0, 0, 0, 0], { A: { place: [-2, 0, 90], pose: 'hands_hips' }, B: { place: [2, 0, -90], pose: 'hands_hips' } });
    calm.beat({ lens: 'wide', on: 'A', dur: 3, say: { who: 'A', text: 'Listen to me now, I will tell you the whole story!', t: 0.1 }, acts: { A: hops(7) } });
    const calmPlan = calm.plan({}, faceArt) as LivePlan;
    for (const l of calmPlan.lines) l.dur = 2.8;
    const cc = checkPlan(tmp, lib, 'calm', calmPlan);
    assert.doesNotMatch(cc.out, /^ {2}(idle|frozen|still) B/m, cc.out);

    // ---- the same plan with what a staging by hand forgets: no effects of the game, a hand over the face, a jump that
    // takes the eyes out of the frame, a last line that runs to the end
    const bare = JSON.parse(JSON.stringify(plan)) as LivePlan & { shots: { dur: number }[] };
    for (const sh of bare.shots) delete sh.fx;
    // (she cries into her hands on her knees: from her side the forearms lie over the face)
    bare.shots[2].actors.A.pose = 'kneel_cry';
    (bare.shots[2] as unknown as { cam: { az: number } }).cam.az = 45;
    // (and a lens that comes so near that the eyes leave the frame: the stage caps the push of a lens at a face)
    (bare.shots[3] as unknown as { cam: Record<string, unknown> }).cam = { ...(bare.shots[2] as unknown as { cam: Record<string, unknown> }).cam, on: 'B', az: 10, push: 0.85 };
    bare.shots[2].actors.A.act = [{ t: 0.3, lift: 0.9 }, { t: 1.3, lift: 0.9 }].map((x) => ({ ...x, dur: 0.6, ease: 'linear' }));
    bare.shots.pop();
    const c = checkPlan(tmp, lib, 'bare', bare);
    assert.equal(c.code, 1);
    for (const key of ['effect run A: план 1', 'effect land B: план 2', 'hand A: план 3', 'headroom B: план 4', 'air: план 4, конец']) assert.ok(new RegExp(`^  ${key}`, 'm').test(c.out), `промах «${key}» найден\n${c.out}`);
    // without the pictures of the game in the library an effect has nothing to be drawn with
    fs.rmSync(path.join(lib, 'images', 'blocky_particle_generic_3.png'));
    fs.writeFileSync(path.join(lib, 'manifest.json'), JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(lib, 'manifest.json'), 'utf8')), entries: (JSON.parse(fs.readFileSync(path.join(lib, 'manifest.json'), 'utf8')) as { entries: { path: string }[] }).entries.filter((e) => !e.path.includes('generic_3')) }));
    assert.match(checkPlan(tmp, lib, 'live2', plan).out, /^  fx source: картинки blocky\/particle\/generic_3 нет среди текстур игры/m);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
