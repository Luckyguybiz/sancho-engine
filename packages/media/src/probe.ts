// What a media file holds (ffprobe, parsed here): video size, rate, counted frames, stream durations.
import { runTool, type MediaTools } from './tools.ts';

export interface MediaInfo { frames: number; width: number; height: number; fps: number; videoS: number; audioS: number | null; audioRate: number | null; audioChannels: number | null; durationS: number }

export function probe(tools: MediaTools, file: string, countFrames = true): MediaInfo {
  const args = ['-v', 'error'];
  if (countFrames) args.push('-count_frames');
  args.push('-show_entries', 'stream=codec_type,width,height,r_frame_rate,nb_read_frames,nb_frames,duration,sample_rate,channels:format=duration', '-of', 'json', file);
  const j = JSON.parse(runTool(tools.ffprobe, args).stdout.toString('utf8'));
  const v = j.streams.find((s: { codec_type: string }) => s.codec_type === 'video');
  const a = j.streams.find((s: { codec_type: string }) => s.codec_type === 'audio');
  const [n, d] = v ? String(v.r_frame_rate).split('/').map(Number) : [0, 1];
  return {
    frames: v ? Number(v.nb_read_frames ?? v.nb_frames) || 0 : 0, width: v?.width ?? 0, height: v?.height ?? 0, fps: d ? n / d : n,
    videoS: v ? Number(v.duration) || 0 : 0, audioS: a ? Number(a.duration) : null,
    audioRate: a ? Number(a.sample_rate) : null, audioChannels: a ? Number(a.channels) : null, durationS: Number(j.format?.duration) || 0,
  };
}
