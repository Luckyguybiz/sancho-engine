// A stage of a build (audit K3, DEFECTS E2): its output is written to a temporary file, checked, renamed into place and
// only then described by a manifest (key, sha256, size, what the check measured). A stage counts as done only when the
// manifest exists, carries the same key and the file still has the size and hash it names: a file left by a crash, a
// partial write or an older key is made again, never taken as cache.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export interface StageManifest { stage: string; key: string; out: string; sha256: string; bytes: number; at: string; checks: Record<string, unknown> }

export const manifestPath = (out: string) => `${out}.manifest.json`;
export const fileSha256 = (p: string) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

/** the manifest of a finished stage output, or null when the output is missing, changed or made for another key */
export function stageDone(out: string, key: string): StageManifest | null {
  const mf = manifestPath(out);
  if (!fs.existsSync(out) || !fs.existsSync(mf)) return null;
  let m: StageManifest;
  try { m = JSON.parse(fs.readFileSync(mf, 'utf8')); } catch { return null; }
  if (m.key !== key || m.bytes !== fs.statSync(out).size) return null;
  return fileSha256(out) === m.sha256 ? m : null;
}

/** a temporary name next to the output, with the output's extension (tools pick the container by it) */
export const tempPath = (out: string) => {
  const ext = path.extname(out);
  return `${out.slice(0, out.length - ext.length)}.tmp-${process.pid}${ext}`;
};

/** write the manifest of an output that is already in place (after a repair or an in-place step) */
export function writeManifest(stage: string, key: string, out: string, checks: Record<string, unknown>): StageManifest {
  const m: StageManifest = { stage, key, out: path.basename(out), sha256: fileSha256(out), bytes: fs.statSync(out).size, at: new Date().toISOString(), checks };
  const tmp = `${manifestPath(out)}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(m, null, 1));
  fs.renameSync(tmp, manifestPath(out));
  return m;
}

/**
 * Run a stage unless it is done: `make` writes the temporary file and returns what its check measured (it throws when the
 * check fails); the file is then renamed into place and the manifest written last.
 */
export function runStage(stage: string, key: string, out: string, make: (tmp: string) => Record<string, unknown>): { manifest: StageManifest; cached: boolean } {
  const done = stageDone(out, key);
  if (done) return { manifest: done, cached: true };
  if (fs.existsSync(manifestPath(out))) fs.rmSync(manifestPath(out)); // the old manifest no longer describes the file
  const tmp = tempPath(out);
  if (fs.existsSync(tmp)) fs.rmSync(tmp);
  let checks: Record<string, unknown>;
  try {
    checks = make(tmp);
    if (!fs.existsSync(tmp)) throw new Error(`${stage}: the stage wrote no output`);
  } catch (e) {
    if (fs.existsSync(tmp)) fs.renameSync(tmp, tmp.replace(/\.tmp-(\d+)/, '.failed-$1'));
    throw e;
  }
  fs.renameSync(tmp, out);
  return { manifest: writeManifest(stage, key, out, checks), cached: false };
}
