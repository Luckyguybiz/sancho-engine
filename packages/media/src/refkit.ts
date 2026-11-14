// Measurements of a finished video on own code (port of tools/refkit/refkit.py analyze, tools/shots/camjumps.py and the
// acceptance of tools/shots/shots.py cmd_accept): cuts, camera speed by phase correlation, motion in the frame after the
// camera, frozen stretches, detail, contrast, saturation; smooth camera without one-frame jumps; the acceptance next to
// Gneef in the corridors of requirement 1.2 (camera and motion measured with the caption band covered in both videos).
import { fft2, hanning } from './fft.ts';
import { streamFrames } from './frames.ts';
import { probe } from './probe.ts';
import { gradeRgb, type Lut3d } from './lut.ts';
import { mean, median, percentile, std } from './stats.ts';
import type { MediaTools } from './tools.ts';

export const MW = 108, MH = 192, DW = 216, DH = 384;
const r2 = (x: number) => Number(x.toFixed(2)), r1 = (x: number) => Number(x.toFixed(1)), r3 = (x: number) => Number(x.toFixed(3));

let WIN: Float64Array | null = null;
function win(): Float64Array {
  if (!WIN) { const a = hanning(MH), b = hanning(MW); WIN = new Float64Array(MH * MW); for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) WIN[y * MW + x] = a[y] * b[x]; }
  return WIN;
}

/** the windowed spectrum of a 108 x 192 grey frame (refkit phase_shift input) */
export function spectrum(f: Uint8Array): { re: Float64Array; im: Float64Array } {
  const W = win(), n = MW * MH;
  let m = 0;
  for (let i = 0; i < n; i++) m += f[i];
  m /= n;
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = (f[i] - m) * W[i];
  fft2(re, im, MH, MW);
  return { re, im };
}

/** refkit phase_shift: the global shift of b against a (grid pixels) and the confidence */
export function phaseShift(A: { re: Float64Array; im: Float64Array }, B: { re: Float64Array; im: Float64Array }): { dx: number; dy: number; c: number } {
  const n = MW * MH, re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const r = A.re[i] * B.re[i] + A.im[i] * B.im[i], q = A.im[i] * B.re[i] - A.re[i] * B.im[i];
    const m = Math.hypot(r, q) + 1e-6;
    re[i] = r / m; im[i] = q / m;
  }
  fft2(re, im, MH, MW, true);
  let best = 0;
  for (let i = 1; i < n; i++) if (re[i] > re[best]) best = i;
  let y = Math.floor(best / MW), x = best % MW;
  if (y > MH / 2) y -= MH;
  if (x > MW / 2) x -= MW;
  return { dx: -x, dy: -y, c: re[best] };
}

/** refkit residual: motion inside the frame after removing the camera shift, % of brightness */
export function residual(a: Uint8Array, b: Uint8Array, dx: number, dy: number, w = MW, h = MH): number {
  const x0 = Math.max(0, dx), x1 = Math.min(w, w + dx), y0 = Math.max(0, dy), y1 = Math.min(h, h + dy);
  let s = 0, n = 0;
  if (x1 - x0 < Math.floor(w / 2) || y1 - y0 < Math.floor(h / 2)) {
    for (let i = 0; i < w * h; i++) s += Math.abs(a[i] - b[i]);
    return s / (w * h) / 2.55;
  }
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { s += Math.abs(a[(y - dy) * w + (x - dx)] - b[y * w + x]); n++; }
  return s / n / 2.55;
}

