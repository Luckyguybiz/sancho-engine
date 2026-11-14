// One look for the whole video fitted against two targets at once (coordinator 15 Nov): the whole episode against the
// whole reference and the hook against the reference's start. Our stills stand for the episode, a picture of the first
// shots for the hook; the caption band rows are left out everywhere. Saturation of the episode aims at 95% of the
// reference (window 90-100%), the hook may not go above 110% (limit 112%), contrast at 100% on both; strongly saturated
// blue and red-orange may be muted (blue_mute, red_mute) without moving any hue. Writes NAME.cube, NAME.json, NAME.sha256
// and NAME-sheet.jpg (before and after on the chosen stills and hook frames).
//
//   node packages/media/tools/fit-look-hook.ts --stills DIR --ref REF.mp4 --hook PICTURE.mp4 --hook-dur 18.8 --out-dir DIR
//     --name own-look-v3 [--start '{"gamma":0.87,...}'] [--pick "own-20.png:город,..."] [--hook-frames "0.5,3.5,7,12"]
//     [--hook-captions FINISH_WORK/captions]  the hook judged as delivered: our caption bands (not graded) over the
//                                            graded picture, the whole frame, against the reference's whole frame
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { decodePng } from '@sancho/assets/png';
import { gradeLut, cubeText, lookNumbers, lookNumbersTable, gradeTable, descend, hueOf, GRADE_DEFAULT, type LookSample, type GradeParams, type LookNumbers } from '../src/grade.ts';
import { parseCube, gradeRgb } from '../src/lut.ts';
import { streamFrames, mediaTools, CAPTION_FONT, loadFont, drawText, rect, writeJpeg, type Rgb } from '../src/index.ts';

const argv = process.argv.slice(2);
const opt = (k: string, d?: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const need = (k: string) => { const v = opt(k); if (!v) throw new Error(`нужен --${k}`); return v; };
const stillsDir = path.resolve(need('stills')), ref = path.resolve(need('ref')), hookFile = path.resolve(need('hook')), outDir = path.resolve(need('out-dir'));
const name = opt('name', 'own-look')!, hookDur = Number(opt('hook-dur', '18.8'));
const BAND: [number, number] = [0.62, 0.78];
const tools = mediaTools();

function boxDown(img: { width: number; height: number; channels: number; data: Uint8Array }, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h * 3), fx = img.width / w, fy = img.height / h;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
    let s = 0, n = 0;
    for (let j = Math.floor(y * fy); j < Math.floor((y + 1) * fy); j++) for (let i = Math.floor(x * fx); i < Math.floor((x + 1) * fx); i++) { s += img.data[(j * img.width + i) * img.channels + c]; n++; }
    out[(y * w + x) * 3 + c] = Math.round(s / n);
  }
  return out;
}
const dropBand = (rgb: Uint8Array, w: number, h: number) => { const y0 = Math.round(BAND[0] * h), y1 = Math.round(BAND[1] * h); return Uint8Array.from([...rgb.subarray(0, y0 * w * 3), ...rgb.subarray(y1 * w * 3)]); };
const sample = (small: Uint8Array, big: Uint8Array, bw: number, bh: number): LookSample => ({ small: dropBand(small, 54, 96), big: dropBand(big, bw, bh) });
async function videoSamples(file: string, o: { fps: number; dur?: number }, bw: number, bh: number): Promise<LookSample[]> {
  const sm: Uint8Array[] = [], bg: Uint8Array[] = [];
  await streamFrames(tools, file, { fps: o.fps, dur: o.dur, w: 54, h: 96, fmt: 'rgb24' }, (f) => sm.push(Uint8Array.from(f)));
  await streamFrames(tools, file, { fps: o.fps, dur: o.dur, w: bw, h: bh, fmt: 'rgb24' }, (f) => bg.push(Uint8Array.from(f)));
  return sm.map((s, i) => sample(s, bg[i], bw, bh));
}

