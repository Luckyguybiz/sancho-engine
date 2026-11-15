// The decision of the review on a version: accepted, or returned for work (docs/APP.md, the step «Просмотр и приёмка»).
// A decision belongs to the exact file it was made on (its sha256): a rebuilt version is a new file and needs its own.
// Kept with the episode, <episode>/engine/review.json, the newest last; nothing is ever rewritten, the history stays.
// Until pipeline has its review operations (they are sancho-engine-app's), this record is the one place of the decision.

import fs from 'node:fs';
import path from 'node:path';
import { buildDirOf, episodeDirOf, videosOf } from './videos.ts';
import { fileSha, loadNotes, reportOf } from './watch.ts';

export interface Decision {
  /** the video: a pipeline id */
  plan: string;
  /** the version: "draft/<file>.mp4" or "release/<file>.mp4" */
  version: string;
  sha256: string;
  decision: 'accepted' | 'returned';
  at: string;
  by: string;
  /** how things stood at that moment */
  gates_pass: boolean | null;
  open_notes: number;
  whole: boolean;
}

export function reviewFile(ws: string, id: string): string {
  const e = episodeDirOf(ws, id);
  if (!e) throw new Error(`нет такого ролика в рабочей папке: ${id}`);
  return path.join(e.dir, 'engine', 'review.json');
}

export function decisions(ws: string, id: string): Decision[] {
  const f = reviewFile(ws, id);
  if (!fs.existsSync(f)) return [];
  return (JSON.parse(fs.readFileSync(f, 'utf8')) as Decision[]).filter((d) => d.plan === id);
}

/** the decision that stands for this file: the newest one made on these very bytes, or null */
export function decisionOf(ws: string, id: string, sha256: string): Decision | null {
  const mine = decisions(ws, id).filter((d) => d.sha256 === sha256);
  return mine.length ? mine[mine.length - 1] : null;
}

/**
 * Accept a version or return it. A return needs at least one open note: without one there is nothing to work on.
 * Accepting is the reviewer's word about the picture and the sound; the gates stay a separate condition of a release.
 */
export function decide(ws: string, id: string, version: string, decision: Decision['decision'], o: { now: string; by?: string }): Decision {
  if (decision !== 'accepted' && decision !== 'returned') throw new Error(`решение приёмки: ${String(decision)}`);
  const buildDir = buildDirOf(ws, id);
  if (!buildDir) throw new Error(`нет такого ролика в рабочей папке: ${id}`);
  const v = videosOf(buildDir).find((x) => `${x.kind}/${path.basename(x.file)}` === version);
  if (!v) throw new Error(`нет такой версии: ${version}`);
  const open = loadNotes(ws, id).filter((n) => n.status !== 'closed').length;
  if (decision === 'returned' && open === 0) throw new Error('чтобы вернуть версию, запиши хотя бы одно замечание: что именно переделать');
  const report = reportOf(v.file, buildDir)?.report;
  const d: Decision = {
    plan: id, version, sha256: fileSha(v.file), decision, at: o.now, by: o.by ?? 'приёмка',
    gates_pass: report ? report.pass === true : null, open_notes: open, whole: report?.range ? !report.range.shots : !/-shots-\d+-\d+-v\d+$/.test(v.name),
  };
  const file = reviewFile(ws, id);
  const all = fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as Decision[]) : [];
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify([...all, d], null, 1) + '\n');
  fs.renameSync(tmp, file);
  return d;
}
