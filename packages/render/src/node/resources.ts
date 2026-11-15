// Resource manager for render workers: as many parallel pages as the machine can carry without swapping. A worker is
// one headless Chrome with a 1080x1920 WebGPU page (measured about 0.6 GB resident on the M1 Pro, plus encoder). The
// Mac lesson of 20 Oct (three heavy processes took 33 GB on 16 GB and shut the machine down) is the reason for the reserve.

import os from 'node:os';
import { availableGB, diskSpace } from '@sancho/platform';

export interface Budget { workers: number; reason: string; freeGB: number; totalGB: number; cpus: number; diskFreeGB: number | null; /** what holds the workers at zero */ short: 'memory' | 'disk' | null }

export const WORKER_GB = 1.1;     // one page with its Chrome, GPU buffers and encoder: up to 1.04 GB measured on granny-loud (city, 1080x1920)
export const ONE_PAGE_GB = 1.5;   // one page runs when this much is free: its 1.1 GB and a margin. Under it nothing starts
export const RESERVE_GB = 2.5;    // kept free before a second and further page is planned: system, Studio, the app
export const MIN_DISK_GB = 8;     // project rule: at least 8 GB free on disk

/** Memory that can be taken without swapping (platform: on a Mac inactive, purgeable and speculative pages count). */
export { availableGB } from '@sancho/platform';

export function diskFreeGB(dir: string): number | null {
  return diskSpace(dir)?.freeGB ?? null;
}

export interface BudgetOptions {
  want?: number; dir?: string; maxWorkers?: number;
  /** free memory in GB instead of the machine's own figure (tests) */
  freeGB?: () => number;
}

/** How many render pages the machine carries now. One page runs from ONE_PAGE_GB of free memory on, slowly if it must
 *  (15 Nov: with 2.0 GB free the budget said zero and the night build of granny-loud died at the start of its picture);
 *  a second and further page only over the reserve. */
export function budget(o: BudgetOptions = {}): Budget {
  const totalGB = os.totalmem() / 2 ** 30, freeGB = o.freeGB ? o.freeGB() : availableGB(), cpus = os.availableParallelism();
  const disk = o.dir ? diskFreeGB(o.dir) : null;
  const byMem = freeGB >= ONE_PAGE_GB ? Math.max(1, Math.floor((freeGB - RESERVE_GB) / WORKER_GB)) : 0;
  const byCpu = Math.max(1, Math.floor(cpus / 3));     // each worker keeps Chrome's GPU and renderer threads plus ffmpeg busy
  const cap = o.maxWorkers ?? (totalGB <= 16 ? 3 : 6);
  let workers = Math.max(0, Math.min(byMem, byCpu, cap, o.want ?? Infinity));
  let reason = `память ${freeGB.toFixed(1)} из ${totalGB.toFixed(0)} ГБ, ядер ${cpus}`;
  let short: Budget['short'] = null;
  if (byMem === 0) { short = 'memory'; reason += `, одной странице рендера нужно ${ONE_PAGE_GB} ГБ`; }
  if (disk !== null && disk < MIN_DISK_GB) { workers = 0; short = 'disk'; reason += `, на диске ${disk.toFixed(1)} ГБ меньше ${MIN_DISK_GB}`; }
  return { workers, reason, freeGB, totalGB, cpus, diskFreeGB: disk, short };
}

/** The budget once at least one page fits. Too little memory is a wait, not an error: it is asked again every pollMs
 *  (5 s) for up to waitMs (an hour), `onWait` hears why (again when the figure changes, at most once a minute). A full
 *  disk does not pass by itself: that stops at once. `signal` ends the wait with its reason. */
export async function waitForBudget(o: BudgetOptions & { waitMs?: number; pollMs?: number; onWait?: (why: string) => void; signal?: AbortSignal } = {}): Promise<Budget> {
  const t0 = Date.now(), waitMs = o.waitMs ?? 3600_000, pollMs = o.pollMs ?? 5000;
  let told = '', toldAt = 0;
  for (;;) {
    // stopped by its caller (the «Остановить» button of a build): the wait ends at once with the caller's reason
    if (o.signal?.aborted) throw o.signal.reason;
    const b = budget(o);
    if (b.workers > 0) return b;
    if (b.short === 'disk') throw new Error(`не хватает места на диске для рендера: ${b.reason}`);
    const waited = Date.now() - t0;
    if (waited >= waitMs) throw new Error(`не хватает памяти для рендера: за ${Math.max(1, Math.round(waited / 60000))} мин ожидания свободно ${b.freeGB.toFixed(1)} ГБ, одной странице нужно ${ONE_PAGE_GB} (${b.reason}). Закрой тяжёлые программы и запусти снова: готовые планы останутся в кэше`);
    const why = `жду память: свободно ${b.freeGB.toFixed(1)} ГБ, одной странице рендера нужно ${ONE_PAGE_GB}`;
    if (why !== told && Date.now() - toldAt >= (told ? 60_000 : 0)) { o.onWait?.(why); told = why; toldAt = Date.now(); }
    await new Promise<void>((r) => {
      const t = setTimeout(done, Math.min(pollMs, Math.max(1, waitMs - waited)));
      function done() { clearTimeout(t); o.signal?.removeEventListener('abort', done); r(); }
      o.signal?.addEventListener('abort', done, { once: true });
    });
  }
}
