// Effects look (coordinator, sheet v4): dust and smoke are soft puffs, not plastic balls. The core gives the particles
// (SceneState.fx[].instances, measured by the gates); the own renderer draws the balls of 'smoke' and 'fire' effects with a
// cover that falls to nothing at the outline, and a transparent Neon part (a fading star or ray) covers only
// 1 - transparency of what is behind instead of being drawn whole.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PartRecord, SceneState } from '@sancho/assets/contract';
import { HeadlessRenderer } from '@sancho/render/node/headless';
import { machineInfo } from '@sancho/render/node/platform';
import { testScene } from '@sancho/render/node/selftest';

const haveChrome = !!machineInfo().chrome;
if (!haveChrome && process.env.SANCHO_ACCEPTANCE === '1') test('acceptance: Chrome for the effect checks', () => assert.fail('нет Chrome'));
const skip = haveChrome ? false : 'нет Chrome';

const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const at = (x: number, y: number, z: number) => [x, y, z, ...I] as unknown as PartRecord['cf'];
const part = (shape: PartRecord['shape'], cf: PartRecord['cf'], size: number[], color: number[], material: string, transparency = 0): PartRecord =>
  ({ shape, cf, size, color, material, transparency, reflectance: 0, castShadow: false }) as unknown as PartRecord;

function scene(wall: 'dark' | 'neon' = 'dark'): { dir: string; state: SceneState } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-fx-'));
  const { zone, state } = testScene();
  // a plain wall right behind the effects, so what they add is measured against one colour: dark, or a Neon one that
  // is a finished colour like the sky
  zone.parts.push(wall === 'dark' ? part('box', at(0, 3, -1), [40, 20, 0.5], [30, 30, 34], 'SmoothPlastic') : part('box', at(0, 3, -1), [40, 20, 0.5], [40, 120, 200], 'Neon'));
  fs.mkdirSync(path.join(dir, 'zones'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'zones', `${zone.id}.json`), JSON.stringify(zone));
  fs.writeFileSync(path.join(dir, 'library.json'), '{}');
  return { dir, state: { ...state, labels: [] } };
}

const fx = (kind: string, instances: PartRecord[]) => ({ id: kind, kind, cf: instances[0].cf, age: 0, seed: 1, params: {}, instances }) as unknown as SceneState['fx'][number];

/** What a frame adds to the bare one, summed over RGB per pixel. */
function added(a: Uint8Array | Buffer, base: Uint8Array | Buffer, n: number): Float64Array {
  const d = new Float64Array(n);
  for (let i = 0; i < n; i++) d[i] = Math.abs(a[i * 4] - base[i * 4]) + Math.abs(a[i * 4 + 1] - base[i * 4 + 1]) + Math.abs(a[i * 4 + 2] - base[i * 4 + 2]);
  return d;
}

/** Disc of a hard ball in the difference image: centre and radius from the pixels it changes. */
function disc(d: Float64Array, w: number): { cx: number; cy: number; r: number } {
  let n = 0, sx = 0, sy = 0;
  d.forEach((v, i) => { if (v > 30) { n++; sx += i % w; sy += Math.floor(i / w); } });
  assert.ok(n > 200, `шар не виден: ${n} точек`);
  return { cx: sx / n, cy: sy / n, r: Math.sqrt(n / Math.PI) };
}

/** Mean of what the ball adds in the ring between r0 and r1 (fractions of the radius) against its middle (r < 0.3). */
function ringToCore(d: Float64Array, w: number, c: { cx: number; cy: number; r: number }, r0: number, r1: number): number {
  let ring = 0, nr = 0, core = 0, nc = 0;
  d.forEach((v, i) => {
    const q = Math.hypot((i % w) - c.cx, Math.floor(i / w) - c.cy) / c.r;
    if (q < 0.3) { core += v; nc++; } else if (q >= r0 && q < r1) { ring += v; nr++; }
  });
  return ring / nr / (core / nc);
}

