// Fit a look (3D LUT) for our frames against a reference video on own code (replaces tools/finish/color/grade.py fit and
// lut): refkit saturation, contrast and median luma of our stills against the whole reference, the caption band rows
// left out of both (our stills have no captions, the reference has); white balance untouched, so skin and sky keep
// their hue (checked and reported). Writes NAME.cube, NAME.json (fit report, sha256) and NAME-sheet.jpg (before and
// after on the chosen stills).
//
//   node packages/media/tools/fit-look.ts --stills DIR --ref REF.mp4 --out-dir DIR --name own-look
//     [--pick "own-20.png:город,own-173.png:площадка,..."] [--prefix own-]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { decodePng } from '@sancho/assets/png';
import { fitGrade, gradeLut, cubeText, lookNumbers, gradeFrame, hueOf, type LookSample, type GradeParams } from '../src/grade.ts';
import { parseCube, gradeRgb } from '../src/lut.ts';
import { streamFrames, mediaTools, CAPTION_FONT, loadFont, drawText, rect, writeJpeg, type Rgb } from '../src/index.ts';

const argv = process.argv.slice(2);
const opt = (k: string, d?: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const need = (k: string) => { const v = opt(k); if (!v) throw new Error(`нужен --${k}`); return v; };
const stillsDir = path.resolve(need('stills')), ref = path.resolve(need('ref')), outDir = path.resolve(need('out-dir')), name = opt('name', 'own-look')!;
const prefix = opt('prefix', 'own-')!;
const BAND: [number, number] = [0.62, 0.78];
const tools = mediaTools();

/** area downscale of an RGB(A) image to w x h RGB */
function boxDown(img: { width: number; height: number; channels: number; data: Uint8Array }, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h * 3), fx = img.width / w, fy = img.height / h;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
    let s = 0, n = 0;
    for (let j = Math.floor(y * fy); j < Math.floor((y + 1) * fy); j++) for (let i = Math.floor(x * fx); i < Math.floor((x + 1) * fx); i++) { s += img.data[(j * img.width + i) * img.channels + c]; n++; }
    out[(y * w + x) * 3 + c] = Math.round(s / n);
  }
  return out;
}
/** the frame without the caption band rows */
function dropBand(rgb: Uint8Array, w: number, h: number): Uint8Array {
  const y0 = Math.round(BAND[0] * h), y1 = Math.round(BAND[1] * h);
  return Uint8Array.from([...rgb.subarray(0, y0 * w * 3), ...rgb.subarray(y1 * w * 3)]);
}
const sample = (small: Uint8Array, big: Uint8Array): LookSample => ({ small: dropBand(small, 54, 96), big: dropBand(big, 216, 384) });

