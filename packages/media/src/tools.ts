// The ready-made programs the finish may call: ffmpeg and ffprobe (decode, encode, overlay, LUT) and whisper.cpp (speech
// recognition). In the installed program their paths come from the `platform` package (bundled copies, M7); until then
// systemTools() finds them through SANCHO_* variables or PATH. Nothing else is called: no Python, no shell.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export interface MediaTools {
  ffmpeg: string;
  ffprobe: string;
  /** whisper.cpp command line program (whisper-cli); null when the machine has none */
  whisper: string | null;
  /** ggml model file for whisper.cpp; null when none is installed */
  whisperModel: string | null;
}

const EXE = process.platform === 'win32' ? '.exe' : '';

/** the first file named `name` (with .exe on Windows) in PATH, or null */
export function findInPath(name: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const dirs = (env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean);
  for (const d of dirs) {
    const p = path.join(d, name + EXE);
    try { if (fs.statSync(p).isFile()) return p; } catch { /* not here */ }
  }
  return null;
}

/** tools of this machine: SANCHO_FFMPEG, SANCHO_FFPROBE, SANCHO_WHISPER, SANCHO_WHISPER_MODEL, else PATH */
export function systemTools(env: NodeJS.ProcessEnv = process.env): MediaTools {
  const pick = (v: string | undefined, ...names: string[]) => {
    if (v) return fs.existsSync(v) ? v : null;
    for (const n of names) { const p = findInPath(n, env); if (p) return p; }
    return null;
  };
  const model = env.SANCHO_WHISPER_MODEL && fs.existsSync(env.SANCHO_WHISPER_MODEL) ? env.SANCHO_WHISPER_MODEL : null;
  return {
    ffmpeg: pick(env.SANCHO_FFMPEG, 'ffmpeg') ?? '',
    ffprobe: pick(env.SANCHO_FFPROBE, 'ffprobe') ?? '',
    whisper: pick(env.SANCHO_WHISPER, 'whisper-cli', 'whisper-cpp'),
    whisperModel: model,
  };
}

let cached: MediaTools | null = null;
/** the tools the finish runs with; stops with a clear message when ffmpeg or ffprobe is missing */
export function mediaTools(): MediaTools {
  cached ??= systemTools();
  if (!cached.ffmpeg || !cached.ffprobe) throw new Error('нет ffmpeg или ffprobe: программа ставит их в комплекте, в разработке задай SANCHO_FFMPEG и SANCHO_FFPROBE или добавь в PATH');
  return cached;
}
/** replace the tools (platform package, tests) */
export function setMediaTools(t: MediaTools | null): void { cached = t; }

export interface RunResult { stdout: Buffer; stderr: string }

/** run a tool with arguments (no shell); a non-zero exit is an error with the tool's own message */
export function runTool(exe: string, args: string[], o: { input?: Buffer | Uint8Array; cwd?: string; maxBuffer?: number } = {}): RunResult {
  const r = spawnSync(exe, args, { input: o.input, cwd: o.cwd, maxBuffer: o.maxBuffer ?? 2 ** 32 });
  if (r.error) throw new Error(`${path.basename(exe)}: ${r.error.message}`);
  const stderr = r.stderr ? r.stderr.toString('utf8') : '';
  if (r.status !== 0) throw new Error(`${path.basename(exe)} ${args.slice(0, 6).join(' ')}: код ${r.status}: ${stderr.slice(-1500)}`);
  return { stdout: r.stdout, stderr };
}

/** ffmpeg -version first line: part of every cache key that ffmpeg output feeds */
export function toolVersion(exe: string): string {
  const r = spawnSync(exe, ['-version'], { encoding: 'utf8' });
  return (r.stdout ?? '').split('\n')[0]?.trim() || 'unknown';
}
