// Programs the product runs: ffmpeg and ffprobe (encoding, probing), whisper.cpp (speech recognition), Chrome (only
// the development and test renderer; the installed program renders in its own Chromium). The single place that starts
// them: elsewhere nobody calls child_process with a program name (tests/regressions/no-system-programs.test.ts).
//
// Where a program comes from, in order:
//  1. SANCHO_FFMPEG, SANCHO_FFPROBE, SANCHO_WHISPER, SANCHO_CHROME (a path the user set on purpose);
//  2. the bundled copy in vendorDir()/bin (Resources/vendor in the installed program, .cache/vendor/<target> in a tree);
//  3. in a source tree only: the system copy (PATH, standard Chrome folders), reported as such by the self-test.
// The installed program never falls back to the system: a missing bundled program is an error with its name.

import { spawn, spawnSync, type ChildProcess, type SpawnOptions } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { currentOs, exe, type Os } from './os.ts';
import { isPackaged, vendorDir } from './paths.ts';

export type Program = 'ffmpeg' | 'ffprobe' | 'whisper' | 'chrome';
export type Source = 'env' | 'bundled' | 'system';

export interface ProgramInfo { name: Program; path: string; source: Source }

const ENV: Record<Program, string> = { ffmpeg: 'SANCHO_FFMPEG', ffprobe: 'SANCHO_FFPROBE', whisper: 'SANCHO_WHISPER', chrome: 'SANCHO_CHROME' };
const FILE: Record<Exclude<Program, 'chrome'>, string> = { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe', whisper: 'whisper-cli' };

export class MissingProgramError extends Error {
  readonly program: Program;
  constructor(program: Program, detail: string) {
    super(`нет программы ${program}: ${detail}`);
    this.program = program;
  }
}

/** Standard install folders of Google Chrome and Chromium, for the development renderer. */
export function chromeCandidates(sys: Os = currentOs()): string[] {
  if (sys === 'mac') return ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium', path.join(os.homedir(), 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome')];
  if (sys === 'win') return [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter((d): d is string => !!d).map((d) => path.join(d, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  return ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
}

/** First match of a command on PATH (with PATHEXT on Windows), without starting anything. */
export function onPath(name: string, sys: Os = currentOs()): string | null {
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  const names = sys === 'win' ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';').map((e) => name + e.toLowerCase()).concat([name]) : [name];
  for (const d of dirs) for (const n of names) {
    const p = path.join(d, n);
    try { if (fs.statSync(p).isFile()) return p; } catch { /* not here */ }
  }
  return null;
}

/** Where a program is and where it came from, or a MissingProgramError that says what to do. */
export function locate(name: Program): ProgramInfo {
  const env = process.env[ENV[name]];
  const bundled = name === 'chrome' ? null : path.join(vendorDir(), 'bin', exe(FILE[name]));
  if (env) {
    if (!fs.existsSync(env)) throw new MissingProgramError(name, `${ENV[name]}=${env}, такого файла нет`);
    // the shell points SANCHO_FFMPEG at the bundled copy for modules that still read the variable
    return { name, path: env, source: bundled && path.resolve(env) === path.resolve(bundled) ? 'bundled' : 'env' };
  }
  const packaged = isPackaged();
  if (name === 'chrome') {
    if (packaged) throw new MissingProgramError(name, 'установленная программа рисует во встроенном Chromium, внешний Chrome ей не нужен');
    const hit = chromeCandidates().find((p) => fs.existsSync(p));
    if (!hit) throw new MissingProgramError(name, `Chrome не найден (${chromeCandidates().join(', ')}). Укажи путь в SANCHO_CHROME`);
    return { name, path: hit, source: 'system' };
  }
  if (bundled && fs.existsSync(bundled)) return { name, path: bundled, source: 'bundled' };
  if (packaged) throw new MissingProgramError(name, `в комплекте программы нет ${bundled}: установка повреждена, поставь её заново`);
  const sys = onPath(FILE[name]) ?? (name === 'whisper' ? onPath('whisper-cpp') : null);
  if (sys) return { name, path: sys, source: 'system' };
  throw new MissingProgramError(name, `нет ни комплектной копии (${bundled}: node packages/desktop/tools/vendor.ts fetch), ни системной`);
}

/** Path of a program, for callers that only need the path. */
export function programPath(name: Program): string {
  return locate(name).path;
}

/** Is the program there (bundled, set or, in a tree, on the system)? */
export function hasProgram(name: Program): boolean {
  try { locate(name); return true; } catch { return false; }
}

export interface RunOptions { cwd?: string; env?: NodeJS.ProcessEnv; input?: string | Uint8Array; timeoutMs?: number; maxBuffer?: number }

/** SANCHO_PROGRAM_LOG=<file>: every program and system tool platform starts is written there as a JSON line (what,
 *  which file, when). The install check uses it to show that the installed program starts only its bundled copies. */
function logStart(kind: 'program' | 'system', name: string, file: string): void {
  const log = process.env.SANCHO_PROGRAM_LOG;
  if (!log) return;
  try { fs.appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), kind, name, path: file, pid: process.pid }) + '\n'); } catch { /* the log is a witness, never a reason to fail */ }
}

