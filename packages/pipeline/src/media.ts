// Checks of a finished file that need no Studio (the second contour inside the build): frames and size (6.1, 8.1), sound
// as long as the picture (3.7), loudness and true peak (3.5). Each failure is a finding with its requirement number.
import { execFileSync, spawnSync } from 'node:child_process';
import type { GateFinding } from '@sancho/schema';

export interface MediaInfo { frames: number; width: number; height: number; fps: number; videoS: number; audioS: number | null }

export function probeMedia(file: string): MediaInfo {
  const j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=codec_type,width,height,r_frame_rate,nb_read_frames,duration', '-of', 'json', file], { encoding: 'utf8' }));
  const v = j.streams.find((s: { codec_type: string }) => s.codec_type === 'video');
  const a = j.streams.find((s: { codec_type: string }) => s.codec_type === 'audio');
  if (!v) throw new Error(`${file}: no video stream`);
  const [n, d] = String(v.r_frame_rate).split('/').map(Number);
  return { frames: Number(v.nb_read_frames) || 0, width: v.width, height: v.height, fps: d ? n / d : n, videoS: Number(v.duration) || 0, audioS: a ? Number(a.duration) : null };
}

/** integrated loudness (LUFS) and true peak (dBTP) of the file's sound */
export function loudness(file: string): { lufs: number; tp: number } {
  // loudnorm prints its measurement on stderr
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'loudnorm=print_format=json', '-f', 'null', '-'], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`loudnorm failed on ${file}`);
  return parseLoudnorm(`${r.stdout}\n${r.stderr}`);
}
export function parseLoudnorm(text: string): { lufs: number; tp: number } {
  const m = /\{[^{}]*"input_i"[^{}]*\}/s.exec(text);
  if (!m) throw new Error('loudnorm: no measurement');
  const j = JSON.parse(m[0]);
  return { lufs: Number(j.input_i), tp: Number(j.input_tp) };
}

export interface FinalRules { width: number; height: number; lufs: number; lufsTol: number; tpMax: number }
export const FINAL_RULES: FinalRules = { width: 1080, height: 1920, lufs: -15, lufsTol: 1, tpMax: -1 };

/** findings for a finished file against the frames the plan has */
export function finalFindings(info: MediaInfo, want: { frames: number; fps: number }, loud: { lufs: number; tp: number } | null, R: FinalRules = FINAL_RULES): GateFinding[] {
  const out: GateFinding[] = [];
  const add = (requirement: string, text: string) => out.push({ gate: 'final', requirement, severity: 'error', text });
  if (info.frames !== want.frames) add('6.1', `кадров ${info.frames} при ${want.frames} по плану`);
  if (info.width !== R.width || info.height !== R.height) add('8.1', `размер ${info.width}x${info.height}, нужен ${R.width}x${R.height}`);
  if (info.audioS === null) add('3.7', 'в финале нет звука');
  else if (Math.abs(info.audioS - info.videoS) > 1 / want.fps + 1e-3) add('3.7', `звук ${info.audioS.toFixed(3)} с, картинка ${info.videoS.toFixed(3)} с`);
  if (loud) {
    if (Math.abs(loud.lufs - R.lufs) > R.lufsTol) add('3.5', `громкость ${loud.lufs} LUFS, цель ${R.lufs} с допуском ${R.lufsTol}`);
    if (loud.tp > R.tpMax) add('3.5', `пик ${loud.tp} dBTP выше ${R.tpMax}`);
  }
  return out;
}
