// finish(): picture + voice + words -> the release file, on own code with the bundled ffmpeg as the only program.
// Captions (own raster), mix and master (own DSP and EBU R128 meter), then one ffmpeg encode: frame rate and size, the
// one-frame flashes of location changes (the reference's magenta), the LUT grade (the one place it is applied), sharpening, the caption bands over
// the graded picture (captions are not graded), x264 CRF 17 preset slow BT.709, AAC 320k 48 kHz. The file is checked
// after the encode: frames, size, sound as long as the picture (6.1, 8.1, 3.7). Old path: tools/finish (Python).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { decodeAudio, fit, resample, writeWav, SR } from './audio.ts';
import { writeCaptions, REFS_STYLE, type CapWord, type CaptionManifest } from './captions.ts';
import { catalogFile, loadCatalog, DEFAULT_MUSIC, MUSIC_LOOPS, type Catalog } from './catalog.ts';
import { master, PRESETS, type MixReport } from './mix.ts';
import { extendMusic, findLoop } from './music.ts';
import { placeSfx, type SfxCue } from './sfx.ts';
import { readCube } from './lut.ts';
import { probe, type MediaInfo } from './probe.ts';
import { mediaTools, type MediaTools } from './tools.ts';

export const SHARPEN = { studio: 'unsharp=5:5:0.8:5:5:0', engine: 'unsharp=5:5:0.4:5:5:0', none: '' } as const;

export interface FinishInput {
  picture: string;                 // the picture without captions, grade or sound
  fps: number;
  frames: number;                  // whole frames of the clip: the final has exactly these
  words: CapWord[];                // caption words, seconds from the clip start (the voice map words of the clip)
  accent?: string;                 // regex alternation of accent words
  voice: string;                   // voice track (wav), paced
  voiceStart: number;              // clip start inside the voice track, seconds
  music?: string | null;           // catalog id or a file of the catalog; default numbers-temporex-loop18
  sfxCues?: SfxCue[];              // catalog sounds, times in the voice track
  catalog: string;                 // library/audio/sources-catalog.json
  font: string;                    // library/fonts/Montserrat-Black.ttf
  lut: string | null;              // .cube; null: no grade
  sharpen: keyof typeof SHARPEN;
  flashes?: number[];              // clip seconds of the one-frame flash on a location change
  /** the colour of the flash frame, RRGGBB (the plan's rule flash_color); left out: the reference's magenta, FA25FA
   *  (Gneef IbGoMtWk6-0 has 19 one-frame magenta flashes in 130 s and no white one; coordinator 15 Nov). One opaque
   *  frame drawn after the grade, so it is the colour asked for, not a graded one. */
  flashColor?: string;
  preset?: keyof typeof PRESETS;
  crf?: 17 | 18;
  x264Preset?: 'slow' | 'medium' | 'ultrafast'; // slow for every final; faster only for tests and previews
  threads?: number;
  out: string;                     // the final file (the caller passes a temporary name and renames after its checks)
  work: string;                    // work folder: captions, mix.wav, reports
}

export interface FinishResult {
  out: string; info: MediaInfo; captions: CaptionManifest; mix: MixReport; music: string;
  seconds: { captions: number; mix: number; encode: number; total: number };
}

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** the music file of a finish: a catalog id, or a path that must be a catalog file (C3: one music, ours by default) */
export function resolveMusic(cat: Catalog, music: string | null | undefined): { id: string; file: string } {
  const want = music ?? DEFAULT_MUSIC;
  if (cat.assets.has(want)) return { id: want, file: catalogFile(cat, want, 'music') };
  const abs = path.resolve(want);
  for (const [id, a] of cat.assets) {
    if (a.media_kind !== 'music') continue;
    let f: string;
    try { f = catalogFile(cat, id, 'music'); } catch { continue; }
    if (path.resolve(f) === abs) return { id, file: f };
  }
  throw new Error(`музыка ${want} не из каталога: одна музыка на ролик, наша ${DEFAULT_MUSIC}, другая только по слову Никиты (3.3)`);
}

