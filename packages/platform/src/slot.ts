// One heavy job at a time on this machine, across processes: worktrees, the command line and the installed program
// share a lock folder of the user (DEFECTS E1: three heavy processes took 33 GB on a 16 GB Mac and shut it down).
// A slot is a file created atomically; it holds the pid, the job and the memory it expects. It goes away when the
// job releases it, when the process exits, and, after a crash, when the next taker finds its pid dead. The same
// process may take a slot it already holds (a build whose render stage takes one again) without waiting for itself.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { availableGB } from './machine.ts';

export interface SlotHolder { pid: number; name: string; gb: number; at: string }
export interface HeavySlot { readonly name: string; release(): void }

/** Folder of the slot files: one per user and machine (SANCHO_LOCK_DIR for tests). */
export function lockDir(): string {
  return process.env.SANCHO_LOCK_DIR ? path.resolve(process.env.SANCHO_LOCK_DIR) : path.join(os.tmpdir(), 'sancho-engine-locks');
}

const SLOT = 'heavy.lock';

function alive(pid: number): boolean {
  if (pid === process.pid) return true;
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
}

/** Who holds the heavy slot now, or null (a dead holder counts as none). */
export function slotHolder(): SlotHolder | null {
  const f = path.join(lockDir(), SLOT);
  try {
    const h = JSON.parse(fs.readFileSync(f, 'utf8')) as SlotHolder;
    return alive(h.pid) ? h : null;
  } catch {
    return null;
  }
}

let held = 0;          // nesting depth of this process's slot
let exitHook = false;

function removeOwn(): void {
  const f = path.join(lockDir(), SLOT);
  try { if ((JSON.parse(fs.readFileSync(f, 'utf8')) as SlotHolder).pid === process.pid) fs.rmSync(f, { force: true }); } catch { /* gone */ }
}

/** Take the machine's heavy slot for a job; waits while another live process holds it or while less than gb of
 *  memory is free, up to waitMs (default an hour), then fails with who holds it. */
export async function heavySlot(name: string, o: { gb?: number; waitMs?: number; pollMs?: number; onWait?: (why: string) => void } = {}): Promise<HeavySlot> {
  const dir = lockDir();
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, SLOT);
  const gb = o.gb ?? 0;
  const deadline = Date.now() + (o.waitMs ?? 3600_000);
  if (!exitHook) { exitHook = true; process.once('exit', removeOwn); }
  const handle = (): HeavySlot => {
    held++;
    let released = false;
    return { name, release() { if (released) return; released = true; if (--held === 0) removeOwn(); } };
  };
  if (held > 0) return handle(); // this process holds it already
  let told = '';
  for (;;) {
    let why = '';
    const free = gb > 0 ? availableGB() : Infinity;
    if (free < gb) why = `ждёт память: свободно ${free.toFixed(1)} ГБ, задаче ${name} нужно ${gb}`;
    else {
      try {
        const fd = fs.openSync(f, 'wx');
        fs.writeSync(fd, JSON.stringify({ pid: process.pid, name, gb, at: new Date().toISOString() } satisfies SlotHolder));
        fs.closeSync(fd);
        return handle();
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        let h: SlotHolder | null = null, raw = '';
        try { raw = fs.readFileSync(f, 'utf8'); h = JSON.parse(raw) as SlotHolder; } catch { /* being written: try again */ }
        if (h && !alive(h.pid)) {
          // its process died without letting go: remove that very file, not one another taker wrote meanwhile
          try { if (fs.readFileSync(f, 'utf8') === raw) fs.rmSync(f, { force: true }); } catch { /* gone */ }
          continue;
        }
        why = h ? `ждёт тяжёлую задачу «${h.name}» (процесс ${h.pid}, с ${h.at.slice(11, 19)})` : 'ждёт освобождения';
      }
    }
    if (Date.now() > deadline) throw new Error(`тяжёлая задача «${name}» не дождалась своей очереди: ${why}`);
    if (why !== told) { told = why; o.onWait?.(why); }
    await new Promise((r) => setTimeout(r, o.pollMs ?? 500));
  }
}
