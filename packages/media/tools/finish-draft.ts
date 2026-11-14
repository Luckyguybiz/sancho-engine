// A draft from a finished picture with the own finish (no Python): words, voice and accent from the plan document,
// frames and rate from the picture itself, white flashes from the solved shots inside the picture, catalog music and
// sounds, a LUT only when one is given. Writes the draft, the work folder and draft.json next to it. Never a release.
//
//   node packages/media/tools/finish-draft.ts --plan PLAN.json --picture PICTURE.mp4 --out DRAFT.mp4
//     [--solved SOLVED.json] [--start 0] [--lut FILE.cube] [--sharpen studio|engine|none] [--catalog FILE] [--sfx CUES.json]
import fs from 'node:fs';
import path from 'node:path';
import { finish, finishKey, probe, mediaTools, readCues, CAPTION_FONT, type FinishInput } from '../src/index.ts';

const argv = process.argv.slice(2);
const opt = (k: string, d?: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const need = (k: string) => { const v = opt(k); if (!v) throw new Error(`нужен --${k}`); return v; };

const planFile = path.resolve(need('plan')), picture = path.resolve(need('picture')), out = path.resolve(need('out'));
if (fs.existsSync(out)) throw new Error(`${out} уже есть: черновики не затираются`);
const base = path.dirname(planFile);
const plan = JSON.parse(fs.readFileSync(planFile, 'utf8')) as { voice_map: string; voice: string; accent?: string; start?: number; sfx_cues?: string; music?: string };
const tools = mediaTools();
const info = probe(tools, picture);
const fps = Math.round(info.fps), frames = info.frames;
const start = Number(opt('start', String(plan.start ?? 0)));
const end = start + frames / fps;
const vm = JSON.parse(fs.readFileSync(path.resolve(base, plan.voice_map), 'utf8')) as { lines: { words: { word: string; start: number; end: number }[] }[] };
const words = vm.lines.flatMap((l) => l.words).filter((w) => w.start >= start - 1e-6 && w.start < end).map((w) => ({ word: w.word, start: w.start - start, end: w.end - start }));
const solvedFile = opt('solved');
const flashes = solvedFile
  ? (JSON.parse(fs.readFileSync(path.resolve(solvedFile), 'utf8')).shots as { t0: number; _flash?: boolean }[]).filter((s) => s._flash && s.t0 >= start && Math.round((s.t0 - start) * fps) < frames).map((s) => s.t0 - start) // a flash on a frame the picture has
  : [];
const root = path.resolve(base, '../../../..'); // production/<scripts>/<slug>/engine -> project root
const sfxFile = opt('sfx') ?? (plan.sfx_cues ? path.resolve(base, plan.sfx_cues) : null);
const work = out.replace(/\.mp4$/, '-work');
const inp: FinishInput = {
  picture, fps, frames, words, accent: plan.accent, voice: path.resolve(base, plan.voice), voiceStart: start,
  music: plan.music ? path.resolve(base, plan.music) : null, sfxCues: sfxFile ? readCues(JSON.parse(fs.readFileSync(sfxFile, 'utf8'))) : [],
  catalog: path.resolve(opt('catalog', path.join(root, 'library/audio/sources-catalog.json'))!), font: CAPTION_FONT,
  lut: opt('lut') ? path.resolve(opt('lut')!) : null, sharpen: (opt('sharpen', 'engine') as FinishInput['sharpen']), flashes,
  threads: 4, out: `${out}.tmp-${process.pid}.mp4`, work,
};
const key = finishKey(inp, tools);
const r = finish(inp, tools);
fs.renameSync(inp.out, out);
const report = {
  draft: path.basename(out), key, picture: { file: picture, fps, frames, seconds: frames / fps }, clip: { start, end },
  words: words.length, flashes, lut: inp.lut, sharpen: inp.sharpen, music: r.music, sfx: r.mix.sfx,
  checked_after_encode: { frames: r.info.frames, width: r.info.width, height: r.info.height, videoS: r.info.videoS, audioS: r.info.audioS, audio_minus_video_s: r.info.audioS === null ? null : Number((r.info.audioS - r.info.videoS).toFixed(4)) },
  loudness: r.mix.master, voiceOverPauseDb: r.mix.balance.voiceOverPauseDb, captions: r.captions.blocks.length, seconds: r.seconds,
};
fs.writeFileSync(out.replace(/\.mp4$/, '.json'), JSON.stringify(report, null, 1));
console.log(JSON.stringify(report, null, 1));