const files = fs.readdirSync(stillsDir).filter((f) => f.startsWith(prefix) && f.endsWith('.png')).sort((a, b) => Number(/\d+/.exec(a)?.[0]) - Number(/\d+/.exec(b)?.[0]));
if (!files.length) throw new Error(`в ${stillsDir} нет кадров ${prefix}*.png`);
const ours: LookSample[] = [], thumbs = new Map<string, Uint8Array>();
for (const f of files) {
  const img = decodePng(fs.readFileSync(path.join(stillsDir, f)));
  const big = boxDown(img, 216, 384);
  ours.push(sample(boxDown(img, 54, 96), big));
  thumbs.set(f, big);
}
const refSmall: Uint8Array[] = [], refBig: Uint8Array[] = [];
await streamFrames(tools, ref, { fps: 1, w: 54, h: 96, fmt: 'rgb24' }, (f) => refSmall.push(Uint8Array.from(f)));
await streamFrames(tools, ref, { fps: 1, w: 216, h: 384, fmt: 'rgb24' }, (f) => refBig.push(Uint8Array.from(f)));
const refs = refSmall.map((s, i) => sample(s, refBig[i]));
const target = lookNumbers(refs, null);
// white balance untouched and the gamma on luma: skin and sky keep their hue (luma_gamma, see grade.ts)
const fit = fitGrade(ours, target, { start: { luma_gamma: argv.includes('--per-channel-gamma') ? 0 : 1 } });
const L = gradeLut(fit.params, 33);
const cube = cubeText(L, `sancho ${name}`);
fs.mkdirSync(outDir, { recursive: true });
const cubeFile = path.join(outDir, `${name}.cube`);
if (fs.existsSync(cubeFile)) throw new Error(`${cubeFile} уже есть: версии не затираются`);
fs.writeFileSync(cubeFile, cube);
const sha = crypto.createHash('sha256').update(cube).digest('hex');
// numbers through the LUT file itself (as the finish applies it), not the model
const lut = parseCube(cube);
const viaLut = lookNumbers(ours.map((s) => ({ small: gradeRgb(lut, s.small), big: gradeRgb(lut, s.big) })), null);
const skin = (r: number, g: number, b: number) => r > 0.6 && g > 0.45 && b < 0.4 && r >= g, sky = (r: number, g: number, b: number) => b > 0.5 && b > r + 0.15 && b > g + 0.03;
const allBig = Uint8Array.from(ours.flatMap((s) => [...s.big]));
const gradedBig = gradeRgb(lut, allBig);
/** the hue shift on the same pixels (picked before the grade), circular, degrees */
const hue = (pick: typeof skin) => {
  const d: number[] = [];
  for (let i = 0; i < allBig.length; i += 3) {
    const r = allBig[i] / 255, g = allBig[i + 1] / 255, b = allBig[i + 2] / 255;
    if (!pick(r, g, b)) continue;
    const h0 = hueOf(allBig.subarray(i, i + 3), () => true).hue, h1 = hueOf(gradedBig.subarray(i, i + 3), () => true).hue;
    if (Number.isFinite(h0) && Number.isFinite(h1)) d.push(((h1 - h0 + 540) % 360) - 180);
  }
  d.sort((x, y) => x - y);
  const n = d.length, m = n ? d.reduce((x, y) => x + y, 0) / n : NaN;
  const a0 = hueOf(allBig, pick), a1 = hueOf(gradedBig, pick);
  return { pixels: n, shift_mean_deg: +m.toFixed(2), shift_p05_deg: n ? +d[Math.floor(n * 0.05)].toFixed(2) : NaN, shift_p95_deg: n ? +d[Math.floor(n * 0.95)].toFixed(2) : NaN, saturation_before: +a0.sat.toFixed(3), saturation_after: +a1.sat.toFixed(3) };
};
const pct = (a: number, b: number) => +((a / b) * 100).toFixed(1);
const report = {
  name, file: path.basename(cubeFile), sha256: sha, size: 33, made: 'packages/media/tools/fit-look.ts (grade.py fit on own code)',
  source: { stills: stillsDir, count: files.length, reference: ref, reference_frames: refs.length, caption_band_left_out: BAND },
  params: Object.fromEntries(Object.entries(fit.params).map(([k, v]) => [k, +v.toFixed(4)])) as unknown as GradeParams,
  target: round(target), before: round(fit.before), after_model: round(fit.after), after_lut: round(viaLut),
  share_of_reference: { before: { saturation: pct(fit.before.saturation, target.saturation), contrast: pct(fit.before.contrast, target.contrast) }, after: { saturation: pct(viaLut.saturation, target.saturation), contrast: pct(viaLut.contrast, target.contrast) } },
  hue: { skin: hue(skin), sky: hue(sky) },
};
function round(x: { saturation: number; contrast: number; luma_p50: number }) { return { saturation: +x.saturation.toFixed(1), contrast: +x.contrast.toFixed(1), luma_p50: +x.luma_p50.toFixed(1) }; }
fs.writeFileSync(path.join(outDir, `${name}.json`), JSON.stringify(report, null, 1));
fs.writeFileSync(path.join(outDir, `${name}.sha256`), `${sha}  ${path.basename(cubeFile)}\n`);

// before and after on the chosen stills
const pick = (opt('pick') ?? '').split(',').filter(Boolean).map((p) => { const [f, label] = p.split(':'); return { f, label: label ?? '' }; });
if (pick.length) {
  const font = loadFont(CAPTION_FONT);
  const tw = 216, th = 384, cols = 6, gap = 6, head = 44, lab = 26;
  const cellW = tw * 2 + gap, rows = Math.ceil(pick.length / (cols / 2));
  const img: Rgb = { w: (cols / 2) * cellW + (cols / 2 - 1) * 12, h: head + rows * (th + lab), px: new Uint8Array(0) };
  img.px = new Uint8Array(img.w * img.h * 3);
  drawText(img, font, `${name}: до | после (насыщенность ${report.share_of_reference.before.saturation}% → ${report.share_of_reference.after.saturation}%, контраст ${report.share_of_reference.before.contrast}% → ${report.share_of_reference.after.contrast}% от Gneef)`, 10, 8, 22, [255, 220, 0]);
  pick.forEach((p, i) => {
    const src = thumbs.get(p.f);
    if (!src) throw new Error(`нет кадра ${p.f}`);
    const cx = (i % (cols / 2)) * (cellW + 12), cy = head + Math.floor(i / (cols / 2)) * (th + lab);
    for (const [k, f] of [[0, src], [1, gradeRgb(lut, src)]] as const) for (let y = 0; y < th; y++) img.px.set(f.subarray(y * tw * 3, (y + 1) * tw * 3), ((cy + lab + y) * img.w + cx + k * (tw + gap)) * 3);
    rect(img, cx, cy, cx + cellW - 1, cy + lab - 2, [20, 20, 20]);
    drawText(img, font, `${p.label} · ${p.f.replace(prefix, 'кадр ').replace('.png', '')}`, cx + 6, cy + 3, 16, [235, 235, 235]);
  });
  writeJpeg(tools, img, path.join(outDir, `${name}-sheet.jpg`));
}
void gradeFrame;
console.log(JSON.stringify(report, null, 1));
