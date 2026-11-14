import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { decodePng, encodePng } from '../src/png.ts';
import { assetId, convertCamera, convertDump, type Dump } from '../src/studio-dump.ts';
import { maxDiff, type CFrame } from '../src/cframe.ts';
import { partCFrames } from '../src/r6.ts';
import { parseMesh } from '../src/roblox-mesh.ts';
import { studioResources } from '../src/platform.ts';

test('PNG: encode then decode gives the same pixels (RGB and RGBA)', () => {
  for (const ch of [3, 4] as const) {
    const w = 37, h = 19, data = new Uint8Array(w * h * ch);
    for (let i = 0; i < data.length; i++) data[i] = (i * 31 + (i >> 5)) & 0xff;
    const back = decodePng(encodePng({ width: w, height: h, channels: ch, data }));
    assert.equal(back.width, w); assert.equal(back.height, h); assert.equal(back.channels, ch);
    assert.deepEqual(back.data, data);
  }
});

test('PNG: encoding is deterministic', () => {
  const data = new Uint8Array(64 * 64 * 4).map((_, i) => (i * 7) & 0xff);
  const a = encodePng({ width: 64, height: 64, channels: 4, data }), b = encodePng({ width: 64, height: 64, channels: 4, data });
  assert.ok(a.equals(b));
});

test('asset ids normalise to rbxassetid://N', () => {
  assert.equal(assetId('http://www.roblox.com/asset/?id=9564266036'), 'rbxassetid://9564266036');
  assert.equal(assetId('rbxassetid://21439548'), 'rbxassetid://21439548');
  assert.equal(assetId(''), null);
});

test('camera: rolled landscape capture becomes the portrait camera', () => {
  // Studio camera rolled 90 degrees: right = world up, up = -X, looking along -Z
  const cf = [0, 5, 0, 0, -1, 0, 1, 0, 0, 0, 0, 1];
  const c = convertCamera({ cf, fov: 30, vp: [1600, 900] });
  // delivered up is world up, delivered right is +X, look stays -Z
  const near = (a: number[], b: number[]) => a.every((x, i) => Math.abs(x - b[i]) < 1e-9);
  assert.ok(near([c.cf[4], c.cf[7], c.cf[10]], [0, 1, 0]), 'up');
  assert.ok(near([c.cf[3], c.cf[6], c.cf[9]], [1, 0, 0]), 'right');
  assert.ok(near([c.cf[5], c.cf[8], c.cf[11]], [0, 0, 1]), 'back');
  const want = 2 * Math.atan(Math.tan(15 * Math.PI / 180) * 1600 / 900) * 180 / Math.PI;
  assert.ok(Math.abs(c.fovY - want) < 1e-9);
  const p = convertCamera({ cf, fov: 30, vp: [900, 1600] }, 'portrait');
  assert.equal(p.fovY, 30);
});

function syntheticDump(): Dump {
  const root: CFrame = [5, 3, -2, 0, 0, -1, 0, 1, 0, 1, 0, 0];
  const parts = partCFrames(root, { 'Right Shoulder': [0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 1, 0] });
  const body = Object.entries(parts).map(([k, v]) => ({
    path: `Workspace.ShotActors.Lund.${k}`, cls: 'Part', cf: [...v], size: k === 'Torso' ? [2, 2, 1] : k === 'Head' ? [2, 1, 1] : [1, 2, 1],
    color: [245, 205, 48], mat: 'Plastic', tr: 0, refl: 0, cast: true, char: 'Workspace.ShotActors.Lund',
    ...(k === 'Head' ? { special: { cls: 'SpecialMesh', type: 'Head', scale: [1.25, 1.25, 1.25], offset: [0, 0, 0] }, decals: [{ cls: 'Decal', face: 'Front', tex: 'rbxassetid://21439548', color: [255, 255, 255], tr: 0 }] } : {}),
  }));
  return {
    t: 2.5, shot: 4,
    camera: { cf: [0, 5, 10, 0, -1, 0, 1, 0, 0, 0, 0, 1], fov: 28, vp: [1081, 653] },
    lighting: { sun: [0, 1, 0], Brightness: 3, Ambient: [150, 140, 130], OutdoorAmbient: [170, 160, 145], effects: [
      { cls: 'BloomEffect', enabled: true, Intensity: 0.3, Size: 24, Threshold: 1.4 },
      { cls: 'ColorCorrectionEffect', name: 'SanchoGrade', enabled: true, Saturation: 0.3, Contrast: 0.2, Brightness: 0, TintColor: [255, 243, 224] },
      { cls: 'ColorCorrectionEffect', name: 'WH_Flash', enabled: false, Brightness: 0.4 },
    ] },
    chars: { 'Workspace.ShotActors.Lund': { shirt: 'http://www.roblox.com/asset/?id=18623419404', pants: 'http://www.roblox.com/asset/?id=9564266036', shirtColor: [255, 255, 255], pantsColor: [255, 255, 255] } },
    parts: [
      ...body,
      { path: 'Workspace.ShotFX.Tag_Lund', cls: 'Part', cf: [5, 6, -2, 1, 0, 0, 0, 1, 0, 0, 0, 1], size: [2.25, 0.6, 0.08], color: [250, 244, 222], mat: 'SmoothPlastic', tr: 0, refl: 0, cast: false,
        gui: [{ face: 'Front', text: '$200,000', fg: [28, 26, 24], bg: [250, 244, 222], font: 'GothamBlack', stroke: [9, [40, 32, 26]], ppu: 132, light: 0 }] },
      { path: 'Workspace.ShotFX.Cash', cls: 'Part', cf: [5, 5, -2, 1, 0, 0, 0, 1, 0, 0, 0, 1], size: [0.7, 0.03, 0.34], color: [104, 178, 96], mat: 'SmoothPlastic', tr: 0, refl: 0, cast: false },
      { path: 'Workspace.City.House.Wall', cls: 'Part', shape: 'Block', cf: [0, 5, -20, 1, 0, 0, 0, 1, 0, 0, 0, 1], size: [10, 10, 1], color: [150, 30, 30], mat: 'Brick', tr: 0, refl: 0, cast: true },
      { path: 'Workspace.City.House.Union', cls: 'UnionOperation', cf: [0, 5, -25, 1, 0, 0, 0, 1, 0, 0, 0, 1], size: [2, 18, 0.7], color: [200, 200, 200], mat: 'Plastic', tr: 0, refl: 0, cast: true },
    ],
  };
}