// our caption bands as delivered (from a finish work folder): one RGBA band per hook sample, scaled to the sample sizes
interface Overlay { a: Float32Array; rgb: Float32Array; y0: number; h: number } // premultiplied colour, alpha
const capDir = opt('hook-captions');
const capMan = capDir ? JSON.parse(fs.readFileSync(path.join(capDir, 'manifest.json'), 'utf8')) as { fps: number; overlayY: number; blocks: { f0: number; f1: number; png: string }[] } : null;
const bandCache = new Map<string, ReturnType<typeof decodePng>>();
function overlayAt(t: number, w: number): Overlay | null {
  if (!capMan || !capDir) return null;
  const f = Math.floor(t * capMan.fps + 1e-6);
  const b = capMan.blocks.find((x) => f >= x.f0 && f < x.f1);
  if (!b) return null;
  let img = bandCache.get(b.png);
  if (!img) { img = decodePng(fs.readFileSync(path.join(capDir, b.png))); bandCache.set(b.png, img); }
  const k = w / img.width, h = Math.max(1, Math.round(img.height * k)), y0 = Math.round(capMan.overlayY * k);
  const a = new Float32Array(w * h), rgb = new Float32Array(w * h * 3), fx = img.width / w, fy = img.height / h;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sa = 0, sr = 0, sg = 0, sb = 0, n = 0;
    for (let j = Math.floor(y * fy); j < Math.floor((y + 1) * fy); j++) for (let i = Math.floor(x * fx); i < Math.floor((x + 1) * fx); i++) {
      const o = (j * img.width + i) * 4, al = img.data[o + 3] / 255;
      sa += al; sr += (img.data[o] / 255) * al; sg += (img.data[o + 1] / 255) * al; sb += (img.data[o + 2] / 255) * al; n++;
    }
    a[y * w + x] = sa / n; rgb[(y * w + x) * 3] = sr / n; rgb[(y * w + x) * 3 + 1] = sg / n; rgb[(y * w + x) * 3 + 2] = sb / n;
  }
  return { a, rgb, y0, h };
}
function composite(f: Uint8Array, w: number, ov: Overlay | null): Uint8Array {
  if (!ov) return f;
  const out = Uint8Array.from(f);
  for (let y = 0; y < ov.h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, al = ov.a[i];
    if (al <= 0) continue;
    const o = ((ov.y0 + y) * w + x) * 3;
    for (let c = 0; c < 3; c++) out[o + c] = Math.round(Math.min(1, ov.rgb[i * 3 + c] + (f[o + c] / 255) * (1 - al)) * 255);
  }
  return out;
}
/** hook samples as delivered: the picture frame and the caption band of that moment, whole frame */
interface HookSample { small: Uint8Array; big: Uint8Array; bw: number; ovSmall: Overlay | null; ovBig: Overlay | null }
async function hookSamples(file: string, dur: number, bw: number, bh: number): Promise<HookSample[]> {
  const sm: Uint8Array[] = [], bg: Uint8Array[] = [];
  await streamFrames(tools, file, { fps: 6, dur, w: 54, h: 96, fmt: 'rgb24' }, (f) => sm.push(Uint8Array.from(f)));
  await streamFrames(tools, file, { fps: 6, dur, w: bw, h: bh, fmt: 'rgb24' }, (f) => bg.push(Uint8Array.from(f)));
  return sm.map((s, i) => ({ small: s, big: bg[i], bw, ovSmall: overlayAt(i / 6, 54), ovBig: overlayAt(i / 6, bw) }));
}
/** look numbers of hook samples through a grade (the table or the .cube): grade the picture, then lay the captions */
function hookLook(H: HookSample[], grade: (f: Uint8Array) => Uint8Array): LookNumbers {
  return lookNumbers(H.map((h) => ({ small: composite(grade(h.small), 54, h.ovSmall), big: composite(grade(h.big), h.bw, h.ovBig) })), null);
}
const tableMap = (T: Uint8Array) => (f: Uint8Array) => { const out = new Uint8Array(f.length); for (let i = 0; i < f.length; i += 3) { const j = (((f[i] >> 2) * 64 + (f[i + 1] >> 2)) * 64 + (f[i + 2] >> 2)) * 3; out[i] = T[j]; out[i + 1] = T[j + 1]; out[i + 2] = T[j + 2]; } return out; };

// frames: the fit works on 108 x 192 for speed, the report measures 216 x 384 through the .cube itself
const files = fs.readdirSync(stillsDir).filter((f) => /^own-\d+\.png$/.test(f)).sort((a, b) => Number(/\d+/.exec(a)?.[0]) - Number(/\d+/.exec(b)?.[0]));
const epFit: LookSample[] = [], epBig: LookSample[] = [], thumbs = new Map<string, Uint8Array>();
for (const f of files) {
  const img = decodePng(fs.readFileSync(path.join(stillsDir, f)));
  const small = boxDown(img, 54, 96), big = boxDown(img, 216, 384);
  epFit.push(sample(small, boxDown(img, 108, 192), 108, 192)); epBig.push(sample(small, big, 216, 384)); thumbs.set(f, big);
}
const hookFit = await videoSamples(hookFile, { fps: 6, dur: hookDur }, 108, 192), hookBig = await videoSamples(hookFile, { fps: 6, dur: hookDur }, 216, 384);
const hookFitAsDelivered = capMan ? await hookSamples(hookFile, hookDur, 108, 192) : null, hookBigAsDelivered = capMan ? await hookSamples(hookFile, hookDur, 216, 384) : null;
const refWhole = await videoSamples(ref, { fps: 1 }, 216, 384);
// the hook reference: whole frames with its own captions when ours are laid over our picture, else without the band
const refHook = capMan ? (await hookSamples(ref, hookDur, 216, 384)).map((h) => ({ small: h.small, big: h.big })) /* its own captions are in its frames */ : await videoSamples(ref, { fps: 6, dur: hookDur }, 216, 384);
const Tw = lookNumbers(refWhole, null), Th = lookNumbers(refHook, null);

