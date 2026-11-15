// DEFECTS B20 · a face, a decal or a textured mesh took about half of the light of the part it lies on: the sky-keeping
// blend of transparent parts zeroed their light. A face picture of exactly the head's colour must be invisible on it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CharacterAsset, SceneState } from '@sancho/schema';
import { hasProgram } from '@sancho/platform';
import { encodePng } from '@sancho/assets/png';
import { libraryDir } from '@sancho/assets/library-dir';
import { HeadlessRenderer } from '@sancho/render/node/headless';
import { faceState } from '@sancho/render/node/preview-cast';

const src = (() => { try { const d = libraryDir(); return fs.existsSync(path.join(d, 'characters', 'grandpa.json')) ? d : null; } catch { return null; } })();
const why = !src ? 'нет библиотеки по замку' : !hasProgram('chrome') ? 'нет Chrome' : '';
if (why && process.env.SANCHO_ACCEPTANCE === '1') test('acceptance: library and Chrome for the decal light', () => assert.fail(why));

test('a face decal of the head colour is lit like the head; a white one comes out white', { skip: why || false, timeout: 180000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-decal-'));
  try {
    const c = JSON.parse(fs.readFileSync(path.join(src!, 'characters', 'grandpa.json'), 'utf8')) as CharacterAsset;
    const faceFile = `images/${c.faces.calm.replace(/^\D+/, '')}.png`;
    const light = JSON.parse(fs.readFileSync(path.join(src!, 'lighting', 'hub-v003.json'), 'utf8')) as SceneState['light'];
    const lib = path.join(dir, 'lib');
    // the library by hard links, the face picture written anew (never through a link)
    const walk = (rel: string) => { for (const e of fs.readdirSync(path.join(src!, rel), { withFileTypes: true })) { const r = path.join(rel, e.name); if (e.isDirectory()) { fs.mkdirSync(path.join(lib, r), { recursive: true }); walk(r); } else if (r !== faceFile) fs.linkSync(path.join(src!, r), path.join(lib, r)); } };
    fs.mkdirSync(lib, { recursive: true }); walk('');
    const solid = (rgba: number[]) => { const d = new Uint8Array(64 * 64 * 4); for (let i = 0; i < 64 * 64; i++) d.set(rgba, i * 4); return encodePng({ width: 64, height: 64, channels: 4, data: d }); };
    const at = async (png: Buffer) => {
      fs.writeFileSync(path.join(lib, faceFile), png);
      const r = await HeadlessRenderer.start({ library: lib, width: 240, height: 240, mode: 'preview' });
      try { const f = await r.render(faceState(c, light, 'calm')); const i = (Math.round(240 * 0.42) * 240 + 120) * 4; return [f.rgba[i], f.rgba[i + 1], f.rgba[i + 2]]; } finally { await r.close(); }
    };
    const s = c.bodyColors.Head;
    const head = await at(solid([0, 0, 0, 0])), skin = await at(solid([s[0], s[1], s[2], 255])), white = await at(solid([255, 255, 255, 255]));
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(skin[k] - head[k]) <= 3, `наклейка цвета кожи ${skin} против головы ${head}`);
    assert.ok(Math.min(...white) > 190, `белая наклейка ${white}`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
