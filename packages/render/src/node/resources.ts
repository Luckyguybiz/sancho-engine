// Resource manager for render workers: as many parallel pages as the machine can carry without swapping. A worker is
// one headless Chrome with a 1080x1920 WebGPU page (measured about 0.6 GB resident on the M1 Pro, plus encoder). The
// Mac lesson of 20 Oct (three heavy processes took 33 GB on 16 GB and shut the machine down) is the reason for the reserve.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { currentOs } from './platform.ts';

export interface Budget { workers: number; reason: string; freeGB: number; totalGB: number; cpus: number; diskFreeGB: number | null }

export const WORKER_GB = 0.9;     // page + GPU buffers + ffmpeg share, rounded up
export const RESERVE_GB = 2.5;    // never planned for: system, Studio, the app (starting value, to be checked against swap on long runs)
export const MIN_DISK_GB = 8;     // project rule: at least 8 GB free on disk

/** Memory that can be taken without swapping. macOS frees inactive and purgeable pages on demand, so they count. */
export function availableGB(): number {
  if (currentOs() === 'mac') {
    try {
      const vm = execFileSync('vm_stat', { encoding: 'utf8' });
      const page = Number(/page size of (\d+)/.exec(vm)?.[1] ?? 16384);
      const get = (k: string) => Number(new RegExp(`${k}:\\s+(\\d+)`).exec(vm)?.[1] ?? 0);
      return ((get('Pages free') + get('Pages inactive') + get('Pages purgeable') + get('Pages speculative')) * page) / 2 ** 30;
    } catch { /* fall through */ }
  }
  return os.freemem() / 2 ** 30;
}

export function diskFreeGB(dir: string): number | null {
  try { const s = fs.statfsSync(dir); return (s.bavail * s.bsize) / 2 ** 30; } catch { return null; }
}

export function budget(o: { want?: number; dir?: string; maxWorkers?: number } = {}): Budget {
  const totalGB = os.totalmem() / 2 ** 30, freeGB = availableGB(), cpus = os.availableParallelism();
  const disk = o.dir ? diskFreeGB(o.dir) : null;
  const byMem = Math.floor((freeGB - RESERVE_GB) / WORKER_GB);
  const byCpu = Math.max(1, Math.floor(cpus / 3));     // each worker keeps Chrome's GPU and renderer threads plus ffmpeg busy
  const cap = o.maxWorkers ?? (totalGB <= 16 ? 3 : 6);
  let workers = Math.max(0, Math.min(byMem, byCpu, cap, o.want ?? Infinity));
  let reason = `память ${freeGB.toFixed(1)} из ${totalGB.toFixed(0)} ГБ, ядер ${cpus}`;
  if (disk !== null && disk < MIN_DISK_GB) { workers = 0; reason += `, на диске ${disk.toFixed(1)} ГБ меньше ${MIN_DISK_GB}`; }
  if (workers === 0 && (disk === null || disk >= MIN_DISK_GB) && freeGB - RESERVE_GB > WORKER_GB * 0.5) workers = 1;
  return { workers, reason, freeGB, totalGB, cpus, diskFreeGB: disk };
}