// the hook aim: 1.10 of the reference; with our captions laid over, the prediction reads about 3.6% under the encoded
// draft (4:2:0 chroma, captions laid at full size), so --hook-aim 1.06 keeps the real draft near 1.10
const hookAim = Number(opt('hook-aim', '1.1'));
const start: GradeParams = { ...GRADE_DEFAULT, luma_gamma: 1, blue_mute: 0, red_mute: 0, ...(opt('start') ? JSON.parse(opt('start')!) : {}) };
const err = (P: GradeParams) => {
  const T = gradeTable(P), W = lookNumbersTable(epFit, T), H = hookFitAsDelivered ? hookLook(hookFitAsDelivered, tableMap(T)) : lookNumbersTable(hookFit, T);
  return (W.saturation / Tw.saturation - 0.95) ** 2 + (W.contrast / Tw.contrast - 1) ** 2 + 0.5 * (W.luma_p50 / Tw.luma_p50 - 1) ** 2
    + 4 * Math.max(0, H.saturation / Th.saturation - hookAim) ** 2 + 0.5 * (H.contrast / Th.contrast - 1) ** 2
    + 0.01 * ((P.blue_mute ?? 0) ** 2 + (P.red_mute ?? 0) ** 2);
};
const fit = argv.includes('--no-fit') ? { params: start, error: err(start) } : descend(start, [
  { key: 'sat', lo: 0.6, hi: 1.2, step: 0.1 }, { key: 'contrast', lo: -0.9, hi: 0.8, step: 0.2 }, { key: 'gamma', lo: 0.8, hi: 1.2, step: 0.08 },
  { key: 'blue_mute', lo: 0, hi: 0.9, step: 0.2 }, { key: 'red_mute', lo: 0, hi: 0.9, step: 0.2 },
], err, 6);

const L = gradeLut(fit.params, 33), cube = cubeText(L, `sancho ${name}`);
fs.mkdirSync(outDir, { recursive: true });
const cubeFile = path.join(outDir, `${name}.cube`);
if (fs.existsSync(cubeFile)) throw new Error(`${cubeFile} уже есть: версии не затираются`);
fs.writeFileSync(cubeFile, cube);
const sha = crypto.createHash('sha256').update(cube).digest('hex');
const lut = parseCube(cube);
const through = (s: LookSample[]) => lookNumbers(s.map((x) => ({ small: gradeRgb(lut, x.small), big: gradeRgb(lut, x.big) })), null);
const r1 = (x: LookNumbers) => ({ saturation: +x.saturation.toFixed(1), contrast: +x.contrast.toFixed(1), luma_p50: +x.luma_p50.toFixed(1) });
const pct = (a: number, b: number) => +((a / b) * 100).toFixed(1);
const share = (x: LookNumbers, t: LookNumbers) => ({ saturation: pct(x.saturation, t.saturation), contrast: pct(x.contrast, t.contrast) });
const epBefore = lookNumbers(epBig, null), epAfter = through(epBig);
const hkBefore = hookBigAsDelivered ? hookLook(hookBigAsDelivered, (f) => f) : lookNumbers(hookBig, null);
const hkAfter = hookBigAsDelivered ? hookLook(hookBigAsDelivered, (f) => gradeRgb(lut, f)) : through(hookBig);

