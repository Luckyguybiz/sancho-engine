// The own render against a Studio recording of the same baked frames: for every chosen frame n, the Studio picture
// frame n and the own render of baked frame n (exactly the state Studio was given), SSIM full size and at 135 x 240
// (the acceptance, 0.90), one sheet. Default frames: the middle of every shot of the episode in the build folder.
//
//   node packages/backends/own/tools/compare-baked.ts BUILD_DIR OUT_DIR [--frames 120,980] [--shots 1,12,40] [--lib DIR] [--title ...] [--tune JSON] [--keep-frames]
//
// The run keeps the sheet and its numbers (sheet.jpg, shots.json, gaps.json); the frames go after the sheet (E3), and in
// .cache/out it replaces the previous run of this tool.
//
// BUILD_DIR holds baked-<key>.json, picture-<key>.mp4 and reference/episode.json (cast and solved shots). Missing assets
// are drawn as preview stand-ins and listed, so a gap shows on the sheet instead of stopping it.
import fs from 'node:fs';
import path from 'node:path';
import { decodePng, encodePng, toRgb } from '@sancho/assets/png';
import { requireLibrary } from '@sancho/assets/library-dir';
import { ACCEPT_SSIM, acceptanceSsim, ssim } from '@sancho/render/image/ssim';
import { compareStats, regionStats } from '@sancho/render/image/stats';
import { comparisonSheet, framesAt, type ShotRow } from '@sancho/render/node/compare-videos';
import { HeadlessRenderer } from '@sancho/render/node/headless';
import { dropFrames, startRun } from '@sancho/render/node/runs';
import { bakedState, type BakedCast, type BakedFrame, type BakedHeader } from '../src/baked.ts';

const a = process.argv.slice(2);
const opt = (n: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
const [build, out] = a;
if (!build || !out) { console.log('compare-baked.ts BUILD_DIR OUT_DIR [--frames 120,980] [--shots 1,12] [--lib DIR] [--title ...]'); process.exit(2); }
const pick = (re: RegExp) => { const f = fs.readdirSync(build).filter((x) => re.test(x)); if (f.length !== 1) throw new Error(`в ${build} нужен ровно один ${re}: ${f.join(', ') || 'нет'}`); return path.join(build, f[0]); };
const baked = JSON.parse(fs.readFileSync(pick(/^baked-[0-9a-f]+\.json$/), 'utf8')) as { header: BakedHeader; frames: BakedFrame[] };
const picture = pick(/^picture-[0-9a-f]+\.mp4$/);
const ep = (JSON.parse(fs.readFileSync(path.join(build, 'reference/episode.json'), 'utf8')) as { episode: { cast: BakedCast; shots?: { t0?: number; t1?: number }[] }; shots?: { t0: number; t1: number }[] });
const shots = (ep.shots ?? ep.episode.shots ?? []) as { t0: number; t1: number }[];
const fps = baked.header.fps;
const wantShots = (opt('--shots') ?? '').split(',').filter(Boolean).map(Number);
const frames: { n: number; label: string }[] = opt('--frames')
  ? opt('--frames')!.split(',').map((x) => ({ n: Number(x), label: `кадр ${x}` }))
  : shots.map((s, i) => ({ s, i })).filter(({ i }) => !wantShots.length || wantShots.includes(i + 1))
    .map(({ s, i }) => ({ n: Math.min(baked.frames.length - 1, Math.round(((s.t0 + s.t1) / 2) * fps)), label: `план ${i + 1}` }));
if (!frames.length) throw new Error('нет кадров для сверки: ни --frames, ни планов в reference/episode.json');
startRun('compare-baked', out);
// the Studio frames in one pass over the recording
framesAt(picture, frames.map((f) => f.n), frames.map((f) => path.join(out, `studio-${f.n}.png`)));
const r = await HeadlessRenderer.start({ tune: JSON.parse(opt('--tune') ?? '{}'), library: opt('--lib') ? path.resolve(opt('--lib')!) : requireLibrary(), hide: baked.header.hide, mode: 'preview', fonts: { SanchoBlack: 'fonts/Montserrat-Black.ttf', SanchoBold: 'fonts/Montserrat-Bold.ttf' } });
const rows: ShotRow[] = [];
const gaps: Record<string, string[]> = {};
try {
  for (const { n, label } of frames) {
    const st = bakedState(baked.header, baked.frames[n], n, ep.episode.cast);
    const f = await r.render(st);
    if (f.missing.length) gaps[n] = f.missing;
    const own = toRgb({ width: f.width, height: f.height, channels: 4, data: f.rgba });
    fs.writeFileSync(path.join(out, `own-${n}.png`), encodePng(own));
    const studio = toRgb(decodePng(fs.readFileSync(path.join(out, `studio-${n}.png`))));
    // colour beside SSIM: the whole frame and the ground band (the lower 40%), own against Studio
    const cs = { frame: { studio: regionStats(studio), own: regionStats(own) }, ground: { studio: regionStats(studio, 0.6, 1), own: regionStats(own, 0.6, 1) } };
    const dFrame = compareStats(cs.frame.own, cs.frame.studio), dGround = compareStats(cs.ground.own, cs.ground.studio);
    rows.push({ id: String(n), frame: n, label, ssim: ssim(studio, own).ssim, small: acceptanceSsim(studio, own), studio: `studio-${n}.png`, own: `own-${n}.png`, stats: { ...cs, dFrame, dGround } });
    console.log(label, n, 'полный', rows.at(-1)!.ssim.toFixed(3), '135x240', rows.at(-1)!.small.toFixed(3), rows.at(-1)!.small >= ACCEPT_SSIM ? 'да' : 'нет', f.missing.length ? `пропусков ${f.missing.length}` : '');
    console.log('   кадр: яркость', dFrame.luma, 'контраст', dFrame.contrast, 'насыщенность', dFrame.saturation, '· земля: яркость', dGround.luma, 'контраст', dGround.contrast, 'насыщенность', dGround.saturation, 'усиление к Studio', dGround.gain.join('/'));
  }
} finally { await r.close(); }
fs.writeFileSync(path.join(out, 'gaps.json'), JSON.stringify(gaps, null, 1));
// over all frames: how far own is from Studio in luma, contrast and saturation (own minus Studio)
const avg = (k: 'luma' | 'contrast' | 'saturation', w: 'dFrame' | 'dGround') => (rows.reduce((s, r) => s + ((r.stats as Record<string, Record<string, number>>)[w][k]), 0) / rows.length).toFixed(1);
console.log('в среднем по кадрам, свой минус Studio: кадр яркость', avg('luma', 'dFrame'), 'контраст', avg('contrast', 'dFrame'), 'насыщенность', avg('saturation', 'dFrame'), '· земля яркость', avg('luma', 'dGround'), 'контраст', avg('contrast', 'dGround'), 'насыщенность', avg('saturation', 'dGround'));
console.log(await comparisonSheet({ rows, out, title: opt('--title') ?? `${path.basename(path.dirname(path.dirname(build)))} · Studio сверху, свой рендер снизу`, note: 'Те же запечённые кадры, что проигрывала Studio.' }));
dropFrames(out, [...frames.flatMap(({ n }) => [`studio-${n}.png`, `own-${n}.png`]), 'sheet.html']);
