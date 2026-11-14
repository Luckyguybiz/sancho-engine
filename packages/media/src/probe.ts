// What a media file holds (ffprobe, parsed here): video size, rate, counted frames, stream durations.
import type { MediaTools } from './tools.ts';
import { decodeAudio } from './audio.ts';
import { measureLoudness, samplePeak, type Loudness } from './loudness.ts';

export interface MediaInfo { frames: number; width: number; height: number; fps: number; videoS: number; audioS: number | null; audioRate: number | null; audioChannels: number | null; durationS: number }

export function probe(tools: MediaTools, file: string, countFrames = true): MediaInfo {
  const args = ['-v', 'error'];
  if (countFrames) args.push('-count_frames');
  args.push('-show_entries', 'stream=codec_type,width,height,r_frame_rate,nb_read_frames,nb_frames,duration,sample_rate,channels:format=duration', '-of', 'json', file);
  const j = JSON.parse(tools.run('ffprobe', args));
  const v = j.streams.find((s: { codec_type: string }) => s.codec_type === 'video');
  const a = j.streams.find((s: { codec_type: string }) => s.codec_type === 'audio');
  const [n, d] = v ? String(v.r_frame_rate).split('/').map(Number) : [0, 1];
  return {
    frames: v ? Number(v.nb_read_frames ?? v.nb_frames) || 0 : 0, width: v?.width ?? 0, height: v?.height ?? 0, fps: d ? n / d : n,
    videoS: v ? Number(v.duration) || 0 : 0, audioS: a ? Number(a.duration) : null,
    audioRate: a ? Number(a.sample_rate) : null, audioChannels: a ? Number(a.channels) : null, durationS: Number(j.format?.duration) || 0,
  };
}

/**
 * Loudness of a finished file by own EBU R128 meter (requirement 3.5): integrated LUFS, true peak dBTP, LRA and the
 * sample peak, on the decoded stereo sound at 48 kHz. Null when the file has no sound. The one loudness measure of the
 * product: finish(), the gates of a final and the acceptance use it.
 */
export function fileLoudness(tools: MediaTools, file: string): (Loudness & { samplePeak: number }) | null {
  const info = probe(tools, file, false);
  if (info.audioS === null) return null;
  const p = decodeAudio(tools, file, { rate: 48000, channels: 2 });
  const l = measureLoudness(p);
  return { I: Number(l.I.toFixed(2)), TP: Number(l.TP.toFixed(2)), LRA: Number(l.LRA.toFixed(1)), samplePeak: Number(samplePeak(p).toFixed(2)) };
}