/** per-frame motion values of a 108 x 192 grey stream */
export class MotionTrack {
  raw: number[] = [0]; hist: number[] = [0]; dx: number[] = [0]; dy: number[] = [0]; conf: number[] = [0]; res: number[] = [0];
  private prev: Uint8Array | null = null;
  private prevS: { re: Float64Array; im: Float64Array } | null = null;
  private prevH: Float64Array | null = null;
  push(f: Uint8Array): void {
    const n = MW * MH;
    const h = new Float64Array(32);
    for (let i = 0; i < n; i++) h[Math.min(31, Math.floor((f[i] * 32) / 255))]++;
    for (let k = 0; k < 32; k++) h[k] /= n;
    const S = spectrum(f);
    if (this.prev && this.prevS && this.prevH) {
      let d = 0, hd = 0;
      for (let i = 0; i < n; i++) d += Math.abs(f[i] - this.prev[i]);
      for (let k = 0; k < 32; k++) hd += Math.abs(h[k] - this.prevH[k]);
      const p = phaseShift(this.prevS, S);
      this.raw.push(d / n / 255); this.hist.push(hd / 2);
      this.dx.push(p.dx); this.dy.push(p.dy); this.conf.push(p.c);
      this.res.push(residual(this.prev, f, p.dx, p.dy));
    }
    this.prev = Uint8Array.from(f); this.prevS = S; this.prevH = h;
  }
  get n(): number { return this.prev ? this.raw.length : 0; }
}

/** refkit cut rule: a jump against the neighbours with a change of the brightness distribution */
export function findCuts(raw: number[], hist: number[]): number[] {
  const n = raw.length, cuts = [0];
  for (let i = 1; i < n; i++) {
    const med = median(raw.slice(Math.max(1, i - 15), Math.min(n, i + 16)));
    if (((raw[i] > Math.max(0.05, 4 * med) && hist[i] > 0.12) || hist[i] > 0.35 || raw[i] > 0.2) && i - cuts[cuts.length - 1] >= 4) cuts.push(i);
  }
  return cuts;
}

export interface Shot { n: number; start: number; end: number; dur: number; camera_moving_share: number; camera_speed: number; camera_dir: string; motion_mean: number; motion_peak: number; frozen_share: number; detail: number; contrast: number; saturation: number }
export interface Summary { label: string; start: number; dur: number; fps: number; size: string; shots: number; shot_len_mean: number; shot_len_median: number; cuts_per_min: number; camera_moving_share: number; camera_speed: number; motion_mean: number; motion_peak: number; frozen_share: number; detail: number; contrast: number; saturation: number }
export interface Analysis { summary: Summary; shots: Shot[]; curves: { t: number[]; camera: number[]; motion: number[]; cuts: number[] } }

function camDir(dx: number[], dy: number[]): string {
  if (!dx.length) return '-';
  const sx = dx.reduce((a, b) => a + b, 0), sy = dy.reduce((a, b) => a + b, 0);
  if (Math.hypot(sx, sy) < 3) return 'стоит';
  if (Math.abs(sx) > Math.abs(sy) * 1.5) return sx > 0 ? 'панорама вправо' : 'панорама влево';
  if (Math.abs(sy) > Math.abs(sx) * 1.5) return sy > 0 ? 'вниз' : 'вверх';
  return 'диагональ';
}

