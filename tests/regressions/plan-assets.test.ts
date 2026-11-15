// What frames ask of the library, without a render: a face is found as the page finds it (the character's own, the
// warehouse table, an asset id) and must have its picture; an unknown character, outfit, face or prop is named with
// the shots that ask for it (the build of granny-loud 13-27 stopped on face max/shock, 15 Nov).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SceneState } from '@sancho/schema';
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
