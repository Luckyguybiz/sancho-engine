// The decision of the review on a version: accepted, or returned for work (docs/APP.md, the step «Просмотр и приёмка»).
// A decision belongs to the exact file it was made on (its sha256): a rebuilt version is a new file and needs its own.
// Kept with the episode, <episode>/engine/review.json, the newest last; nothing is ever rewritten, the history stays.
// Written by the operation review.decide (pipeline); the viewer reads it here.

import fs from 'node:fs';
import path from 'node:path';
import { episodeDirOf } from './videos.ts';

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
