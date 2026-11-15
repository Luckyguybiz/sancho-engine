// The ready-made programs the finish may call: ffmpeg and ffprobe (decode, encode, overlay, LUT) and whisper.cpp (speech
// recognition), always through @sancho/platform (the bundled copies in the installed program; in a source tree the
// vendored ones or, failing that, the system's). Nothing else is started: no Python, no shell. MediaTools is the narrow
// door the package uses, so a test can hand in its own.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hasProgram, programPath, runProgram, spawnProgram, vendorDir, ffmpegVersion } from '@sancho/platform';

export type MediaProgram = 'ffmpeg' | 'ffprobe' | 'whisper';
export type Spawned = ReturnType<typeof spawnProgram>;

export interface MediaTools {
  /** run to the end, standard output as text; a non-zero exit throws with the program's own message */
  run(p: MediaProgram, args: string[], o?: { input?: Uint8Array; cwd?: string }): string;
  /** start with pipes (streaming decode) */
  stream(p: MediaProgram, args: string[]): Spawned;
  has(p: MediaProgram): boolean;
  /** ggml model for whisper.cpp, or null */
  whisperModel: string | null;
  /** first line of ffmpeg -version: part of every cache key that ffmpeg output feeds */
  ffmpegVersion(): string;
  /** the file of a bundled program, when the tools know it (the recogniser's identity is its content, asr.ts) */
  programFile?(p: MediaProgram): string | null;
}

/** the whisper.cpp model: SANCHO_WHISPER_MODEL, else the bundled ggml-small-q5_1.bin */
export function whisperModelPath(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.SANCHO_WHISPER_MODEL) return fs.existsSync(env.SANCHO_WHISPER_MODEL) ? env.SANCHO_WHISPER_MODEL : null;
  const p = path.join(vendorDir(), 'models', 'ggml-small-q5_1.bin');
  return fs.existsSync(p) ? p : null;
}

/** the tools of @sancho/platform */
export function systemTools(): MediaTools {
  return {
    run: (p, args, o = {}) => runProgram(p, args, { input: o.input, cwd: o.cwd, maxBuffer: 1 << 30 }),
    stream: (p, args) => spawnProgram(p, args, { stdio: ['ignore', 'pipe', 'pipe'] }),
    has: (p) => hasProgram(p),
    whisperModel: whisperModelPath(),
    ffmpegVersion: () => ffmpegVersion(),
    programFile: (p) => (hasProgram(p) ? programPath(p) : null),
  };
}

let cached: MediaTools | null = null;
/** the tools the finish runs with; stops with a clear message when ffmpeg or ffprobe is missing */
export function mediaTools(): MediaTools {
  cached ??= systemTools();
  if (!cached.has('ffmpeg') || !cached.has('ffprobe')) throw new Error('нет ffmpeg или ffprobe: программа ставит их в комплекте (node packages/desktop/tools/vendor.ts fetch в дереве исходников)');
  return cached;
}
/** replace the tools (tests) */
export function setMediaTools(t: MediaTools | null): void { cached = t; }

/** a fresh temporary folder for one run of a program, removed by the caller */
export function scratchDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), `sancho-media-${prefix}-`));
}