/** detail (share of strong edges) and contrast of a 216 x 384 grey frame; saturation of a 54 x 96 RGB frame */
export function detailContrast(d: Uint8Array, w = DW, h = DH): { detail: number; contrast: number } {
  let edges = 0;
  for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) {
    const gx = Math.abs(d[y * w + x + 1] - d[y * w + x]), gy = Math.abs(d[(y + 1) * w + x] - d[y * w + x]);
    if (Math.hypot(gx, gy) > 18) edges++;
  }
  return { detail: (edges / ((w - 1) * (h - 1))) * 100, contrast: std(d) / 2.55 };
}
export function saturation(rgb: Uint8Array): number {
  let s = 0;
  const n = rgb.length / 3;
  for (let i = 0; i < n; i++) {
    const r = rgb[i * 3], g = rgb[i * 3 + 1], b = rgb[i * 3 + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    s += mx > 0 ? (mx - mn) / Math.max(mx, 1) : 0;
  }
  return (s / n) * 100;
}

/** refkit analyze on per-frame values (pure) */
export function summarize(m: MotionTrack, fps: number, look: { detail: number[]; contrast: number[]; sat: number[] }, o: { start?: number; label?: string; size?: string } = {}): Analysis {
  const n = m.n, start = o.start ?? 0;
  const cuts = findCuts(m.raw, m.hist);
  const res = [...m.res], conf = [...m.conf], cdx = [...m.dx], cdy = [...m.dy];
  for (const c of cuts.slice(1)) { res[c] = 0; conf[c] = 0; cdx[c] = 0; cdy[c] = 0; }
  const cs0 = cdx.map((x, i) => (conf[i] < 0.08 ? 0 : (Math.hypot(x, cdy[i]) / MW) * 100 * fps));
  // a lone jump (a caption word changing, a flash) is not camera movement: median of 5 with edge padding
  const cam = cs0.map((_, i) => median([-2, -1, 0, 1, 2].map((k) => cs0[Math.min(n - 1, Math.max(0, i + k))])));
  const dstep = fps / Math.max(1, Math.floor(fps / 5));
  const bounds = [...cuts, n];
  const shots: Shot[] = [];
  const at = (arr: number[], a: number, b: number) => (b <= arr.length && b > a ? mean(arr.slice(a, b)) : arr[arr.length - 1]);
  for (let k = 0; k < cuts.length; k++) {
    const a = bounds[k], b = bounds[k + 1];
    const segR = b - a > 1 ? res.slice(a + 1, b) : res.slice(a, b), segC = b - a > 1 ? cam.slice(a + 1, b) : cam.slice(a, b);
    let frozen = 0, cur = 0;
    for (let i = 0; i < segR.length; i++) { cur = segR[i] < 0.35 && segC[i] < 1.0 ? cur + 1 : 0; if (cur >= 10) frozen += cur > 10 ? 1 : 10; }
    const da = Math.trunc(a / dstep), db = Math.max(Math.trunc(a / dstep) + 1, Math.trunc(b / dstep));
    shots.push({
      n: k + 1, start: r3(start + a / fps), end: r3(start + b / fps), dur: r3((b - a) / fps),
      camera_moving_share: r2(segC.length ? segC.filter((v) => v > 2).length / segC.length : 0),
      camera_speed: r2(segC.length ? mean(segC) : 0), camera_dir: camDir(cdx.slice(a + 1, b), cdy.slice(a + 1, b)),
      motion_mean: r2(segR.length ? mean(segR) : 0), motion_peak: r2(segR.length ? percentile(segR, 95) : 0),
      frozen_share: r2(Math.min(1, frozen / Math.max(1, segR.length))),
      detail: r1(at(look.detail, da, db)), contrast: r1(at(look.contrast, da, db)), saturation: r1(at(look.sat, da, db)),
    });
  }
  const durs = shots.map((s) => s.dur);
  const totD = durs.reduce((x, y) => x + y, 0);
  const summary: Summary = {
    label: o.label ?? '', start, dur: r3(n / fps), fps, size: o.size ?? '', shots: shots.length,
    shot_len_mean: r2(mean(durs)), shot_len_median: r2(median(durs)), cuts_per_min: r1(((cuts.length - 1) / (n / fps)) * 60),
    camera_moving_share: r2(cam.slice(1).filter((v) => v > 2).length / Math.max(1, n - 1)),
    camera_speed: r2(mean(cam.slice(1))), motion_mean: r2(mean(res.slice(1))), motion_peak: r2(percentile(res.slice(1), 95)),
    frozen_share: r2(shots.reduce((s, x) => s + x.frozen_share * x.dur, 0) / (totD || 1)),
    detail: r1(mean(look.detail)), contrast: r1(mean(look.contrast)), saturation: r1(mean(look.sat)),
  };
  return { summary, shots, curves: { t: Array.from({ length: n }, (_, i) => r3(start + i / fps)), camera: cam.map(r2), motion: res.map(r3), cuts: cuts.slice(1).map((c) => r3(start + c / fps)) } };
}

/** camjumps.py: camera split into smooth movement and one-frame jumps (soft cuts and punch-ins on words) */
export function camJumps(m: MotionTrack, fps: number, durS: number): { smooth: number; all: number; jumps: number; jumps_per_min: number } {
  const n = m.n;
  const px = m.dx.map((x, i) => (i === 0 ? 0 : m.conf[i] >= 0.08 ? Math.hypot(x, m.dy[i]) : 0));
  const jump = px.map((v, i) => {
    if (i === 0) return false;
    const nb = [i - 1, i + 1].filter((j) => j > 0 && j < n).map((j) => px[j]);
    return v >= 4 && nb.length > 0 && Math.max(...nb) < v / 2;
  });
  const k = (100 * fps) / MW;
  return { smooth: r2(mean(px.slice(1).map((v, i) => (jump[i + 1] ? 0 : v))) * k), all: r2(mean(px.slice(1)) * k), jumps: jump.filter(Boolean).length, jumps_per_min: r1((jump.filter(Boolean).length / durS) * 60) };
}

/** the caption band both styles put their words in (y 0.62-0.78), covered the same way in both videos */
export const CAPTION_BAND = 'drawbox=x=0:y=ih*0.62:w=iw:h=ih*0.16:color=gray:t=fill';

export interface AnalyzeOptions { start?: number; dur?: number; fps?: number; label?: string; mask?: boolean; look?: boolean }

/** refkit analyze of a file */
export async function analyzeVideo(tools: MediaTools, file: string, o: AnalyzeOptions = {}): Promise<Analysis & { motion: MotionTrack }> {
  const info = probe(tools, file, false);
  const fps = o.fps ?? (Math.round(info.fps) || 30);
  const start = o.start ?? 0, dur = o.dur ?? Math.max(0.1, info.durationS - start);
  const pre = o.mask ? CAPTION_BAND : undefined;
  const m = new MotionTrack();
  await streamFrames(tools, file, { start, dur, fps, w: MW, h: MH, fmt: 'gray', pre }, (f) => m.push(f));
  if (m.n < 3) throw new Error(`${file}: слишком короткий отрезок`);
  const look = { detail: [] as number[], contrast: [] as number[], sat: [] as number[] };
  if (o.look !== false) {
    const lf = Math.max(1, Math.floor(fps / 5));
    await streamFrames(tools, file, { start, dur, fps: lf, w: DW, h: DH, fmt: 'gray', pre }, (f) => { const d = detailContrast(f); look.detail.push(d.detail); look.contrast.push(d.contrast); });
    await streamFrames(tools, file, { start, dur, fps: lf, w: 54, h: 96, fmt: 'rgb24', pre }, (f) => look.sat.push(saturation(f)));
  } else { look.detail.push(0); look.contrast.push(0); look.sat.push(0); }
  return { ...summarize(m, fps, look, { start, label: o.label, size: `${info.width}x${info.height}` }), motion: m };
}

// ---------------------------------------------------------------- acceptance next to the reference (1.2)

export const ACCEPT = { cameraMin: 0.8, cameraMax: 1.3, motionMin: 0.8, frozenPlus: 0.05, cutsTol: 0.2, colorTol: 0.15, jumpsMin: 60, jumpsMax: 90, emptyStd: 6.0, lufs: -15, lufsTol: 1 };

export interface AcceptCheck { key: string; name: string; ref: number; ours: number; rule: string; pass: boolean }
export interface AcceptResult { pass: boolean; checks: AcceptCheck[]; ref: Summary & Record<string, number>; ours: Summary & Record<string, number>; empty: [number, number][] }

/** grey std of the frame above the caption band, 4 a second (an empty, almost one-colour frame) */
async function flatness(tools: MediaTools, file: string, start: number, dur: number): Promise<number[]> {
  const st: number[] = [];
  await streamFrames(tools, file, { start, dur, fps: 4, w: 54, h: 58, fmt: 'gray', pre: `${CAPTION_BAND},crop=iw:ih*0.6:0:0` }, (f) => st.push(std(f)));
  return st;
}

/**
 * shots.py cmd_accept on own code: refkit of both on the same length; camera, motion and frozen with the caption band
 * covered; smooth camera and jumps at 30 fps; colour and cuts on the originals; empty frames; sound as long as picture.
 */
export async function accept(tools: MediaTools, video: string, ref: string, o: { refStart?: number; dur?: number; loudness?: number | null } = {}): Promise<AcceptResult> {
  const info = probe(tools, video, false);
  const dur = o.dur ?? info.durationS, rs = o.refStart ?? 0;
  const A = await analyzeVideo(tools, ref, { start: rs, dur, label: 'Референс' });
  const B = await analyzeVideo(tools, video, { start: 0, dur, label: 'Мы' });
  const Am = await analyzeVideo(tools, ref, { start: rs, dur, mask: true, look: false });
  const Bm = await analyzeVideo(tools, video, { start: 0, dur, mask: true, look: false });
  const Aj = await analyzeVideo(tools, ref, { start: rs, dur, mask: true, look: false, fps: 30 });
  const Bj = await analyzeVideo(tools, video, { start: 0, dur, mask: true, look: false, fps: 30 });
  const a = { ...A.summary } as Summary & Record<string, number>, b = { ...B.summary } as Summary & Record<string, number>;
  for (const k of ['camera_speed', 'motion_mean', 'frozen_share'] as const) { a[k] = Am.summary[k]; b[k] = Bm.summary[k]; }
  const ja = camJumps(Aj.motion, 30, dur), jb = camJumps(Bj.motion, 30, dur);
  a.camera_smooth = ja.smooth; b.camera_smooth = jb.smooth; a.jumps_per_min = ja.jumps_per_min; b.jumps_per_min = jb.jumps_per_min;
  const G = ACCEPT;
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const checks: AcceptCheck[] = [
    { key: 'camera_smooth', name: 'плавная камера, %/с (титры закрыты, без рывков)', ref: a.camera_smooth, ours: b.camera_smooth, rule: `от ${pct(G.cameraMin)} до ${pct(G.cameraMax)}`, pass: G.cameraMin * a.camera_smooth <= b.camera_smooth && b.camera_smooth <= G.cameraMax * a.camera_smooth },
    { key: 'jumps_per_min', name: 'рывки и мягкие склейки в минуту', ref: a.jumps_per_min, ours: b.jumps_per_min, rule: `от ${G.jumpsMin} до ${G.jumpsMax}`, pass: G.jumpsMin <= b.jumps_per_min && b.jumps_per_min <= G.jumpsMax },
    { key: 'motion_mean', name: 'движение в кадре (титры закрыты)', ref: a.motion_mean, ours: b.motion_mean, rule: `не ниже ${pct(G.motionMin)}`, pass: b.motion_mean >= G.motionMin * a.motion_mean },
    { key: 'frozen_share', name: 'замерло, доля (титры закрыты)', ref: a.frozen_share, ours: b.frozen_share, rule: 'не выше реф. + 5 п.', pass: b.frozen_share <= a.frozen_share + G.frozenPlus },
    { key: 'cuts_per_min', name: 'склеек в минуту', ref: a.cuts_per_min, ours: b.cuts_per_min, rule: `в пределах ${pct(G.cutsTol)}`, pass: Math.abs(b.cuts_per_min - a.cuts_per_min) <= G.cutsTol * a.cuts_per_min },
    { key: 'saturation', name: 'насыщенность', ref: a.saturation, ours: b.saturation, rule: `в пределах ${pct(G.colorTol)}`, pass: Math.abs(b.saturation - a.saturation) <= G.colorTol * a.saturation },
    { key: 'contrast', name: 'контраст', ref: a.contrast, ours: b.contrast, rule: `в пределах ${pct(G.colorTol)}`, pass: Math.abs(b.contrast - a.contrast) <= G.colorTol * a.contrast },
  ];
  const fo = await flatness(tools, video, 0, dur), fr = await flatness(tools, ref, rs, dur);
  const empty: [number, number][] = [];
  let run: number[] = [];
  const flush = () => { if (run.length >= 2) empty.push([run[0] / 4, (run[run.length - 1] + 1) / 4]); run = []; };
  fo.forEach((v, i) => { if (v < G.emptyStd) run.push(i); else flush(); });
  flush();
  a.empty_s = fr.filter((v) => v < G.emptyStd).length / 4;
  b.empty_s = Number(empty.reduce((s, [x, y]) => s + y - x, 0).toFixed(2));
  a.av_diff_s = 0; b.av_diff_s = info.audioS === null ? 0 : Number(Math.abs(info.videoS - info.audioS).toFixed(3));
  checks.push({ key: 'empty_s', name: 'пустой кадр (почти один цвет) от 0,5 с, с', ref: a.empty_s, ours: b.empty_s, rule: 'нет', pass: !empty.length });
  checks.push({ key: 'av_diff_s', name: 'звук и картинка разной длины, с', ref: 0, ours: b.av_diff_s, rule: 'не больше кадра', pass: b.av_diff_s <= 1 / 30 + 0.001 });
  if (o.loudness !== undefined && o.loudness !== null) checks.push({ key: 'lufs', name: 'громкость, LUFS', ref: G.lufs, ours: o.loudness, rule: `около ${G.lufs} (±${G.lufsTol})`, pass: Math.abs(o.loudness - G.lufs) <= G.lufsTol });
  return { pass: checks.every((c) => c.pass), checks, ref: a, ours: b, empty };
}

/** the acceptance as a Russian markdown table */
export function acceptMarkdown(r: AcceptResult, title: string): string {
  const L = [`# Приёмка: ${title}`, '', '| Замер | Референс | Мы | Доля | Порог | Итог |', '|---|---|---|---|---|---|'];
  for (const c of r.checks) L.push(`| ${c.name} | ${c.ref} | ${c.ours} | ${c.ref ? Math.round((c.ours / c.ref) * 100) : 0}% | ${c.rule} | ${c.pass ? 'да' : 'НЕТ'} |`);
  L.push('', `Итог: ${r.pass ? 'пройдено' : 'не пройдено'}. План медиана ${r.ours.shot_len_median} с (образец ${r.ref.shot_len_median} с).`);
  return L.join('\n') + '\n';
}

// ---------------------------------------------------------------- the look under candidate grades

export interface LookStats { saturation: number; contrast: number; luma: number }

/** refkit saturation and contrast of RGB frames (contrast on BT.601 luma of the 216 x 384 frame, as refkit's grey) */
export function lookOf(small: Uint8Array[], big: Uint8Array[]): LookStats {
  const sat = small.map(saturation);
  const con: number[] = [], lum: number[] = [];
  for (const f of big) {
    const n = f.length / 3, y = new Float64Array(n);
    for (let i = 0; i < n; i++) y[i] = Math.round(0.299 * f[i * 3] + 0.587 * f[i * 3 + 1] + 0.114 * f[i * 3 + 2]);
    con.push(std(y) / 2.55); lum.push(mean(y));
  }
  return { saturation: r1(mean(sat)), contrast: r1(mean(con)), luma: r1(mean(lum)) };
}

/**
 * Saturation and contrast of a video as it is and under each LUT (applied on the CPU to the sampled frames), to choose
 * the grade that puts the look inside the reference corridor (1.2: within 15%).
 */
export async function lookUnderLuts(tools: MediaTools, file: string, luts: Record<string, Lut3d | null>, o: { start?: number; dur?: number; fps?: number } = {}): Promise<Record<string, LookStats>> {
  const fps = o.fps ?? 6;
  const small: Uint8Array[] = [], big: Uint8Array[] = [];
  await streamFrames(tools, file, { start: o.start, dur: o.dur, fps, w: 54, h: 96, fmt: 'rgb24' }, (f) => small.push(Uint8Array.from(f)));
  await streamFrames(tools, file, { start: o.start, dur: o.dur, fps, w: DW, h: DH, fmt: 'rgb24' }, (f) => big.push(Uint8Array.from(f)));
  const out: Record<string, LookStats> = {};
  for (const [name, L] of Object.entries(luts)) out[name] = L ? lookOf(small.map((f) => gradeRgb(L, f)), big.map((f) => gradeRgb(L, f))) : lookOf(small, big);
  return out;
}
