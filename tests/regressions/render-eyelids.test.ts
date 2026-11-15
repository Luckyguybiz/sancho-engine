// Eyelids in the frame (ADR 0008, eyes): closed eyes change only the eye area of the face, the lids take the place of
// the dark eyes, the same state draws the same bytes, and a face without a pair of eyes is a gap, not a silent miss.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { CharacterAsset, SceneState } from '@sancho/schema';
import { hasProgram } from '@sancho/platform';
import { libraryDir } from '@sancho/assets/library-dir';
import { HeadlessRenderer } from '@sancho/render/node/headless';
import { faceState } from '@sancho/render/node/preview-cast';

const lib = (() => { try { const d = libraryDir(); return fs.existsSync(path.join(d, 'characters', 'grandpa.json')) ? d : null; } catch { return null; } })();
const why = !lib ? 'нет библиотеки по замку' : !hasProgram('chrome') ? 'нет Chrome' : '';
if (why && process.env.SANCHO_ACCEPTANCE === '1') test('acceptance: library and Chrome for the eyelids', () => assert.fail(why));

test('closed eyes: lids over the eyes and nothing else, the same bytes again, no eyes is a gap', { skip: why || false, timeout: 180000 }, async () => {
  const light = JSON.parse(fs.readFileSync(path.join(lib!, 'lighting', 'hub-v003.json'), 'utf8')) as SceneState['light'];
  const c = JSON.parse(fs.readFileSync(path.join(lib!, 'characters', 'grandpa.json'), 'utf8')) as CharacterAsset;
  const state = (face: string, eyes?: number): SceneState => { const s = faceState(c, light, face); return { ...s, actors: s.actors.map((a) => ({ ...a, ...(eyes ? { eyes } : {}) })) }; };
  const W = 360, H = 360;
  const r = await HeadlessRenderer.start({ library: lib!, width: W, height: H, mode: 'preview' });
  try {
    const open = await r.render(state('calm')), closed = await r.render(state('calm', 1)), half = await r.render(state('calm', 0.5));
    assert.deepEqual([open.missing, closed.missing], [[], []]);
    const changed = (a: Uint8Array, b: Uint8Array) => {
      let n = 0, x0 = W, y0 = H, x1 = 0, y1 = 0;
      for (let i = 0; i < W * H; i++) {
        if (Math.abs(a[i * 4] - b[i * 4]) + Math.abs(a[i * 4 + 1] - b[i * 4 + 1]) + Math.abs(a[i * 4 + 2] - b[i * 4 + 2]) < 24) continue;
        n++; const x = i % W, y = (i - x) / W;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      return { n, x0, y0, x1, y1 };
    };
    const d = changed(open.rgba, closed.rgba);
    assert.ok(d.n > 60 && d.n < W * H * 0.08, `изменилось пикселей ${d.n}`);
    assert.ok(d.x0 > W * 0.15 && d.x1 < W * 0.85 && d.y0 > H * 0.15 && d.y1 < H * 0.75, `изменения только у глаз: ${JSON.stringify(d)}`);
    // the dark eyes give way to lids in the skin colour: far fewer dark pixels in that area, the lash line stays
    const dark = (px: Uint8Array) => { let n = 0; for (let y = d.y0; y <= d.y1; y++) for (let x = d.x0; x <= d.x1; x++) { const i = (y * W + x) * 4; if (px[i] + px[i + 1] + px[i + 2] < 180) n++; } return n; };
    assert.ok(dark(closed.rgba) > 0 && dark(closed.rgba) < dark(open.rgba) * 0.6, `тёмных пикселей у глаз: открыты ${dark(open.rgba)}, закрыты ${dark(closed.rgba)}`);
    const h = changed(open.rgba, half.rgba);
    assert.ok(h.n > 20 && h.n < d.n * 1.2, `полузакрытые: ${h.n}`);
    const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
    assert.equal(sha((await r.render(state('calm', 1))).rgba), sha(closed.rgba), 'тот же кадр, те же байты');
    assert.equal(sha((await r.render(state('calm'))).rgba), sha(open.rgba), 'глаза открылись обратно');
    // sunglasses have no eyes to close: named as a gap (a final render stops on it)
    const shades = await r.render(state('pride', 1));
    assert.ok(shades.missing.includes('eyes grandpa/pride'), `пропуски: ${shades.missing.join(', ')}`);
  } finally { await r.close(); }
});