/** Run a program to the end and return its standard output; a non-zero exit throws with the tail of its errors. */
export function runProgram(name: Program, args: string[], o: RunOptions = {}): string {
  const file = programPath(name);
  logStart('program', name, file);
  const r = spawnSync(file, args, { cwd: o.cwd, env: o.env ?? process.env, input: o.input, timeout: o.timeoutMs, maxBuffer: o.maxBuffer ?? 256 << 20, encoding: 'utf8', windowsHide: true });
  if (r.error) throw new Error(`${name}: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`${name} завершился с кодом ${r.status}: ${(r.stderr ?? '').slice(-800)}`);
  return r.stdout;
}

/** Run a program to the end, never throwing on its exit code: status, standard output and errors. */
export function tryProgram(name: Program, args: string[], o: RunOptions = {}): { status: number | null; stdout: string; stderr: string } {
  const file = programPath(name);
  logStart('program', name, file);
  const r = spawnSync(file, args, { cwd: o.cwd, env: o.env ?? process.env, input: o.input, timeout: o.timeoutMs, maxBuffer: o.maxBuffer ?? 256 << 20, encoding: 'utf8', windowsHide: true });
  if (r.error) throw new Error(`${name}: ${r.error.message}`);
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** Start a program with pipes (streaming encoders, long recognitions); the caller owns the process. */
export function spawnProgram(name: Program, args: string[], o: SpawnOptions = {}): ChildProcess {
  const file = programPath(name);
  logStart('program', name, file);
  return spawn(file, args, { windowsHide: true, ...o });
}

export type SystemTool = 'vm_stat' | 'system_profiler' | 'security' | 'reg' | 'nvidia-smi' | 'git' | 'cp';

/** Absolute paths of the system tools platform asks, so a planted file of the same name in the current folder or on
 *  PATH is never run. git is a development tool of a source tree (the installed program has its build stamp). */
export function systemToolPath(tool: SystemTool, sys: Os = currentOs()): string | null {
  const root = process.env.SystemRoot ?? process.env.windir ?? 'C:\\Windows';
  const first = (list: string[]) => list.find((p) => fs.existsSync(p)) ?? null;
  switch (tool) {
    case 'vm_stat': return sys === 'mac' ? '/usr/bin/vm_stat' : null;
    case 'system_profiler': return sys === 'mac' ? '/usr/sbin/system_profiler' : null;
    case 'security': return sys === 'mac' ? '/usr/bin/security' : null;
    case 'cp': return sys === 'mac' ? '/bin/cp' : null;
    case 'reg': return sys === 'win' ? path.join(root, 'System32', 'reg.exe') : null;
    case 'nvidia-smi':
      if (sys === 'win') return first([path.join(root, 'System32', 'nvidia-smi.exe'), path.join(process.env.ProgramW6432 ?? process.env.PROGRAMFILES ?? 'C:\\Program Files', 'NVIDIA Corporation', 'NVSMI', 'nvidia-smi.exe')]);
      return sys === 'linux' ? first(['/usr/bin/nvidia-smi']) : null;
    case 'git':
      if (isPackaged()) return null;
      return sys === 'mac' ? first(['/usr/bin/git', '/opt/homebrew/bin/git', '/usr/local/bin/git']) : onPath('git', sys);
  }
}

/** Run a tool of the operating system for platform's own questions (memory, video cards, the Keychain, the commit of a
 *  tree); null when it is missing or fails. partial keeps the output of a tool that stopped with an error after
 *  printing what we need (reg query /s meets a key it may not read). Runs in the temp folder. Not for product programs. */
export function systemTool(tool: SystemTool, args: string[], o: { input?: string; timeoutMs?: number; partial?: boolean } = {}): string | null {
  const cmd = systemToolPath(tool);
  if (!cmd || !fs.existsSync(cmd)) return null;
  logStart('system', tool, cmd);
  const r = spawnSync(cmd, args, { cwd: os.tmpdir(), encoding: 'utf8', input: o.input, timeout: o.timeoutMs ?? 15000, stdio: [o.input === undefined ? 'ignore' : 'pipe', 'pipe', 'ignore'], windowsHide: true, maxBuffer: 32 << 20 });
  if (r.error) return null;
  if (r.status === 0 || (o.partial && r.stdout)) return r.stdout;
  return null;
}

let encodersCache: string | null = null;
/** `ffmpeg -encoders` once per process; empty when there is no ffmpeg. */
export function encoders(): string {
  if (encodersCache === null) {
    try { encodersCache = runProgram('ffmpeg', ['-hide_banner', '-encoders']); } catch { encodersCache = ''; }
  }
  return encodersCache;
}

/** Hardware H.264 encoders this system can have, in order of preference. */
export function hardwareEncoders(sys: Os = currentOs()): string[] {
  return sys === 'mac' ? ['h264_videotoolbox'] : sys === 'win' ? ['h264_nvenc', 'h264_qsv', 'h264_amf'] : ['h264_nvenc', 'h264_vaapi'];
}

/** Hardware H.264 encoder that ffmpeg offers on this machine, or null (then libx264). Being compiled in does not mean
 *  the card is there (NVENC without an NVIDIA card fails at the first frame): the self-test encodes a real clip. */
export function hardwareEncoder(sys: Os = currentOs(), list = encoders()): string | null {
  return hardwareEncoders(sys).find((e) => new RegExp(`\\b${e}\\b`).test(list)) ?? null;
}

/** First line of `ffmpeg -version` without the copyright (part of render cache keys). */
export function ffmpegVersion(): string {
  return runProgram('ffmpeg', ['-hide_banner', '-version']).split('\n')[0].replace(/\s+Copyright.*$/, '').trim();
}

/** Chromium switches that give a page a real GPU adapter for WebGPU: Metal on the Mac, Direct3D 12 on Windows (Dawn's
 *  default there; ANGLE with D3D11 only serves the 2D canvas and WebGL), Vulkan on Linux. One list for the external
 *  Chrome (command line) and for the shell (app.commandLine). developer adds GPUAdapterInfo.backend for the self-test. */
export function gpuSwitches(sys: Os = currentOs(), o: { developer?: boolean } = {}): [string, string?][] {
  const s: [string, string?][] = [['enable-unsafe-webgpu'], ['ignore-gpu-blocklist'], ['enable-gpu-rasterization']];
  if (sys === 'mac') s.push(['use-angle', 'metal']);
  // the discrete GPU for WebGL too, whatever card drives the desktop (a PC whose monitor hangs on the integrated one, the
  // render still goes to the fast card without a per-program preference in the registry)
  else if (sys === 'win') s.push(['use-angle', 'd3d11'], ['use-webgpu-power-preference', 'default-high-performance'], ['force_high_performance_gpu']);
  else s.push(['enable-features', 'Vulkan'], ['use-angle', 'vulkan']);
  if (o.developer) s.push(['enable-webgpu-developer-features']);
  return s;
}

/** The same switches as command-line flags for an external Chrome. */
export function webgpuFlags(sys: Os = currentOs()): string[] {
  return gpuSwitches(sys).map(([k, v]) => (v === undefined ? `--${k}` : `--${k}=${v}`));
}
