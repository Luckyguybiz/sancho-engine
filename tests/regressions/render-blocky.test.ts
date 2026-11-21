// A world of blocks on the own renderer (ADR 0012): a library built from a scene description and painted heroes draws
// a landscape frame with nothing missing, the player stands on the ground in its skin, a face changes only the head,
// a bent elbow only its arm, an unknown face is a gap, textures stay sharp squares (pixel art, not a blur), the same state gives the same bytes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CFrame, SceneState } from '@sancho/schema';
import { DEFAULT_LIGHT, lookAt } from '@sancho/core';
import { hasProgram } from '@sancho/platform';
import { encodePng } from '@sancho/assets/png';
import { PLAYER_TORSO_Y } from '@sancho/assets/blocky-player';
import { writeBlockyLibrary } from '@sancho/assets/blocky-library';
import { HeadlessRenderer } from '@sancho/render/node/headless';

const why = !hasProgram('chrome') ? 'нет Chrome' : '';
if (why && process.env.SANCHO_ACCEPTANCE === '1') test('acceptance: Chrome for the block world', () => assert.fail(why));

/** a 16x16 texture: one colour, or a board of 4 px squares of two colours */
function tile(a: [number, number, number], b = a): Buffer {
  const data = new Uint8Array(16 * 16 * 4);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) data.set([...(((x >> 2) + (y >> 2)) % 2 ? b : a), 255], (y * 16 + x) * 4);
  return encodePng({ width: 16, height: 16, channels: 4, data });
}
const TEXTURES: Record<string, Buffer> = {
  dirt: tile([134, 96, 67]), grass_block_top: tile([160, 160, 160]), grass_block_side: tile([134, 96, 67]), grass_block_side_overlay: tile([150, 150, 150]),
  oak_planks: tile([250, 250, 250], [10, 10, 10]), cake_top: tile([250, 250, 250]), cake_side: tile([180, 90, 40]), cake_bottom: tile([150, 70, 30]), cake_inner: tile([200, 110, 60]),
};