test('dump: actors, labels, effects and zone parts are split and the pose survives', () => {
  const d = syntheticDump();
  const c = convertDump(d, { zone: 'test-zone', place: 'x.rbxl', characters: { Lund: 'dad' } });
  assert.equal(c.state.actors.length, 1);
  const a = c.state.actors[0];
  assert.equal(a.character, 'dad');
  assert.equal(a.face, 'rbxassetid://21439548');
  const again = partCFrames(a.root, a.joints, a.scale);
  for (const p of d.parts.filter((x) => x.char)) {
    const k = p.path.split('.').pop() as keyof typeof again;
    assert.ok(maxDiff(again[k], p.cf as unknown as CFrame) < 1e-6, k);
  }
  assert.equal(c.state.labels.length, 1);
  assert.equal(c.state.labels[0].text, '$200,000');
  assert.equal(c.state.labels[0].style.lit, false);
  assert.equal(c.state.fx.length, 1);
  assert.equal(c.state.fx[0].kind, 'money');
  assert.equal(c.zone.parts.length, 2);
  assert.ok(c.zone.parts.find((p) => p.cls === 'UnionOperation')?.approx);
  assert.equal(c.state.light.colorCorrection.length, 1, 'only the enabled grade, not the flash');
  assert.equal(c.state.light.bloom?.threshold, 1.4);
  const outfit = c.characters[0].outfits['1'];
  assert.equal(outfit.shirt?.image, 'rbxassetid://18623419404');
  assert.ok(c.images.includes('rbxassetid://9564266036'));
});

test('mesh: classic head from Studio content parses to 1.2 studs', { skip: !studioResources() || !fs.existsSync(`${studioResources()}/content/avatar/heads/head.mesh`) }, async () => {
  const m = await parseMesh(fs.readFileSync(`${studioResources()}/content/avatar/heads/head.mesh`));
  assert.equal(m.version, '2.00');
  assert.ok(Math.abs(m.max[1] - m.min[1] - 1.2) < 0.01);
  assert.equal(m.indices.length % 3, 0);
});

test('mesh: synthetic version 2.00 file', async () => {
  const head = Buffer.from('version 2.00\n', 'latin1');
  const hdr = Buffer.alloc(12);
  hdr.writeUInt16LE(12, 0); hdr.writeUInt8(36, 2); hdr.writeUInt8(12, 3); hdr.writeUInt32LE(3, 4); hdr.writeUInt32LE(1, 8);
  const verts = Buffer.alloc(3 * 36);
  [[0, 0, 0], [1, 0, 0], [0, 2, 0]].forEach((p, i) => { verts.writeFloatLE(p[0], i * 36); verts.writeFloatLE(p[1], i * 36 + 4); verts.writeFloatLE(p[2], i * 36 + 8); });
  const faces = Buffer.alloc(12); faces.writeUInt32LE(0, 0); faces.writeUInt32LE(1, 4); faces.writeUInt32LE(2, 8);
  const m = await parseMesh(Buffer.concat([head, hdr, verts, faces]));
  assert.deepEqual([...m.indices], [0, 1, 2]);
  assert.deepEqual(m.max, [1, 2, 0]);
});

test('mesh: text version 1.01', async () => {
  const body = 'version 1.01\n1\n[0,0,0][0,0,1][0,0,0][1,0,0][0,0,1][1,0,0][0,2,0][0,0,1][0,1,0]';
  const m = await parseMesh(Buffer.from(body, 'latin1'));
  assert.deepEqual([...m.indices], [0, 1, 2]);
  assert.deepEqual(m.max, [1, 2, 0]);
  // version 1 texture v grows upwards; stored v down like 2.00 and later (Leo's beanie mapped hair onto the cap)
  assert.deepEqual([...m.uvs!], [0, 1, 1, 1, 0, 0]);
});
