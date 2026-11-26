// One heavy job at a time on this machine, across processes: worktrees, the command line and the installed program
// share a lock folder of the user (DEFECTS E1: three heavy processes took 33 GB on a 16 GB Mac and shut it down).
// A slot is a file created atomically; it holds the pid, the job and the memory it expects. It goes away when the
// job releases it, when the process exits, and, after a crash, when the next taker finds its pid dead. The same
// process may take a slot it already holds (a build whose render stage takes one again) without waiting for itself.
//
// SANCHO_HEAVY_SLOTS: how many heavy jobs the machine takes at once (1 when it is not set). A queue that starts the
// jobs itself and watches the machine sets it to its own number of places: with one slot here, the second render the
// queue had let through only waited for this lock and held the queue's place (26 Nov 2026: two places of the queue,
// one render at a time, 630 frames a minute).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { availableGB } from './machine.ts';

export interface SlotHolder { pid: number; name: string; gb: number; at: string }
export interface HeavySlot { readonly name: string; release(): void }

/** Folder of the slot files: one per user and machine, the user's id in its name (SANCHO_LOCK_DIR for tests). */
export function lockDir(): string {
  if (process.env.SANCHO_LOCK_DIR) return path.resolve(process.env.SANCHO_LOCK_DIR);
  const u = os.userInfo();
  const who = u.uid >= 0 ? String(u.uid) : u.username.replace(/[^A-Za-z0-9._-]/g, '_');
  return path.join(os.tmpdir(), `sancho-engine-locks-${who}`);
}

/** Create the lock folder for this user only (0700) and refuse one that is a link or belongs to someone else: on a
 *  system with a shared temp folder another user could otherwise plant it. */
function ownLockDir(): string {
  const dir = lockDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') {
    const st = fs.lstatSync(dir);
    const uid = os.userInfo().uid;
    if (st.isSymbolicLink() || !st.isDirectory() || st.uid !== uid) throw new Error(`папка замков ${dir} не принадлежит этому пользователю или это ссылка: тяжёлые задачи не запускаю`);
    if ((st.mode & 0o077) !== 0) fs.chmodSync(dir, 0o700);
  }
  return dir;
}

const SLOT = 'heavy.lock';
/** the slot files of the machine: heavy.lock and, with more slots allowed, heavy.2.lock ... */
export function heavySlots(): number { const n = Math.round(Number(process.env.SANCHO_HEAVY_SLOTS)); return n >= 1 && n <= 8 ? n : 1; }
const slotFile = (i: number): string => (i === 0 ? SLOT : `heavy.${i + 1}.lock`);

/** A holder is alive when its process exists and is ours to signal; a pid of another user (EPERM) is a reused number,
 *  not a holder of this user's folder. */
function alive(pid: number): boolean {
  if (pid === process.pid) return true;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

const GRACE_MS = 10_000; // a slot file that still cannot be read after this was left half written

/** Who holds the heavy slot now, or null (a dead holder counts as none). */
export function slotHolder(): SlotHolder | null {
  for (let i = 0; i < 8; i++) {
    const f = path.join(lockDir(), slotFile(i));
    try {
      const h = JSON.parse(fs.readFileSync(f, 'utf8')) as SlotHolder;
      if (alive(h.pid)) return h;
    } catch { /* no such slot, or being written */ }
  }
  return null;
}

let held = 0;          // nesting depth of this process's slot
let exitHook = false;

function removeOwn(): void {
  for (let i = 0; i < 8; i++) {
    const f = path.join(lockDir(), slotFile(i));
    try { if ((JSON.parse(fs.readFileSync(f, 'utf8')) as SlotHolder).pid === process.pid) fs.rmSync(f, { force: true }); } catch { /* gone */ }
  }
}

/** the error a stopped wait ends with: the reason the signal was aborted with, when one was given (an abort without
 *  a reason carries the system's English «This operation was aborted») */
function stopped(s: AbortSignal, name: string): Error {
  return s.reason instanceof Error && s.reason.name !== 'AbortError' ? s.reason : new Error(`тяжёлая задача «${name}» остановлена, пока ждала своей очереди`);
}

/** Take the machine's heavy slot for a job; waits while another live process holds it or while less than gb of
 *  memory is free, up to waitMs (default an hour), then fails with who holds it. A signal stops the wait (the button
 *  «Остановить» of a build): the call ends with the signal's reason and takes nothing. */
export async function heavySlot(name: string, o: { gb?: number; waitMs?: number; pollMs?: number; onWait?: (why: string) => void; signal?: AbortSignal } = {}): Promise<HeavySlot> {
  if (o.signal?.aborted) throw stopped(o.signal, name);
  const dir = ownLockDir();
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
    if (o.signal?.aborted) throw stopped(o.signal, name);
    let why = '';
    const free = gb > 0 ? availableGB() : Infinity;
    if (free < gb) why = `ждёт память: свободно ${free.toFixed(1)} ГБ, задаче ${name} нужно ${gb}`;
    else {
      // every slot the machine allows, in turn: the first free one is ours
      let again = false;
      for (let i = 0, n = heavySlots(); i < n; i++) {
        const f = path.join(dir, slotFile(i));
        try {
          const fd = fs.openSync(f, 'wx', 0o600);
          fs.writeSync(fd, JSON.stringify({ pid: process.pid, name, gb, at: new Date().toISOString() } satisfies SlotHolder));
          fs.closeSync(fd);
          return handle();
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
          let h: SlotHolder | null = null, raw = '';
          try { raw = fs.readFileSync(f, 'utf8'); h = JSON.parse(raw) as SlotHolder; } catch { /* being written: try again */ }
          const stale = !h && (() => { try { return Date.now() - fs.statSync(f).mtimeMs > GRACE_MS; } catch { return false; } })();
          if ((h && !alive(h.pid)) || stale) {
            // its process died without letting go: remove that very file, not one another taker wrote meanwhile
            try { if (fs.readFileSync(f, 'utf8') === raw) fs.rmSync(f, { force: true }); } catch { /* gone */ }
            again = true;
            break;
          }
          // the time as the clock on the wall shows it (the record keeps it in UTC)
          why = h ? `ждёт тяжёлую задачу «${h.name}» (процесс ${h.pid}, с ${new Date(h.at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })})` : 'ждёт освобождения';
        }
      }
      if (again) continue;
    }
    if (Date.now() > deadline) throw new Error(`тяжёлая задача «${name}» не дождалась своей очереди: ${why}`);
    if (why !== told) { told = why; o.onWait?.(why); }
    await new Promise((r) => setTimeout(r, o.pollMs ?? 500));
  }
}
