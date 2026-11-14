import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { CharacterAsset, SceneState } from '@sancho/assets/contract';
import { boxesFromIds } from '../src/node/boxes.ts';
import { HeadlessRenderer } from '../src/node/headless.ts';
import { machineInfo } from '../src/node/platform.ts';
import { testScene } from '../src/node/selftest.ts';

test('boxes: head with its hat, bare head, body, labels from an ID buffer', () => {
  const W = 10, H = 10, ids = new Uint32Array(W * H);
  const legend = ['', 'actor:Max', 'actor:Max/body', 'actor:Max/head', 'actor:Max/hat', 'label:tag', 'prop:p1'];
  const fill = (k: number, x0: number, y0: number, x1: number, y1: number) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) ids[y * W + x] = k; };
  fill(2, 3, 5, 6, 9); fill(3, 4, 3, 5, 4); fill(4, 3, 1, 6, 2); fill(5, 0, 0, 1, 0);
  const b = boxesFromIds(ids, W, H, legend);
  assert.deepEqual(b.actors.Max.headBare, { x0: 0.4, y0: 0.3, x1: 0.6, y1: 0.5, pixels: 4 });
  assert.deepEqual(b.actors.Max.head, { x0: 0.3, y0: 0.1, x1: 0.7, y1: 0.5, pixels: 12 });
  assert.equal(b.actors.Max.body!.y1, 1);
  assert.deepEqual(b.labels.tag, { x0: 0, y0: 0, x1: 0.2, y1: 0.1, pixels: 2 });
  assert.deepEqual(b.props, {}, 'предмет без пикселей не попадает в рамки');
});

const skip = machineInfo().chrome ? false : 'нет Chrome';
test('boxes: the ID buffer of a real frame has exact colours, an actor and its price tag', { skip, timeout: 120000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-ids-'));
  const { zone, state } = testScene();
  fs.mkdirSync(path.join(dir, 'zones'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'characters'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'library.json'), '{}');
  fs.writeFileSync(path.join(dir, 'zones', `${zone.id}.json`), JSON.stringify(zone));
  const body = [163, 162, 165] as [number, number, number];
  const hero: CharacterAsset = {
    id: 'hero', name: 'hero', rig: 'R6', defaultFace: 'calm', faces: {}, outfits: { '1': { id: '1', accessories: [] } as unknown as CharacterAsset['outfits'][string] },
    head: { kind: 'classic', scale: [1.25, 1.25, 1.25] }, bodyColors: { Head: body, Torso: body, 'Left Arm': body, 'Right Arm': body, 'Left Leg': body, 'Right Leg': body },
  };
  fs.writeFileSync(path.join(dir, 'characters', 'hero.json'), JSON.stringify(hero));
  const s: SceneState = { ...state, actors: [{ id: 'Hero', character: 'hero', outfit: '1', face: 'calm', scale: 1, visible: true, joints: {}, root: [0, 3, -4, -1, 0, 0, 0, 1, 0, 0, 0, -1] as unknown as SceneState['actors'][number]['root'] }] };
  const r = await HeadlessRenderer.start({ library: dir, width: 270, height: 480, mode: 'preview' });
  try {
    const ids = await r.renderIds(s); // throws on a colour outside the legend
    assert.ok(ids.legend.includes('actor:Hero/head') && ids.legend.includes('label:tag'));
    const b = await r.renderBoxes(s);
    const a = b.actors.Hero;
    assert.ok(a?.headBare && a.head && a.body, JSON.stringify(b));
    assert.ok(a.head.y0 <= a.headBare.y0 && a.body.y1 >= a.head.y1, 'голова внутри тела');
    assert.ok(b.labels.tag && b.labels.tag.y1 <= a.headBare.y0 + 0.05, 'ценник над головой');
    // the ID pass leaves the picture as it was
    const f1 = await r.render(s), f2 = await r.render(s);
    assert.deepEqual(f1.rgba, f2.rgba);
  } finally { await r.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
