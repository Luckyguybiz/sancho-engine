// Everything the renderer needs to know about the operating system: where Chrome is, which flags enable WebGPU,
// which hardware H.264 encoder ffmpeg offers. Callers never branch on process.platform themselves.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type Os = 'mac' | 'win' | 'linux';
export const currentOs = (): Os => (process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'win' : 'linux');

export function chromePath(sys: Os = currentOs()): string {
  if (process.env.SANCHO_CHROME) return process.env.SANCHO_CHROME;
  const candidates: string[] = sys === 'mac'
    ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium', path.join(os.homedir(), 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome')]
    : sys === 'win'
      ? [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean).map((d) => path.join(d!, 'Google', 'Chrome', 'Application', 'chrome.exe'))
      : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  const hit = candidates.find((p) => fs.existsSync(p));
  if (!hit) throw new Error(`Chrome не найден (${candidates.join(', ')}). Укажи путь в SANCHO_CHROME.`);
  return hit;
}

/** Flags that give headless Chrome a real GPU adapter for WebGPU on each system. */
export function webgpuFlags(sys: Os = currentOs()): string[] {
  const common = ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'];
  if (sys === 'mac') return [...common, '--use-angle=metal'];
  // WebGPU itself runs on Dawn's Direct3D 12 backend on Windows (ARCHITECTURE.md); ANGLE only serves the 2D canvas and
  // WebGL, and D3D11 is its default and most tested path there
  if (sys === 'win') return [...common, '--use-angle=d3d11'];
  return [...common, '--enable-features=Vulkan', '--use-angle=vulkan'];
}

export function ffmpegPath(): string {
  return process.env.SANCHO_FFMPEG || 'ffmpeg';
}

export function ffprobePath(): string {
  return process.env.SANCHO_FFPROBE || 'ffprobe';
}

let encodersCache: string | null = null;
function encoders(): string {
  if (encodersCache === null) {
    try { encodersCache = execFileSync(ffmpegPath(), ['-hide_banner', '-encoders'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); }
    catch { encodersCache = ''; }
  }
  return encodersCache;
}

/** Hardware H.264 encoder for this machine, or null (then libx264). */
export function hardwareEncoder(sys: Os = currentOs()): string | null {
  const want = sys === 'mac' ? ['h264_videotoolbox'] : sys === 'win' ? ['h264_nvenc', 'h264_qsv', 'h264_amf'] : ['h264_nvenc', 'h264_vaapi'];
  const list = encoders();
  return want.find((e) => new RegExp(`\\b${e}\\b`).test(list)) ?? null;
}

export interface MachineInfo { os: Os; cpus: number; memGB: number; freeGB: number; chrome: string | null; ffmpeg: boolean; hwEncoder: string | null }

export function machineInfo(): MachineInfo {
  let chrome: string | null = null;
  try { chrome = chromePath(); } catch { chrome = null; }
  return {
    os: currentOs(), cpus: os.availableParallelism(), memGB: os.totalmem() / 2 ** 30, freeGB: os.freemem() / 2 ** 30, chrome,
    ffmpeg: encoders().length > 0, hwEncoder: hardwareEncoder(),
  };
}
