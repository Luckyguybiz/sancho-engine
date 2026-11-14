// DEFECTS E3 · the disk ran out under intermediate files. A comparison or sheet run keeps what it is for (the sheet, its
// numbers, the stills someone asked for), not the frames it drew only to build the sheet; in the shared .cache/out only
// the latest run of each tool stays. Runs elsewhere (a folder the user named) are left as they are, apart from the frames.

import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from '@sancho/assets/library-dir';

const MARK = '.sancho-run.json';

/** A run still going (its process answers): its folder stays even when the mark is old. */
function alive(pid: number): boolean {
  if (pid === process.pid) return true;
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

/** Start a run of `tool` writing into the folder `out`. Under .cache/out the earlier runs of the same tool (folders with
 *  its mark, whose process is gone) are deleted first; folders without a mark (someone else's) are never touched.
 *  Returns the names of the folders removed. */
export function startRun(tool: string, out: string, o: { root?: string } = {}): string[] {
  const removed: string[] = [];
  const shared = path.join(o.root ?? REPO_ROOT, '.cache', 'out');
  fs.mkdirSync(out, { recursive: true });
  const here = fs.realpathSync(out);
  if (fs.existsSync(shared)) {
    const base = fs.realpathSync(shared);
    if (path.dirname(here) === base) {
      for (const d of fs.readdirSync(base, { withFileTypes: true })) {
        const dir = path.join(base, d.name);
        if (!d.isDirectory() || dir === here) continue;
        let mark: { tool?: string; pid?: number } | null = null;
        try { mark = JSON.parse(fs.readFileSync(path.join(dir, MARK), 'utf8')) as { tool?: string; pid?: number }; } catch { continue; }
        if (mark.tool !== tool || alive(mark.pid ?? 0)) continue;
        fs.rmSync(dir, { recursive: true, force: true });
        removed.push(d.name);
      }
    }
  }
  fs.writeFileSync(path.join(out, MARK), JSON.stringify({ tool, pid: process.pid, started: new Date().toISOString() }) + '\n');
  return removed;
}

/** The sheet is built: delete the frames drawn only for it (and its page). `--keep-frames` on the command line keeps
 *  them for a closer look. Returns how many files went. */
export function dropFrames(dir: string, files: string[], keep = process.argv.includes('--keep-frames')): number {
  if (keep) return 0;
  let n = 0;
  for (const f of new Set(files)) {
    const p = path.resolve(dir, f);
    if (fs.existsSync(p) && fs.statSync(p).isFile()) { fs.rmSync(p); n++; }
  }
  return n;
}
