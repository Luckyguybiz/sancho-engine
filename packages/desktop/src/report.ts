// Report of the self-test: what the screen shows and what goes to logs/selftest-<time>.json and .txt. No Electron here,
// so the API and its tests read and write reports in plain Node.

import path from 'node:path';
import { logsDir, writeFileAtomic, type MachineProfile } from '@sancho/platform';

export interface Check { id: string; name: string; ok: boolean; required: boolean; detail: string; ms: number }
export interface Report {
  at: string; ok: boolean; seconds: number;
  build: { product: string; version: string; commit: string | null; packaged: boolean; electron: string; chrome: string; node: string; target: string; host: string };
  machine: MachineProfile & { profile: string };
  checks: Check[];
  files?: { json: string; text: string };
}

const n1 = (x: number) => x.toFixed(1).replace('.', ',');

/** Text of a report, one line per check, the way the screen shows it. */
export function reportText(r: Report): string {
  const head = `Самотест Sancho Engine · ${r.at.replace('T', ' ').slice(0, 19)} UTC · ${r.ok ? 'пройден' : 'НЕ ПРОЙДЕН'} за ${n1(r.seconds)} с`;
  const lines = r.checks.map((c) => `${c.ok ? 'да ' : c.required ? 'НЕТ' : 'нет'} · ${c.name} · ${c.detail}`);
  return [head, `${r.build.product} ${r.build.version} (${r.build.commit ?? '?'}) · ${r.build.target} · ${r.build.host}`, ...lines, ''].join('\n');
}

/** Write the report to logs/selftest-<time>.json and .txt and selftest-last.json; returns the paths. */
export function writeReport(r: Report, dir = logsDir()): { json: string; text: string } {
  const stamp = r.at.replace(/[:.]/g, '-').slice(0, 19);
  const json = path.join(dir, `selftest-${stamp}.json`), text = path.join(dir, `selftest-${stamp}.txt`);
  r.files = { json, text };
  writeFileAtomic(json, JSON.stringify(r, null, 1) + '\n');
  writeFileAtomic(text, reportText(r));
  writeFileAtomic(path.join(dir, 'selftest-last.json'), JSON.stringify(r, null, 1) + '\n');
  return r.files;
}

