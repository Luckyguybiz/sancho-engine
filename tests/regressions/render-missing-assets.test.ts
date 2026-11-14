// DEFECTS A4, A5, D4 · audit К4: the own renderer never draws a missing asset as something else in a final render. A small
// library with a missing mesh, a union without its geometry, a character without its head mesh and an unknown
// emotion: the final render stops with 4.2 and names each gap; an explicit preview draws them and marks the frame.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CharacterAsset, PartRecord, SceneState, ZoneChunk } from '@sancho/assets/contract';
import { HeadlessRenderer, MissingAssetsError } from '@sancho/render/node/headless';
import { machineInfo } from '@sancho/render/node/platform';
import { testScene } from '@sancho/render/node/selftest';

const haveChrome = !!machineInfo().chrome;
if (!haveChrome && process.env.SANCHO_ACCEPTANCE === '1') test('acceptance: Chrome for the render checks', () => assert.fail('нет Chrome'));
const skip = haveChrome ? false : 'нет Chrome';

const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
function library(): { dir: string; state: SceneState } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-missing-'));
  const { zone, state } = testScene();
  const extra: PartRecord[] = [
    { cls: 'MeshPart', shape: 'mesh', cf: [3, 1, -4, ...I] as unknown as PartRecord['cf'], size: [1, 1, 1], color: [200, 200, 200], material: 'Plastic', transparency: 0, reflectance: 0, castShadow: true, mesh: { id: 'rbxassetid://1', scale: [1, 1, 1], offset: [0, 0, 0] }, path: 'Workspace.T.Lost' },
    { cls: 'UnionOperation', shape: 'box', cf: [-3, 1, -4, ...I] as unknown as PartRecord['cf'], size: [2, 2, 2], color: [120, 80, 40], material: 'Wood', transparency: 0, reflectance: 0, castShadow: true, approx: 'union', mesh: { id: 'union:Workspace.T.Bench', scale: [1, 1, 1], offset: [0, 0, 0] }, path: 'Workspace.T.Bench' },
    // an approximation accepted by name with its reason is drawn and is not a gap
    { cls: 'UnionOperation', shape: 'box', cf: [-1, 1, -6, ...I] as unknown as PartRecord['cf'], size: [0.4, 0.2, 0.55], color: [160, 160, 160], material: 'Metal', transparency: 0, reflectance: 0, castShadow: true, approx: 'accepted: звено цепи качелей', path: 'Workspace.T.Link' },
  ];
  const z: ZoneChunk = { ...zone, parts: [...zone.parts, ...extra] };
  fs.mkdirSync(path.join(dir, 'zones'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'characters'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'library.json'), '{}');
  fs.writeFileSync(path.join(dir, 'zones', `${z.id}.json`), JSON.stringify(z));
  const body = [163, 162, 165] as [number, number, number];
  const hero: CharacterAsset = {
    id: 'hero', name: 'hero', rig: 'R6', defaultFace: 'calm', faces: {}, outfits: { '1': { id: '1', accessories: [] } as unknown as CharacterAsset['outfits'][string] },
    head: { kind: 'classic', scale: [1.25, 1.25, 1.25] },
    bodyColors: { Head: body, Torso: body, 'Left Arm': body, 'Right Arm': body, 'Left Leg': body, 'Right Leg': body },
  };
  fs.writeFileSync(path.join(dir, 'characters', 'hero.json'), JSON.stringify(hero));
  const s: SceneState = {
    ...state,
    actors: [
      { id: 'Hero', character: 'hero', outfit: '1', face: 'fear', scale: 1, visible: true, joints: {}, root: [0, 3, -5, -1, 0, 0, 0, 1, 0, 0, 0, -1] as unknown as SceneState['actors'][number]['root'] },
      { id: 'Ghost', character: 'ghost', outfit: '1', face: 'calm', scale: 1, visible: true, joints: {}, root: [0, 3, -5, -1, 0, 0, 0, 1, 0, 0, 0, -1] as unknown as SceneState['actors'][number]['root'] },
    ],
  };
  return { dir, state: s };
}

test('a final frame that lacks assets stops with 4.2 and names every gap', { skip, timeout: 120000 }, async () => {
  const { dir, state } = library();
  const r = await HeadlessRenderer.start({ library: dir, width: 270, height: 480 });
  try {
    await assert.rejects(r.render(state), (e: unknown) => {
      assert.ok(e instanceof MissingAssetsError, String(e));
      assert.match(e.message, /^4\.2: /);
      for (const k of ['mesh rbxassetid://1', 'union Workspace.T.Bench', 'mesh rbxasset://avatar/heads/head.mesh', 'face hero/fear', 'character ghost']) assert.ok(e.missing.includes(k), `нет ${k} в ${e.missing.join(', ')}`);
      assert.ok(!e.missing.some((m) => m.includes('T.Link')), 'принятое приближение не пропуск');
      return true;
    });
    // an accepted gap is named exactly; the others still stop the frame
    const r2 = await HeadlessRenderer.start({ library: dir, width: 270, height: 480, accept: ['mesh rbxassetid://1'] });
    try { await assert.rejects(r2.render(state), MissingAssetsError); } finally { await r2.close(); }
  } finally { await r.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a preview draws the gaps and marks the frame along the bottom', { skip, timeout: 120000 }, async () => {
  const { dir, state } = library();
  const r = await HeadlessRenderer.start({ library: dir, width: 270, height: 480, mode: 'preview' });
  try {
    const f = await r.render(state);
    assert.ok(f.missing.length >= 4, f.missing.join(', '));
    // the mark: a dark band with yellow text in the bottom rows
    const row = f.height - 6, w = f.width;
    let dark = 0, yellow = 0;
    for (let x = 0; x < w; x++) {
      const i = (row * w + x) * 4, [R, G, B] = [f.rgba[i], f.rgba[i + 1], f.rgba[i + 2]];
      if (R < 40 && G < 40 && B < 40) dark++;
      if (R > 200 && G > 170 && B < 80) yellow++;
    }
    assert.ok(dark > w / 2, `тёмная полоса пометки: ${dark} из ${w}`);
    let text = 0;
    const band = Math.max(24, Math.round(f.height * 0.03));
    for (let y = f.height - band; y < f.height; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; if (f.rgba[i] > 200 && f.rgba[i + 1] > 170 && f.rgba[i + 2] < 80) text++; }
    assert.ok(text > 20 || yellow > 0, 'жёлтый текст пометки');
  } finally { await r.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a state with nothing missing renders in final mode', { skip, timeout: 120000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-complete-'));
  const { zone, state } = testScene();
  fs.mkdirSync(path.join(dir, 'zones'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'library.json'), '{}');
  fs.writeFileSync(path.join(dir, 'zones', `${zone.id}.json`), JSON.stringify(zone));
  const r = await HeadlessRenderer.start({ library: dir, width: 270, height: 480 });
  try { const f = await r.render(state); assert.deepEqual(f.missing, []); } finally { await r.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
