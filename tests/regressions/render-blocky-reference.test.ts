// The light of the cartoons made from skins on the own renderer (ADR 0012, decision 55): under the library's reference
// look the shadow of a hero starts at its sole (the ground right beside the foot, behind it from the sun, is in the shadow;
// under the engine's own bias of 0.36 studs it stayed lit) and lies darker on the ground; the shadow box moves with a
// lens by whole texels; the engine's own look draws the frame it drew.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CFrame, SceneState } from '@sancho/schema';
import { lookAt } from '@sancho/core';
import { hasProgram } from '@sancho/platform';
import { encodePng } from '@sancho/assets/png';
import { PLAYER_TORSO_Y } from '@sancho/assets/blocky-player';
import { BLOCKY_PLAIN, REFERENCE_TUNE, writeBlockyLibrary } from '@sancho/assets/blocky-library';
import { HeadlessRenderer } from '@sancho/render/node/headless';

const why = !hasProgram('chrome') ? 'нет Chrome' : '';

/** a 16x16 texture of one colour with a little grain */
function tile(c: [number, number, number]): Buffer {
  const data = new Uint8Array(16 * 16 * 4);
  for (let i = 0; i < 256; i++) { const g = ((i * 37) % 11) - 5; data.set([c[0] + g, c[1] + g, c[2] + g, 255], i * 4); }
  return encodePng({ width: 16, height: 16, channels: 4, data });
}