/** everything that decides the final's bytes, for the stage key (audit K2): file contents, settings, own sources, ffmpeg */
export function finishKey(inp: FinishInput, tools: MediaTools = mediaTools()): string {
  const h = crypto.createHash('sha256');
  const file = (p: string | null | undefined) => { if (p) h.update(crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')); else h.update('none'); };
  const cat = loadCatalog(inp.catalog);
  const music = resolveMusic(cat, inp.music);
  for (const p of [inp.picture, inp.voice, inp.font, inp.lut, music.file, inp.catalog]) file(p);
  for (const c of inp.sfxCues ?? []) file(catalogFile(cat, c.id, 'sfx'));
  h.update(JSON.stringify({ fps: inp.fps, frames: inp.frames, words: inp.words, accent: inp.accent ?? '', voiceStart: inp.voiceStart, sfx: inp.sfxCues ?? [], sharpen: inp.sharpen, flashes: inp.flashes ?? [], flashColor: flashColorOf(inp.flashColor), preset: inp.preset ?? 'refs', crf: inp.crf ?? 17, x264: inp.x264Preset ?? 'slow' }));
  for (const f of fs.readdirSync(HERE).filter((f) => f.endsWith('.ts') && !f.startsWith('_')).sort()) h.update(f).update(fs.readFileSync(path.join(HERE, f)));
  h.update(tools.ffmpegVersion());
  return h.digest('hex');
}

/** the ffmpeg filter graph of the encode */
/** the reference's flash frame (Gneef IbGoMtWk6-0): magenta 250 37 250 */
export const REFERENCE_FLASH = 'FA25FA';

/** a flash colour as ffmpeg takes it (0xRRGGBB); refuses anything but six hex digits */
export function flashColorOf(c?: string | null): string {
  const hex = (c ?? REFERENCE_FLASH).trim().replace(/^(#|0x)/i, '');
  if (!/^[0-9a-f]{6}$/i.test(hex)) throw new Error(`цвет вспышки «${c}»: нужны шесть шестнадцатеричных цифр, например FA25FA`);
  return `0x${hex.toUpperCase()}`;
}

export function encodeGraph(o: { fps: number; flashes: number[]; lut: boolean; sharpen: keyof typeof SHARPEN; overlayY: number; flashColor?: string }): string {
  const v = [`fps=${o.fps}`, 'scale=1080:1920:flags=lanczos'];
  if (o.lut) v.push('lut3d=file=grade.cube:interp=tetrahedral');
  if (SHARPEN[o.sharpen]) v.push(SHARPEN[o.sharpen]);
  // one opaque frame after the grade: the flash is the colour asked for, not a graded one
  const color = flashColorOf(o.flashColor);
  for (const t0 of o.flashes) v.push(`drawbox=x=0:y=0:w=iw:h=ih:color=${color}:t=fill:enable='between(t,${t0.toFixed(3)},${(t0 + 1 / o.fps - 0.001).toFixed(3)})'`);
  v.push('format=yuv420p');
  return `[0:v]${v.join(',')}[v0];[1:v]fps=${o.fps},format=rgba[cap];[v0][cap]overlay=0:${o.overlayY}:eof_action=pass:format=auto,format=yuv420p[v1]`;
}

export function finish(inp: FinishInput, tools: MediaTools = mediaTools()): FinishResult {
  const t0 = Date.now();
  if (inp.crf && (inp.crf < 17 || inp.crf > 18)) throw new Error('правило проекта: финал CRF 17-18');
  if (!Number.isInteger(inp.frames) || inp.frames <= 0) throw new Error(`кадров ${inp.frames}: нужна длина в целых кадрах`);
  fs.mkdirSync(inp.work, { recursive: true });
  const dur = inp.frames / inp.fps;
  // 1. captions
  const capDir = path.join(inp.work, 'captions');
  fs.rmSync(capDir, { recursive: true, force: true });
  const captions = writeCaptions(capDir, inp.words, { fps: inp.fps, frames: inp.frames, font: inp.font, accent: inp.accent, style: REFS_STYLE });
  const t1 = Date.now();
  // 2. mix: the voice clip, one catalog music looped to the length, catalog sounds on their frames; exactly frames / fps
  const samples = Math.round(dur * SR);
  const cat = loadCatalog(inp.catalog);
  const music = resolveMusic(cat, inp.music);
  const voice = decodeAudio(tools, inp.voice, { rate: SR, channels: 1, start: inp.voiceStart, dur });
  // looped at the track's own rate (the loop is exact there), then resampled to the mix rate
  const native = probe(tools, music.file, false).audioRate ?? SR;
  const raw = decodeAudio(tools, music.file, { rate: native, channels: 2 });
  const lp = MUSIC_LOOPS[music.id];
  const loop = lp ? findLoop(raw, lp.periodS) : null;
  if (lp && !loop) throw new Error(`музыка ${music.id}: петля не найдена в файле`);
  const ext = resample(tools, extendMusic(raw, Math.ceil(dur * native) + native, loop), SR);
  const m = { rate: SR, ch: ext.ch.map((c) => fit(c, samples)) };
  const sfx = inp.sfxCues?.length
    ? placeSfx(samples, SR, inp.fps, inp.voiceStart, inp.sfxCues, (id) => decodeAudio(tools, catalogFile(cat, id, 'sfx'), { rate: SR, channels: 1 }).ch[0])
    : undefined;
  const mixed = master({ voice: voice.ch[0], music: m, sfx, samples, rate: SR, preset: PRESETS[inp.preset ?? 'refs'] });
  const mixFile = path.join(inp.work, 'mix.wav');
  writeWav(mixFile, mixed.out, 'pcm24');
  fs.writeFileSync(path.join(inp.work, 'mix.json'), JSON.stringify({ music: music.id, loop, ...mixed.report }, null, 1));
  if (!mixed.report.pass) throw new Error(`звук: громкость ${mixed.report.master.I} LUFS, пик ${mixed.report.master.TP} dBTP, цель ${mixed.report.target.I} и не выше ${mixed.report.target.tp} (3.5)`);
  const t2 = Date.now();
  // 3. encode
  if (inp.lut) { readCube(inp.lut); fs.copyFileSync(inp.lut, path.join(inp.work, 'grade.cube')); }
  const graph = encodeGraph({ fps: inp.fps, flashes: inp.flashes ?? [], lut: !!inp.lut, sharpen: inp.sharpen, overlayY: captions.overlayY, flashColor: inp.flashColor });
  const args = ['-nostdin', '-v', 'error', '-y', '-t', dur.toFixed(6), '-i', path.resolve(inp.picture),
    '-f', 'concat', '-safe', '0', '-i', path.join(capDir, 'captions.ffconcat'), '-i', mixFile,
    '-filter_complex', graph, '-map', '[v1]', '-map', '2:a',
    '-c:v', 'libx264', '-preset', inp.x264Preset ?? 'slow', '-crf', String(inp.crf ?? 17), '-pix_fmt', 'yuv420p',
    '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv',
    '-c:a', 'aac', '-b:a', '320k', '-ar', '48000', '-ac', '2'];
  if (inp.threads) args.push('-threads', String(inp.threads));
  args.push('-t', dur.toFixed(6), '-shortest', '-movflags', '+faststart', path.resolve(inp.out));
  tools.run('ffmpeg', args, { cwd: inp.work });
  const t3 = Date.now();
  // 4. the file as it came out
  const info = probe(tools, inp.out);
  const bad: string[] = [];
  if (info.frames !== inp.frames) bad.push(`6.1 кадров ${info.frames} при ${inp.frames}`);
  if (info.width !== 1080 || info.height !== 1920) bad.push(`8.1 размер ${info.width}x${info.height}`);
  if (info.audioS === null || Math.abs(info.audioS - info.videoS) > 1 / inp.fps + 1e-3) bad.push(`3.7 звук ${info.audioS} с, картинка ${info.videoS} с`);
  if (bad.length) throw new Error(`финиш: ${bad.join('; ')}`);
  const res: FinishResult = { out: inp.out, info, captions, mix: mixed.report, music: music.id, seconds: { captions: (t1 - t0) / 1000, mix: (t2 - t1) / 1000, encode: (t3 - t2) / 1000, total: (Date.now() - t0) / 1000 } };
  fs.writeFileSync(path.join(inp.work, 'finish.json'), JSON.stringify({ ...res, captions: { blocks: captions.blocks.length, overlayY: captions.overlayY, font: captions.font } }, null, 1));
  return res;
}