test('dust, smoke and fire balls are soft puffs, the same ball of another effect stays a ball', { skip, timeout: 120000 }, async () => {
  const { dir, state } = scene();
  const r = await HeadlessRenderer.start({ library: dir, width: 270, height: 480 });
  try {
    const n = 270 * 480;
    const bare = await r.render(state);
    const puff = part('ball', at(-0.9, 3.4, 1), [1.6, 1.6, 1.6], [245, 244, 238], 'SmoothPlastic');
    const flame = part('ball', at(1.0, 3.4, 1), [1.6, 1.6, 1.6], [255, 150, 40], 'Neon');
    const hard = await r.render({ ...state, fx: [fx('baked', [puff]), fx('money', [flame])] });
    const soft = await r.render({ ...state, fx: [fx('smoke', [puff]), fx('fire', [flame])] });
    const again = await r.render({ ...state, fx: [fx('smoke', [puff]), fx('fire', [flame])] });
    assert.ok(Buffer.from(soft.rgba).equals(Buffer.from(again.rgba)), 'мягкие клубы рисуются одинаково при повторе');
    const dh = added(hard.rgba, bare.rgba, n), ds = added(soft.rgba, bare.rgba, n);
    // each ball alone: left half of the frame for the puff, right half for the flame
    const half = (d: Float64Array, left: boolean) => d.map((v, i) => ((i % 270) < 135) === left ? v : 0);
    for (const [name, left] of [['пыль', true], ['огонь', false]] as const) {
      const c = disc(half(dh, left), 270);
      const hardRing = ringToCore(half(dh, left), 270, c, 0.9, 0.98);
      const softRing = ringToCore(half(ds, left), 270, c, 0.9, 0.98);
      assert.ok(hardRing > 0.6, `${name}: твёрдый шар у края почти как в середине (${hardRing.toFixed(2)})`);
      assert.ok(softRing < 0.35, `${name}: мягкий клуб у края гаснет (${softRing.toFixed(2)} против ${hardRing.toFixed(2)} у шара)`);
      // and no hard outline: just outside the disc nothing is added
      assert.ok(ringToCore(half(ds, left), 270, c, 1.1, 1.4) < 0.05, `${name}: за краем клуба ничего нет`);
    }
  } finally { await r.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a transparent Neon part covers only what it is not transparent for', { skip, timeout: 120000 }, async () => {
  const { dir, state } = scene();
  const r = await HeadlessRenderer.start({ library: dir, width: 270, height: 480 });
  try {
    const n = 270 * 480;
    const bare = await r.render(state);
    const star = (t: number) => fx('sparks', [part('box', at(0, 3.4, 1), [1.6, 1.6, 0.2], [255, 244, 200], 'Neon', t)]);
    const whole = added((await r.render({ ...state, fx: [star(0)] })).rgba, bare.rgba, n);
    const half = added((await r.render({ ...state, fx: [star(0.5)] })).rgba, bare.rgba, n);
    const gone = added((await r.render({ ...state, fx: [star(0.95)] })).rgba, bare.rgba, n);
    let a = 0, b = 0, c = 0;
    whole.forEach((v, i) => { if (v > 60) { a += v; b += half[i]; c += gone[i]; } });
    assert.ok(a > 0, 'звезда не видна');
    assert.ok(Math.abs(b / a - 0.5) < 0.08, `прозрачность 0,5 даёт половину звезды: ${(b / a).toFixed(2)}`);
    assert.ok(c / a < 0.1, `прозрачность 0,95 почти не видна: ${(c / a).toFixed(2)}`);
  } finally { await r.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a puff over a finished colour (Neon, the sky) lays over it; a glass part in front of one still shows', { skip, timeout: 120000 }, async () => {
  const { dir, state } = scene('neon');
  const r = await HeadlessRenderer.start({ library: dir, width: 270, height: 480 });
  try {
    const n = 270 * 480, w = 270;
    const bare = await r.render(state);
    const puffAt = part('ball', at(0, 3.4, 1), [1.6, 1.6, 1.6], [245, 244, 238], 'SmoothPlastic');
    const hard = added((await r.render({ ...state, fx: [fx('baked', [puffAt])] })).rgba, bare.rgba, n);
    const c = disc(hard, w);
    const soft = added((await r.render({ ...state, fx: [fx('smoke', [puffAt])] })).rgba, bare.rgba, n);
    // at the outline the wall shows nearly as it is: no dark disc where the puff stood
    let edge = 0, ne = 0;
    soft.forEach((v, i) => { const q = Math.hypot((i % w) - c.cx, Math.floor(i / w) - c.cy) / c.r; if (q >= 0.9 && q < 1) { edge += v; ne++; } });
    assert.ok(edge / ne < 60, `край клуба на Neon почти не меняет стену: ${(edge / ne).toFixed(1)}`);
    // a transparent part that is not an effect keeps hiding the finished colour behind it, as before
    const glass = part('box', at(0, 3.4, 1), [1.6, 1.6, 0.2], [200, 220, 230], 'SmoothPlastic', 0.3);
    const g = added((await r.render({ ...state, props: [{ id: 'g', asset: 'part', cf: glass.cf, visible: true, part: glass } as unknown as SceneState['props'][number]] })).rgba, bare.rgba, n);
    assert.ok(g[Math.round(c.cy) * w + Math.round(c.cx)] > 60, 'стекло перед Neon видно');
  } finally { await r.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
