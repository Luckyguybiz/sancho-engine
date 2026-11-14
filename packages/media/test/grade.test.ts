// Grade fitting (port of grade.py): the neutral grade changes nothing, saturation 0 is grey, the LUT carries the grade,
// a fit reaches a reachable target, contrast and saturation keep the hue of skin and sky.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GRADE_DEFAULT, gradeColor, gradeFrame, gradeLut, cubeText, fitGrade, lookNumbers, hueOf, scurve } from '../src/grade.ts';
import { parseCube, applyLut } from '../src/lut.ts';

test('the neutral grade (no vibrance) is the identity; saturation 0 gives grey; the S-curve keeps 0 and 1', () => {
  const t = new Float64Array(3);
  for (const c of [[0, 0, 0], [1, 1, 1], [0.2, 0.5, 0.9], [0.9, 0.1, 0.3]]) {
    gradeColor(c[0], c[1], c[2], { ...GRADE_DEFAULT, vib_boost: 1 }, t);
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(t[k] - c[k]) < 1e-9);
  }
  gradeColor(0.9, 0.2, 0.1, { ...GRADE_DEFAULT, sat: 0, vib_boost: 1 }, t);
  assert.ok(Math.abs(t[0] - t[1]) < 1e-9 && Math.abs(t[1] - t[2]) < 1e-9);
  for (const k of [-0.6, 0.4]) { assert.ok(Math.abs(scurve(0, k, 0.45)) < 1e-9); assert.ok(Math.abs(scurve(1, k, 0.45) - 1) < 1e-9); }
  assert.ok(scurve(0.8, 0.5, 0.45) > 0.8 && scurve(0.8, -0.5, 0.45) < 0.8);
});

test('the LUT carries the grade (tetrahedral on 33 points within 1/255) and survives the .cube text', () => {
  const P = { ...GRADE_DEFAULT, sat: 0.85, contrast: -0.2, gamma: 1.05 };
  const L = parseCube(cubeText(gradeLut(P, 33), 'test'));
  const t = new Float64Array(3);
  let worst = 0;
  for (const c of [[0.12, 0.5, 0.33], [0.9, 0.8, 0.2], [0.3, 0.55, 0.95], [0.5, 0.5, 0.5]]) {
    gradeColor(c[0], c[1], c[2], P, t);
    const l = applyLut(L, c[0], c[1], c[2]);
    for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(l[k] - t[k]));
  }
  assert.ok(worst < 1 / 255, `LUT error ${worst}`);
});

test('a fit brings saturation and contrast to a target, and the hue of skin and sky stays', () => {
  // a colourful, contrasty frame: yellow skin, blue sky, dark ground
  const frame = (w: number, h: number) => { const f = new Uint8Array(w * h * 3); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 3; const c = y < h / 3 ? [70, 150, 240] : y < (2 * h) / 3 ? (x < w / 2 ? [245, 205, 40] : [200, 60, 50]) : [40, 45, 35]; f.set(c, o); } return f; };
  const frames = [{ small: frame(54, 96), big: frame(108, 192) }];
  const before = lookNumbers(frames, null);
  const target = { saturation: before.saturation * 0.85, contrast: before.contrast * 0.9, luma_p50: before.luma_p50 };
  const r = fitGrade(frames, target);
  assert.ok(Math.abs(r.after.saturation - target.saturation) / target.saturation < 0.03, JSON.stringify(r.after));
  assert.ok(Math.abs(r.after.contrast - target.contrast) / target.contrast < 0.05, JSON.stringify(r.after));
  const g = gradeFrame(frames[0].big, r.params);
  const skin = (r_: number, g_: number, b_: number) => r_ > 0.6 && g_ > 0.5 && b_ < 0.4, sky = (r_: number, g_: number, b_: number) => b_ > 0.5 && b_ > r_ + 0.15;
  const dh = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
  assert.ok(dh(hueOf(frames[0].big, skin).hue, hueOf(g, skin).hue) < 3, 'skin hue');
  assert.ok(dh(hueOf(frames[0].big, sky).hue, hueOf(g, sky).hue) < 3, 'sky hue');
});

test('with the gamma on luma no hue moves: skin and sky keep their hue under gamma, contrast and saturation', () => {
  const t = new Float64Array(3);
  const hue = (r: number, g: number, b: number) => { const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return ((h * 60) + 360) % 360; };
  for (const c of [[0.9, 0.62, 0.18], [0.3, 0.55, 0.95], [0.75, 0.4, 0.3]]) {
    const per = gradeColor(c[0], c[1], c[2], { ...GRADE_DEFAULT, gamma: 0.85, contrast: -0.45, sat: 0.89 }, new Float64Array(3));
    const luma = gradeColor(c[0], c[1], c[2], { ...GRADE_DEFAULT, gamma: 0.85, contrast: -0.45, sat: 0.89, luma_gamma: 1 }, t);
    assert.ok(Math.abs(hue(luma[0], luma[1], luma[2]) - hue(c[0], c[1], c[2])) < 0.01, `hue ${c}`);
    assert.ok(Math.abs(hue(per[0], per[1], per[2]) - hue(c[0], c[1], c[2])) > 0.3, 'the per-channel gamma of grade.py does move it');
  }
});

test('muting saturated blue and red-orange: their saturation drops, their hue stays, yellow skin and green keep theirs', () => {
  const hue = (c: Float64Array | number[]) => { const [r, g, b] = c; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return ((h * 60) + 360) % 360; };
  const sat = (c: Float64Array | number[]) => { const mx = Math.max(...c), mn = Math.min(...c); return (mx - mn) / mx; };
  const P = { ...GRADE_DEFAULT, vib_boost: 1, luma_gamma: 1, blue_mute: 0.6, red_mute: 0.6 };
  const N = { ...P, blue_mute: 0, red_mute: 0 };
  for (const [name, c, muted] of [['sky', [0.2, 0.45, 0.95], true], ['orange shirt', [0.95, 0.35, 0.1], true], ['skin', [0.95, 0.82, 0.15], false], ['grass', [0.25, 0.75, 0.2], false]] as const) {
    const a = gradeColor(c[0], c[1], c[2], N, new Float64Array(3)), b = gradeColor(c[0], c[1], c[2], P, new Float64Array(3));
    assert.ok(Math.abs(hue(b) - hue(c as unknown as number[])) < 0.05, `${name} hue`);
    if (muted) assert.ok(sat(b) < sat(a) - 0.1, `${name} muted ${sat(a)} -> ${sat(b)}`);
    else assert.ok(Math.abs(sat(b) - sat(a)) < 0.02, `${name} kept ${sat(a)} -> ${sat(b)}`);
  }
});
