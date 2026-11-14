// Checks of a finished file that need no Studio (the second contour inside the build): frames and size (6.1, 8.1), sound
// as long as the picture (3.7), loudness and true peak (3.5). Each failure is a finding with its requirement number.
// The file is read by @sancho/media (the bundled ffprobe and ffmpeg through @sancho/platform), the loudness measured by
// its own EBU R128 meter: no system program.
import { mediaTools, probe, fileLoudness, type MediaTools } from '@sancho/media';
import type { GateFinding } from '@sancho/schema';

export interface MediaInfo { frames: number; width: number; height: number; fps: number; videoS: number; audioS: number | null }

export function probeMedia(file: string, tools: MediaTools = mediaTools()): MediaInfo {
  const i = probe(tools, file);
  if (!i.width) throw new Error(`${file}: нет видеопотока`);
  return { frames: i.frames, width: i.width, height: i.height, fps: i.fps, videoS: i.videoS, audioS: i.audioS };
}

/** integrated loudness (LUFS) and true peak (dBTP) of the file's sound: media's fileLoudness, the one measure of a
 *  finished file (the finish masters by the same meter); a file without sound has none */
export function loudness(file: string, tools: MediaTools = mediaTools()): { lufs: number; tp: number } | null {
  const m = fileLoudness(tools, file);
  return m ? { lufs: m.I, tp: m.TP } : null;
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
