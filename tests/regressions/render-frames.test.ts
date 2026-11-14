// DEFECTS A12, B1, B2, B9 · own renderer side. A12: bills of a previous take hung by a face in Studio; the own renderer
// builds every frame from its state, so a state renders to the same bytes whatever was drawn before it (props and
// effects of the previous state leave nothing). B9: a fast frame inside one animation tick of three gave the previous
// picture again. B1, B2: frames are counted, not captured; an encoder that got fewer
// frames than written, or a frame of the wrong size, is an error.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SceneState } from '@sancho/assets/contract';
import { Encoder, countFrames } from '@sancho/render/node/encode';
import { HeadlessRenderer } from '@sancho/render/node/headless';
import { hasProgram } from '@sancho/platform';
import { testScene } from '@sancho/render/node/selftest';

const m = { chrome: hasProgram('chrome'), ffmpeg: hasProgram('ffmpeg') && hasProgram('ffprobe') };
if (process.env.SANCHO_ACCEPTANCE === '1' && (!m.chrome || !m.ffmpeg)) test('acceptance: Chrome and ffmpeg for the render checks', () => assert.fail('нет Chrome или ffmpeg'));
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];

test('a state renders to the same bytes after another state with props and effects', { skip: m.chrome ? false : 'нет Chrome', timeout: 120000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-leftovers-'));
  const { zone, state } = testScene();
  fs.mkdirSync(path.join(dir, 'zones'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'library.json'), '{}');
  fs.writeFileSync(path.join(dir, 'zones', `${zone.id}.json`), JSON.stringify(zone));
  // the busy take: a held bill (part prop) and a burst of neon cash (baked effect) in front of the camera
  const bill = { cls: 'Part', shape: 'box', size: [1, 0.05, 0.5], color: [80, 160, 70], material: 'SmoothPlastic', transparency: 0, reflectance: 0, castShadow: true };
  const busy: SceneState = {
    ...state, frame: 1,
    props: [{ id: 'bill', asset: 'part', cf: [0, 3.5, -2, ...I], visible: true, part: bill } as unknown as SceneState['props'][number]],
    fx: [{ id: 'cash1', kind: 'cash', cf: [0, 3, -3, ...I], age: 0.1, seed: 1, params: {}, instances: [{ ...bill, cf: [0.5, 3.2, -3, ...I], material: 'Neon', color: [120, 255, 120] }] } as unknown as SceneState['fx'][number]],
  };
  const r = await HeadlessRenderer.start({ library: dir, width: 270, height: 480 });
  try {
    // small frames take a few milliseconds: several fall inside one animation tick of three (DEFECTS B9)
    const clean = sha((await r.render(state)).rgba);
    for (let i = 0; i < 6; i++) {
      assert.notEqual(sha((await r.render(busy)).rgba), clean, `кадр ${i}: предмет и эффект видны`);
      assert.equal(sha((await r.render(state)).rgba), clean, `кадр ${i}: после кадра с предметом ничего не осталось`);
    }
  } finally { await r.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the encoder counts frames and refuses a frame of the wrong size', { skip: m.ffmpeg ? false : 'нет ffmpeg' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-frames-'));
  try {
    const enc = new Encoder({ out: path.join(dir, 'a.mp4'), width: 64, height: 64, fps: 30, hardware: false });
    const frame = new Uint8Array(64 * 64 * 4).fill(128);
    for (let i = 0; i < 7; i++) await enc.write(frame);
    await assert.rejects(enc.write(new Uint8Array(10)), /байт вместо/);
    const done = await enc.finish();
    assert.equal(done.frames, 7);
    assert.equal(countFrames(path.join(dir, 'a.mp4')), 7);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
