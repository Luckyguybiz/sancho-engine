// What frames ask of the library, without a render: a face is found as the page finds it (the character's own, the
// warehouse table, an asset id) and must have its picture; an unknown character, outfit, face or prop is named with
// the shots that ask for it (the build of granny-loud 13-27 stopped on face max/shock, 15 Nov).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SceneState } from '@sancho/schema';
import { encodePng } from '@sancho/assets/png';
import { assetNeeds } from '@sancho/backend-own/plan-assets';

test('asset needs of states: found as the page finds them, gaps named with their shots', () => {
  const lib = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-needs-'));
  try {
    const w = (p: string, v: unknown) => { fs.mkdirSync(path.dirname(path.join(lib, p)), { recursive: true }); fs.writeFileSync(path.join(lib, p), typeof v === 'string' ? v : JSON.stringify(v)); };
    w('characters/max.json', { id: 'max', faces: { calm: 'rbxassetid://1', horror: 'rbxassetid://2' }, outfits: { '1': {} } });
    w('faces.json', { roar: 'rbxassetid://3', lost: 'rbxassetid://9' });
    for (const n of [1, 2, 3, 77]) w(`images/${n}.png`, 'png');
    w('props/backpack.json', { parts: [] });
    const actor = (character: string, outfit: string, face: string) => ({ id: 'A', character, outfit, face, visible: true, scale: 1, root: [], joints: {} });
    const st = (shot: string, actors: unknown[], props: unknown[] = []) => ({ shot, actors, props }) as unknown as SceneState;
    const ok = assetNeeds([st('1', [actor('max', '1', 'calm'), actor('max', '1', 'roar'), actor('max', '1', '77')], [{ asset: 'wh:backpack' }, { asset: 'part' }])], lib);
    assert.deepEqual(ok.missing, {});
    assert.deepEqual(ok.props, ['wh:backpack']);
    const bad = assetNeeds([
      st('2', [actor('max', '1', 'shock'), actor('max', '3', 'calm'), actor('ghost', '1', 'calm')], [{ asset: 'wh:piano' }]),
      st('3', [actor('max', '1', 'shock'), actor('max', '1', 'lost')]),
    ], lib);
    assert.deepEqual(bad.missing, {
      'картинка лица max/lost (rbxassetid://9)': ['3'], 'лицо max/shock': ['2', '3'], 'наряд max/3': ['2'], 'персонаж ghost': ['2'], 'предмет wh:piano': ['2'],
    });
  } finally { fs.rmSync(lib, { recursive: true, force: true }); }
});

test('closed eyes need a face with a pair of eyes: sunglasses are named, open eyes ask nothing', () => {
  const lib = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-needs-eyes-'));
  try {
    const w = (p: string, v: unknown) => { fs.mkdirSync(path.dirname(path.join(lib, p)), { recursive: true }); fs.writeFileSync(path.join(lib, p), Buffer.isBuffer(v) ? v : JSON.stringify(v)); };
    const face = (blobs: number[][]) => {
      const data = new Uint8Array(100 * 100 * 4);
      for (const [x0, y0, x1, y1] of blobs) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data[(y * 100 + x) * 4 + 3] = 255;
      return encodePng({ width: 100, height: 100, channels: 4, data });
    };
    w('images/1.png', face([[28, 38, 40, 50], [60, 38, 72, 50], [35, 70, 65, 78]]));
    w('images/2.png', face([[20, 36, 80, 50], [35, 70, 65, 78]]));
    w('characters/max.json', { id: 'max', faces: { calm: 'rbxassetid://1', pride: 'rbxassetid://2' }, outfits: { '1': {} } });
    const st = (shot: string, f: string, eyes?: number) => ({ shot, props: [], actors: [{ id: 'A', character: 'max', outfit: '1', face: f, ...(eyes ? { eyes } : {}), visible: true, scale: 1, root: [], joints: {} }] }) as unknown as SceneState;
    assert.deepEqual(assetNeeds([st('1', 'calm', 1), st('2', 'pride'), st('3', 'calm', 0.5)], lib).missing, {});
    assert.deepEqual(Object.keys(assetNeeds([st('4', 'pride', 1), st('5', 'pride', 0.25)], lib).missing), ['глаза лица max/pride: у этого лица нет пары глаз, веки рисовать не на чем']);
  } finally { fs.rmSync(lib, { recursive: true, force: true }); }
});