// hue on the same pixels before and after (episode stills and hook frames together)
const skin = (r: number, g: number, b: number) => r > 0.6 && g > 0.45 && b < 0.4 && r >= g, sky = (r: number, g: number, b: number) => b > 0.5 && b > r + 0.15 && b > g + 0.03;
const allBig = Uint8Array.from([...epBig, ...hookBig].flatMap((s) => [...s.big])), gradedBig = gradeRgb(lut, allBig);
const hue = (pick: typeof skin) => {
  const d: number[] = [];
  for (let i = 0; i < allBig.length; i += 3) {
    if (!pick(allBig[i] / 255, allBig[i + 1] / 255, allBig[i + 2] / 255)) continue;
    const h0 = hueOf(allBig.subarray(i, i + 3), () => true).hue, h1 = hueOf(gradedBig.subarray(i, i + 3), () => true).hue;
    if (Number.isFinite(h0) && Number.isFinite(h1)) d.push(((h1 - h0 + 540) % 360) - 180);
  }
  d.sort((x, y) => x - y);
  const n = d.length;
  return { pixels: n, shift_mean_deg: +(d.reduce((x, y) => x + y, 0) / n).toFixed(2), shift_p05_deg: +d[Math.floor(n * 0.05)].toFixed(2), shift_p95_deg: +d[Math.floor(n * 0.95)].toFixed(2), saturation_before: +hueOf(allBig, pick).sat.toFixed(3), saturation_after: +hueOf(gradedBig, pick).sat.toFixed(3) };
};
const report = {
  name, file: path.basename(cubeFile), sha256: sha, size: 33, made: 'packages/media/tools/fit-look-hook.ts',
  source: { stills: stillsDir, stills_count: files.length, hook: hookFile, hook_measured: capMan ? 'whole frame with our caption bands over the graded picture, against the reference whole frame with its captions' : 'caption band left out', hook_s: hookDur, hook_frames: hookBig.length, reference: ref, reference_whole_frames: refWhole.length, reference_hook_frames: refHook.length, caption_band_left_out: BAND },
  goal: { episode_saturation: '90-100% of the whole reference', hook_saturation: 'at most 112% of the reference start', contrast: 'within 15% on both', hue: 'skin and sky unmoved' },
  params: Object.fromEntries(Object.entries(fit.params).map(([k, v]) => [k, typeof v === 'number' ? +v.toFixed(4) : v])),
  episode: { reference: r1(Tw), before: r1(epBefore), after: r1(epAfter), share_before: share(epBefore, Tw), share_after: share(epAfter, Tw) },
  hook: { reference: r1(Th), before: r1(hkBefore), after: r1(hkAfter), share_before: share(hkBefore, Th), share_after: share(hkAfter, Th) },
  hue: { skin: hue(skin), sky: hue(sky) },
};
fs.writeFileSync(path.join(outDir, `${name}.json`), JSON.stringify(report, null, 1));
fs.writeFileSync(path.join(outDir, `${name}.sha256`), `${sha}  ${path.basename(cubeFile)}\n`);

// sheet: the chosen stills, then the hook frames
const picks = (opt('pick') ?? '').split(',').filter(Boolean).map((p) => { const [f, label] = p.split(':'); const src = thumbs.get(f); if (!src) throw new Error(`нет кадра ${f}`); return { label: `${label} · ${f.replace('own-', 'кадр ').replace('.png', '')}`, src }; });
for (const t of (opt('hook-frames') ?? '').split(',').filter(Boolean).map(Number)) {
  let got: Uint8Array | null = null;
  await streamFrames(tools, hookFile, { start: t, dur: 0.05, fps: 60, w: 216, h: 384, fmt: 'rgb24' }, (f, i) => { if (i === 0) got = Uint8Array.from(f); });
  if (got) picks.push({ label: `хук · ${t.toFixed(1)} с`, src: got });
}
if (picks.length) {
  const font = loadFont(CAPTION_FONT), tw = 216, th = 384, per = 4, gap = 6, head = 44, lab = 26, cellW = tw * 2 + gap;
  const img: Rgb = { w: per * cellW + (per - 1) * 12, h: head + Math.ceil(picks.length / per) * (th + lab), px: new Uint8Array(0) };
  img.px = new Uint8Array(img.w * img.h * 3);
  drawText(img, font, `${name}: до | после. Эпизод: насыщенность ${report.episode.share_before.saturation}% → ${report.episode.share_after.saturation}%, контраст ${report.episode.share_before.contrast}% → ${report.episode.share_after.contrast}%. Хук: ${report.hook.share_before.saturation}% → ${report.hook.share_after.saturation}%, ${report.hook.share_before.contrast}% → ${report.hook.share_after.contrast}% (от Gneef)`, 10, 8, 20, [255, 220, 0]);
  picks.forEach((p, i) => {
    const cx = (i % per) * (cellW + 12), cy = head + Math.floor(i / per) * (th + lab);
    for (const [k, f] of [[0, p.src], [1, gradeRgb(lut, p.src)]] as const) for (let y = 0; y < th; y++) img.px.set(f.subarray(y * tw * 3, (y + 1) * tw * 3), ((cy + lab + y) * img.w + cx + k * (tw + gap)) * 3);
    rect(img, cx, cy, cx + cellW - 1, cy + lab - 2, [20, 20, 20]);
    drawText(img, font, p.label, cx + 6, cy + 3, 16, [235, 235, 235]);
  });
  writeJpeg(tools, img, path.join(outDir, `${name}-sheet.jpg`));
}
console.log(JSON.stringify(report, null, 1));