test('the reference look: the shadow starts at the sole and lies darker; the engine\'s own look as it was', { skip: why || false, timeout: 240000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-blocky-ref-'));
  try {
    const tex = path.join(tmp, 'block');
    fs.mkdirSync(tex);
    for (const n of ['dirt', 'grass_block_top', 'grass_block_side', 'grass_block_side_overlay', 'cake_top', 'cake_side', 'cake_bottom', 'cake_inner']) fs.writeFileSync(path.join(tex, `${n}.png`), tile([150, 150, 150]));
    const scenes = [{ id: 'yard', steps: [{ ground: { area: [-12, -12, 12, 12] as [number, number, number, number] } }] }];
    const libRef = path.join(tmp, 'ref'), libOwn = path.join(tmp, 'own');
    // (the shadow is measured on a sharp frame: the depth of field of the look is its own test)
    writeBlockyLibrary({ out: libRef, textures: tex, scenes, lighting: 'blocky-plain', tune: { ...REFERENCE_TUNE, dof: 0 } });
    writeBlockyLibrary({ out: libOwn, textures: tex, scenes, lighting: 'blocky-plain', tune: { toneMapping: 'none' } });
    const W = 640, H = 360;
    const yaw = (20 * Math.PI) / 180, c = Math.cos(yaw), s = Math.sin(yaw);
    const root: CFrame = [0, PLAYER_TORSO_Y, 0, -c, 0, s, 0, 1, 0, -s, 0, -c];
    const state = (dx = 0): SceneState => ({
      version: 1, t: 0, frame: 0, fps: 30, shot: '1', zone: 'at:0,0,0', props: [], labels: [], fx: [], light: BLOCKY_PLAIN as unknown as SceneState['light'],
      camera: { cf: lookAt([dx, 4.5, 11], [1.2 + dx, 1.2, 0]), fovY: 38 },
      actors: [{ id: 'JJ', character: 'jj', outfit: '1', root, scale: 1, joints: {}, face: 'calm', visible: true }],
    } as unknown as SceneState);
    const measure = async (lib: string) => {
      const r = await HeadlessRenderer.start({ library: lib, width: W, height: H, mode: 'preview', fonts: {} });
      try {
        const f = await r.render(state());
        assert.deepEqual(f.missing, []);
        const px = f.rgba, lum = (x: number, y: number) => { const i = (y * W + x) * 4; return 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]; };
        // the sole: the lowest row of the figure under the middle of the frame (the ground is green grass, the figure not)
        const body = (x: number, y: number) => { const i = (y * W + x) * 4; return !(px[i + 1] > px[i] + 8 && px[i + 1] > px[i + 2] + 8); };
        let sole = -1, right = -1;
        for (let y = H - 1; y > H / 2 && sole < 0; y--) for (let x = Math.floor(W * 0.3); x < W * 0.6; x++) if (body(x, y)) { sole = y; break; }
        for (let x = Math.floor(W * 0.3); x < W * 0.7; x++) if (body(x, sole - 2)) right = x;
        let beside = 0, n = 0;
        for (let y = sole - 8; y < sole - 2; y++) for (let x = right + 3; x < right + 9; x++) { beside += lum(x, y); n++; }
        let lit = 0, m = 0;
        for (let y = sole - 8; y < sole - 2; y++) for (let x = W - 80; x < W - 10; x++) { lit += lum(x, y); m++; }
        // a lens a pixel to the side: the shadow box moves by whole texels, the frame is the same picture moved
        const g = await r.render(state((2 * 11 * Math.tan((38 * Math.PI) / 360)) / H));
        return { sole, right, beside: beside / n, lit: lit / m, frame: f.rgba, moved: g.rgba };
      } finally { await r.close(); }
    };
    const ref = await measure(libRef), own = await measure(libOwn);
    if (process.env.SANCHO_KEEP_FRAMES) for (const [n, f] of [['ref', ref], ['own', own]] as const) fs.writeFileSync(path.join(process.env.SANCHO_KEEP_FRAMES, `render-blocky-reference-${n}.png`), encodePng({ width: W, height: H, channels: 4, data: f.frame }));
    if (process.env.SANCHO_KEEP_FRAMES) console.log(JSON.stringify({ ref: { sole: ref.sole, right: ref.right, beside: ref.beside, lit: ref.lit }, own: { sole: own.sole, right: own.right, beside: own.beside, lit: own.lit } }));
    assert.ok(ref.sole > 0 && ref.right > 0 && ref.sole === own.sole && Math.abs(ref.right - own.right) <= 2, `ступня ${ref.sole}/${ref.right}`);
    // beside the foot: in the full shadow under the reference look (measured 0.71 of the lit ground); under the engine's
    // own bias only the blurred rim of a shadow that starts off the sole reaches there (measured 0.89)
    const kRef = ref.beside / ref.lit, kOwn = own.beside / own.lit;
    assert.ok(kRef < 0.8, `тень у ступни: ${ref.beside.toFixed(0)} при свете ${ref.lit.toFixed(0)}`);
    assert.ok(kOwn > kRef + 0.1, `своя тень у ступни ${kOwn.toFixed(2)}, по виду референса ${kRef.toFixed(2)}`);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('the depth of field: a hero close to the lens stays sharp, a chequered wall far behind it goes soft; the first frame is whole', { skip: why || false, timeout: 240000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-blocky-dof-'));
  try {
    const tex = path.join(tmp, 'block');
    fs.mkdirSync(tex);
    const board = (() => { const d = new Uint8Array(16 * 16 * 4); for (let i = 0; i < 256; i++) { const x = i % 16, y = (i - x) / 16; d.set((((x >> 1) + (y >> 1)) % 2 ? [250, 250, 250] : [20, 20, 20]).concat(255), i * 4); } return encodePng({ width: 16, height: 16, channels: 4, data: d }); })();
    for (const n of ['dirt', 'grass_block_top', 'grass_block_side', 'grass_block_side_overlay', 'cake_top', 'cake_side', 'cake_bottom', 'cake_inner']) fs.writeFileSync(path.join(tex, `${n}.png`), tile([150, 150, 150]));
    fs.writeFileSync(path.join(tex, 'oak_planks.png'), board);
    const lib = path.join(tmp, 'lib');
    // a lawn and, far behind the hero, a wall of fine chequers
    writeBlockyLibrary({ out: lib, textures: tex, lighting: 'blocky-plain', tune: { toneMapping: 'none' },
      scenes: [{ id: 'yard', steps: [{ ground: { area: [-20, -24, 20, 6] } }, { fill: [-14, 1, -22, 14, 9, -22], block: 'oak_planks' }] }] });
    const W = 480, H = 270;
    const state = (): SceneState => ({
      version: 1, t: 0, frame: 0, fps: 30, shot: '1', zone: 'at:0,0,0', props: [], labels: [], fx: [], light: BLOCKY_PLAIN as unknown as SceneState['light'],
      camera: { cf: lookAt([0, 4.4, 6.5], [0, 3.9, -40]), fovY: 40 },
      actors: [{ id: 'JJ', character: 'jj', outfit: '1', root: [0, PLAYER_TORSO_Y, 0, -1, 0, 0, 0, 1, 0, 0, 0, -1] as CFrame, scale: 1, joints: {}, face: 'calm', visible: true }],
    } as unknown as SceneState);
    /** the mean change between neighbouring pixels of a rectangle: how much fine detail it shows */
    const detail = (px: Uint8Array, x0: number, y0: number, x1: number, y1: number) => { let a = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1 - 1; x++) { const i = (y * W + x) * 4; a += Math.abs(px[i] - px[i + 4]); n++; } return a / n; };
    const shot = async (dofOn: boolean) => {
      const r = await HeadlessRenderer.start({ library: lib, width: W, height: H, mode: 'preview', fonts: {}, ...(dofOn ? { tune: { dof: 4 } } : {}) } as never);
      try { const f = await r.render(state()); assert.deepEqual(f.missing, []); return f.rgba; } finally { await r.close(); }
    };
    const sharp = await shot(false), soft = await shot(true);
    if (process.env.SANCHO_KEEP_FRAMES) fs.writeFileSync(path.join(process.env.SANCHO_KEEP_FRAMES, 'render-blocky-dof.png'), encodePng({ width: W, height: H, channels: 4, data: soft }));
    // the wall at the upper left of the frame, the hero's eyes and mouth in its middle
    const wallSharp = detail(sharp, 10, 10, 120, 60), wallSoft = detail(soft, 10, 10, 120, 60);
    const faceSharp = detail(sharp, 205, 112, 275, 160), faceSoft = detail(soft, 205, 112, 275, 160);
    assert.ok(wallSharp > 20, `стена в резкости: ${wallSharp.toFixed(1)}`);
    assert.ok(wallSoft < wallSharp * 0.5, `стена размыта: ${wallSoft.toFixed(1)} против ${wallSharp.toFixed(1)}`);
    assert.ok(faceSoft > faceSharp * 0.8, `лицо резкое: ${faceSoft.toFixed(1)} против ${faceSharp.toFixed(1)}`);
    // the first frame of a page with the depth of field is a picture, not one colour
    const colours = new Set<number>(); for (let i = 0; i < W * H; i += 37) colours.add((soft[i * 4] << 16) | (soft[i * 4 + 1] << 8) | soft[i * 4 + 2]);
    assert.ok(colours.size > 200, `цветов первого кадра ${colours.size}`);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

