// Files of the publish schedule (docs/adr/0010-publish-schedule.md): the rules and the schedule the operator writes,
// the list of new videos, and the verdict on a video's release: a file of a build's release/ folder whose sha256 a gate
// report of that build judged as passed for the whole clip. A draft never goes into a plan.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { PostedMark, PublishPlan, PublishRules, PublishVideo, ScheduledPost } from '@sancho/schema';
import { rulesProblems } from './core/schedule.ts';

/** a file the command cannot use: its message says which and why (exit code 2) */
export class InputError extends Error {}

function readJson(file: string, what: string): unknown {
  if (!fs.existsSync(file)) throw new InputError(`${what}: нет файла ${file}`);
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new InputError(`${what} ${file}: не JSON (${(e as Error).message})`); }
}

/** library/publishing/rules.json next to the schedule, unless given */
export function rulesPathFor(scheduleFile: string): string { return path.join(path.dirname(path.resolve(scheduleFile)), 'rules.json'); }

export function loadRules(file: string): PublishRules {
  const r = readJson(file, 'правила') as PublishRules;
  const bad = rulesProblems(r);
  if (bad.length) throw new InputError(`правила ${file}: ${bad.join('; ')}`);
  return r;
}

const str = (v: unknown) => typeof v === 'string' && v.length > 0;

/** the export of the live schedule: a list, or { posts: [...] } */
export function loadSchedule(file: string): ScheduledPost[] {
  const j = readJson(file, 'расписание') as unknown;
  const list = Array.isArray(j) ? j : Array.isArray((j as { posts?: unknown })?.posts) ? (j as { posts: unknown[] }).posts : null;
  if (!list) throw new InputError(`расписание ${file}: нужен список записей или { "posts": [...] }`);
  const bad: string[] = [];
  list.forEach((p, i) => {
    const x = p as Record<string, unknown>;
    const miss = ['id', 'title', 'at', 'status', 'source'].filter((k) => !str(x?.[k]));
    if (miss.length) bad.push(`запись ${i + 1}${str(x?.id) ? ` (${x.id})` : ''}: нет ${miss.join(', ')}`);
    if (x?.sha256 !== undefined && !/^[0-9a-f]{64}$/i.test(String(x.sha256))) bad.push(`запись ${i + 1} (${String(x?.id)}): sha256 не из 64 шестнадцатеричных знаков`);
  });
  if (bad.length) throw new InputError(`расписание ${file}: ${bad.slice(0, 8).join('; ')}${bad.length > 8 ? `; ещё ${bad.length - 8}` : ''}`);
  return list as ScheduledPost[];
}

export function sha256File(file: string): string {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/** true and the file's sha256 when it is a release of a build with passed gates for the whole clip, or why not */
export function releaseVerdict(file: string | undefined): { ready: true | string; sha256?: string; release?: string } {
  if (!file) return { ready: 'нет файла выпуска (release)' };
  const f = path.resolve(file);
  if (!fs.existsSync(f)) return { ready: `нет файла ${f}`, release: f };
  const parts = f.split(path.sep);
  if (parts.includes('drafts') || parts[parts.length - 2] !== 'release') return { ready: 'это не выпуск сборки: в план идёт только файл из папки release/ сборки, черновик нет', release: f };
  const sha = sha256File(f);
  const buildDir = path.dirname(path.dirname(f));
  // the copy of the gate report kept beside the release (<name>-vN.gates.json, pipeline 8bf780d), then the build's own
  const reports = [f.replace(/\.mp4$/i, '.gates.json'), ...fs.readdirSync(buildDir).filter((n) => /^gates-.*\.json$/.test(n)).sort().map((n) => path.join(buildDir, n))];
  let judged: { pass?: boolean; counts?: Record<string, number>; range?: { shots?: unknown } } | null = null;
  for (const n of reports) {
    if (!fs.existsSync(n)) continue;
    try {
      const j = JSON.parse(fs.readFileSync(n, 'utf8')) as { sha256?: string; pass?: boolean };
      if (j.sha256 === sha) { judged = j; if (j.pass === true) break; }
    } catch { /* a report being written */ }
  }
  if (!judged) return { ready: 'у этого файла нет отчёта ворот в папке сборки', sha256: sha, release: f };
  if (judged.pass !== true) return { ready: `ворота не пройдены: ${Object.entries(judged.counts ?? {}).map(([k, v]) => `${k} ${v}`).join(', ') || 'есть ошибки'}`, sha256: sha, release: f };
  if (judged.range?.shots) return { ready: 'отчёт ворот на часть планов: это черновик', sha256: sha, release: f };
  return { ready: true, sha256: sha, release: f };
}

export interface VideoInput { id: string; title: string; description?: string; release?: string }

/** the videos of a list with the verdict on each release; release paths relative to base */
export function videosFromList(list: unknown[], base: string, what = 'список роликов'): PublishVideo[] {
  const bad: string[] = [];
  const out = list.map((v, i) => {
    const x = v as Record<string, unknown>;
    if (!str(x?.id) || typeof x?.title !== 'string') bad.push(`ролик ${i + 1}: нужны id и title`);
    const release = str(x?.release) ? path.resolve(base, String(x.release)) : undefined;
    const r = releaseVerdict(release);
    return { id: String(x?.id ?? ''), title: String(x?.title ?? ''), ...(typeof x?.description === 'string' ? { description: x.description } : {}), ...(r.release ? { release: r.release } : {}), ...(r.sha256 ? { sha256: r.sha256 } : {}), ready: r.ready } satisfies PublishVideo;
  });
  if (bad.length) throw new InputError(`${what}: ${bad.join('; ')}`);
  return out;
}

/** the new videos of a file: [{ id, title, description, release }] or { videos: [...] }; release paths relative to the file */
export function loadVideos(file: string): PublishVideo[] {
  const j = readJson(file, 'список роликов') as unknown;
  const list = Array.isArray(j) ? j : Array.isArray((j as { videos?: unknown })?.videos) ? (j as { videos: unknown[] }).videos : null;
  if (!list) throw new InputError(`список роликов ${file}: нужен список или { "videos": [...] }`);
  return videosFromList(list, path.dirname(path.resolve(file)), `список роликов ${file}`);
}

/** posted.json beside the schedule: the posts the operator has put on the platform by a plan and marked */
export function postedPathFor(scheduleFile: string): string { return path.join(path.dirname(path.resolve(scheduleFile)), 'posted.json'); }
export function loadPosted(file: string): PostedMark[] {
  if (!fs.existsSync(file)) return [];
  const j = readJson(file, 'отметки поставленного');
  if (!Array.isArray(j)) throw new InputError(`отметки поставленного ${file}: нужен список`);
  return j as PostedMark[];
}

export function loadPlan(file: string): PublishPlan {
  const p = readJson(file, 'план') as PublishPlan;
  if (p?.version !== 1 || !Array.isArray(p.items) || typeof p.schedule_hash !== 'string') throw new InputError(`план ${file}: это не план выкладки (version 1, items, schedule_hash)`);
  return p;
}

/** write a file whole or not at all */
export function writeJson(file: string, value: unknown): void {
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 1) + '\n');
  fs.renameSync(tmp, file);
}