test('a block world and its player: a landscape frame whole, the face of the moment, sharp texels, the same bytes again', { skip: why || false, timeout: 240000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-blocky-render-'));
  const tex = path.join(tmp, 'block');
  fs.mkdirSync(tex);
  for (const [n, b] of Object.entries(TEXTURES)) fs.writeFileSync(path.join(tex, `${n}.png`), b);
  const lib = path.join(tmp, 'lib');
  // a lawn and a wall of chequered planks behind the place of the actor
  writeBlockyLibrary({ out: lib, textures: tex, scenes: [{ id: 'yard', steps: [{ ground: { area: [-10, -10, 10, 10] } }, { fill: [-4, 1, 3, 4, 2, 3], block: 'oak_planks' }] }] });
  const W = 480, H = 270;
  const torso = (x: number): CFrame => [x, PLAYER_TORSO_Y, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];
  const state = (face: string, o: { eye?: [number, number, number]; look?: [number, number, number]; actor?: boolean } = {}): SceneState => ({
    version: 1, t: 0, frame: 0, fps: 30, shot: '1', zone: 'at:0,0,0', props: [], labels: [], fx: [], light: DEFAULT_LIGHT,
    // the actor looks to -Z, the camera stands there and looks back at it
    camera: { cf: lookAt(o.eye ?? [0, 3.2, -9], o.look ?? [0, 2.6, 0]), fovY: 40 },
    actors: o.actor === false ? [] : [{ id: 'JJ', character: 'jj', outfit: '1', root: torso(0), scale: 1, joints: {}, face, visible: true }],
  });
  const r = await HeadlessRenderer.start({ library: lib, width: W, height: H, mode: 'preview', fonts: {} });
  try {
    const calm = await r.render(state('calm'));
    if (process.env.SANCHO_KEEP_FRAMES) fs.writeFileSync(path.join(process.env.SANCHO_KEEP_FRAMES, 'render-blocky-calm.png'), encodePng({ width: W, height: H, channels: 4, data: calm.rgba }));
    assert.deepEqual([calm.width, calm.height, calm.missing], [W, H, []]);
    const at = (f: { rgba: Uint8Array }, x: number, y: number) => [f.rgba[(y * W + x) * 4], f.rgba[(y * W + x) * 4 + 1], f.rgba[(y * W + x) * 4 + 2]];
    // sky at the top corners, grass at the bottom, the red hoodie in the middle
    const sky = at(calm, 6, 6), grass = at(calm, 20, H - 6);
    assert.ok(sky[2] > 200 && sky[2] > sky[0], `небо ${sky}`);
    assert.ok(grass[1] > grass[0] && grass[1] > grass[2] && grass[1] > 90, `трава ${grass}`);
    let red = 0, skin = 0;
    for (let y = 0; y < H; y++) for (let x = W / 2 - 60; x < W / 2 + 60; x++) {
      const [R, G, B] = at(calm, x, y);
      if (R > 150 && G < 80 && B < 80) red++;
      // the face and the hands, in the shade here (the sun stands behind the actor)
      if (R > 130 && G > 95 && B > 70 && R > G + 18 && G > B + 12 && G > R * 0.6) skin++;
    }
    assert.ok(red > 600 && skin > 150, `толстовка ${red} пикселей, кожа ${skin}`);
    // the frame with the actor differs from the empty yard only where the actor and its shadow are
    const empty = await r.render(state('calm', { actor: false }));
    assert.deepEqual(empty.missing, []);
    const changed = (a: Uint8Array, b: Uint8Array) => {
      let n = 0, x0 = W, y0 = H, x1 = 0, y1 = 0;
      for (let i = 0; i < W * H; i++) {
        if (Math.abs(a[i * 4] - b[i * 4]) + Math.abs(a[i * 4 + 1] - b[i * 4 + 1]) + Math.abs(a[i * 4 + 2] - b[i * 4 + 2]) < 30) continue;
        n++; const x = i % W, y = (i - x) / W;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      return { n, x0, y0, x1, y1 };
    };
    const body = changed(calm.rgba, empty.rgba);
    // five studs tall at nine studs: about four fifths of the frame's height
    assert.ok(body.y1 - body.y0 > H * 0.6 && body.y1 - body.y0 < H * 0.95, `рост фигуры в кадре ${body.y1 - body.y0} из ${H}`);
    // another face: only the head changes (its upper fifth of the figure), crying shows the blue of tears
    const cry = await r.render(state('cry'));
    const d = changed(calm.rgba, cry.rgba);
    assert.ok(d.n > 20 && d.y1 < body.y0 + (body.y1 - body.y0) * 0.32 && d.x0 > W / 2 - 40 && d.x1 < W / 2 + 40, `лицо: ${JSON.stringify(d)} при фигуре ${JSON.stringify(body)}`);
    let tears = 0;
    for (let y = d.y0; y <= d.y1; y++) for (let x = d.x0; x <= d.x1; x++) { const [R, G, B] = at(cry, x, y); if (B > 130 && B > R + 50 && G > R + 25) tears++; }
    assert.ok(tears > 4, `слёзы: ${tears} пикселей`);
    // lids down: the same face blinking, another picture than the open one, in the head only; a mouth of speech
    // changes the face again
    const lids = await r.render({ ...state('calm'), actors: state('calm').actors.map((a) => ({ ...a, eyes: 1 })) });
    const blink = changed(calm.rgba, lids.rgba);
    assert.ok(blink.n > 8 && blink.y1 < body.y0 + (body.y1 - body.y0) * 0.32 && lids.missing.length === 0, `моргание ${JSON.stringify(blink)}`);
    const talk = await r.render(state('calm.m2'));
    assert.ok(changed(calm.rgba, talk.rgba).n > 4 && talk.missing.length === 0);
    // an elbow (the state's `bend` beside the schema's fields): the lower half of that arm turns, nothing else moves;
    // the actor's right arm is on the left of the frame, the lens looks at its face. A straight elbow is the frame it was
    const bent = (deg: number) => r.render({ ...state('calm'), actors: state('calm').actors.map((a) => ({ ...a, bend: { 'Right Arm': deg } })) as SceneState['actors'] });
    const elbow = changed(calm.rgba, (await bent(90)).rgba);
    assert.ok(elbow.n > 30 && elbow.x1 < W / 2 && elbow.y0 > body.y0 + (body.y1 - body.y0) * 0.3, `локоть: ${JSON.stringify(elbow)} при фигуре ${JSON.stringify(body)}`);
    assert.equal(changed(calm.rgba, (await bent(0)).rgba).n, 0, 'прямой локоть ничего не меняет');
    // a knee: the lower half of that leg turns back, nothing above the hips moves; a straight knee is the frame it was
    const kneed = (deg: number) => r.render({ ...state('calm'), actors: state('calm').actors.map((a) => ({ ...a, bend: { 'Right Leg': deg } })) as SceneState['actors'] });
    const knee = changed(calm.rgba, (await kneed(70)).rgba);
    assert.ok(knee.n > 30 && knee.y0 > body.y0 + (body.y1 - body.y0) * 0.6, `колено: ${JSON.stringify(knee)} при фигуре ${JSON.stringify(body)}`);
    assert.equal(changed(calm.rgba, (await kneed(0)).rgba).n, 0, 'прямое колено ничего не меняет');
    // an unknown face is a gap of the frame, never a silent calm one
    assert.deepEqual((await r.render(state('grin'))).missing, ['face jj/grin']);
    // pixel art: the chequered wall seen close is squares of two tones with almost nothing between them
    const wall = await r.render(state('calm', { eye: [0, 2.5, 2], look: [0, 2.5, 7.5], actor: false }));
    assert.deepEqual(wall.missing, []);
    let dark = 0, light = 0, mid = 0;
    for (let y = 40; y < H - 40; y++) for (let x = 40; x < W - 40; x++) { const l = at(wall, x, y).reduce((s, v) => s + v, 0) / 3; if (l < 60) dark++; else if (l > 150) light++; else mid++; }
    assert.ok(dark > 10000 && light > 10000 && mid < (dark + light) * 0.06, `тёмных ${dark}, светлых ${light}, между ними ${mid}`);
    const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
    assert.equal(sha((await r.render(state('calm'))).rgba), sha(calm.rgba), 'тот же кадр, те же байты');
  } finally { await r.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('the game\'s own light: the same place without a sun or a shadow map, a torch\'s corner warm under a roof, a spot under the hero, the same bytes again', { skip: why || false, timeout: 240000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-blocky-game-'));
  const tex = path.join(tmp, 'block');
  fs.mkdirSync(tex);
  for (const [n, b] of Object.entries({ ...TEXTURES, torch: tile([255, 220, 120]) })) fs.writeFileSync(path.join(tex, `${n}.png`), b);
  const lib = path.join(tmp, 'lib');
  // a lawn, and east of the hero a low shed of planks open to the west with a torch inside
  writeBlockyLibrary({ out: lib, textures: tex, scenes: [{ id: 'yard', steps: [{ ground: { area: [-10, -10, 10, 10] } },
    { fill: [3, 1, -3, 8, 3, 3], block: 'oak_planks' }, { fill: [3, 1, -2, 7, 2, 2], block: 'air' }, { set: [7, 1, 0], block: 'torch' }] }] });
  const W = 480, H = 270;
  const state = (o: { actor?: boolean; eye?: [number, number, number]; look?: [number, number, number] } = {}): SceneState => ({
    version: 1, t: 0, frame: 0, fps: 30, shot: '1', zone: 'at:0,0,0', props: [], labels: [], fx: [], light: DEFAULT_LIGHT,
    camera: { cf: lookAt(o.eye ?? [-4, 6, -14], o.look ?? [4, 1, 0]), fovY: 50 },
    actors: o.actor === false ? [] : [{ id: 'JJ', character: 'jj', outfit: '1', root: [0, PLAYER_TORSO_Y, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], scale: 1, joints: {}, face: 'calm', visible: true }],
  });
  const cinema = await HeadlessRenderer.start({ library: lib, width: W, height: H, mode: 'final', fonts: {} });
  let before: Uint8Array;
  try { before = (await cinema.render(state())).rgba; } finally { await cinema.close(); }
  const r = await HeadlessRenderer.start({ library: lib, width: W, height: H, mode: 'final', fonts: {}, tune: { lighting: 'game' } });
  try {
    const f = await r.render(state());
    if (process.env.SANCHO_KEEP_FRAMES) fs.writeFileSync(path.join(process.env.SANCHO_KEEP_FRAMES, 'render-blocky-game.png'), encodePng({ width: W, height: H, channels: 4, data: f.rgba }));
    assert.deepEqual(f.missing, []);
    const at = (x: number, y: number) => [f.rgba[(y * W + x) * 4], f.rgba[(y * W + x) * 4 + 1], f.rgba[(y * W + x) * 4 + 2]];
    let diff = 0;
    for (let i = 0; i < W * H * 4; i += 4) if (Math.abs(f.rgba[i] - before[i]) + Math.abs(f.rgba[i + 1] - before[i + 1]) + Math.abs(f.rgba[i + 2] - before[i + 2]) > 30) diff++;
    assert.ok(diff > W * H * 0.1, `свет игры меняет кадр: ${diff} пикселей`);
    // the sky is the game's: blue above, paler at the horizon
    const top = at(W / 2, 4);
    assert.ok(top[2] > 200 && top[2] > top[0] + 60, `небо ${top}`);
    // the open lawn is lit by the sky, not black, not white; inside the shed (the far end, by the torch) the light is
    // warm: more red than blue
    const lawn = at(40, H - 10);
    assert.ok(lawn[1] > 90 && lawn[1] < 250, `трава ${lawn}`);
    // a spot under the hero: the lawn by the feet is darker than the lawn away from them
    const empty = await r.render(state({ actor: false }));
    let darker = 0;
    for (let i = 0; i < W * H * 4; i += 4) { const s = f.rgba[i] + f.rgba[i + 1] + f.rgba[i + 2], e = empty.rgba[i] + empty.rgba[i + 1] + empty.rgba[i + 2]; if (s < e - 20) darker++; }
    assert.ok(darker > 200, `тень-пятно и герой темнее пустой поляны: ${darker}`);
    const inside = await r.render(state({ actor: false, eye: [8.5, 3.2, 0.2], look: [16.5, 2, 0] }));
    assert.deepEqual(inside.missing, []);
    let warm = 0, cold = 0;
    for (let y = 60; y < H - 60; y++) for (let x = 120; x < W - 120; x++) { const i = (y * W + x) * 4; warm += inside.rgba[i]; cold += inside.rgba[i + 2]; }
    assert.ok(warm > cold * 1.15, `у факела тепло: красного ${warm}, синего ${cold}`);
    const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
    assert.equal(sha((await r.render(state())).rgba), sha(f.rgba), 'тот же кадр, те же байты');
  } finally { await r.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
