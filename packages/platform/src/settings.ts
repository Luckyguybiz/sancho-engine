// Settings of the user on this machine (configDir()/settings.json): the working folder chosen at first start and the
// few choices that belong to the machine rather than to a project. Without a working folder the program asks for one
// and does nothing else; nothing falls back to a path of another machine (audit В3).

import fs from 'node:fs';
import path from 'node:path';
import { configDir, writeFileAtomic } from './paths.ts';

export interface Settings {
  version: 1;
  /** working folder: projects, episodes, library, cache */
  workspace?: string;
  /** when the self-test last passed, and on which build */
  selftest?: { at: string; ok: boolean; build: string; report: string };
  /** the folder of the operator's publish files (rules.json, schedule exports); default <workspace>/publishing */
  publishing?: string;
}

export function settingsFile(): string {
  return path.join(configDir(), 'settings.json');
}

export function loadSettings(): Settings {
  const f = settingsFile();
  if (!fs.existsSync(f)) return { version: 1 };
  const s = JSON.parse(fs.readFileSync(f, 'utf8')) as Settings;
  if (s.version !== 1) throw new Error(`настройки ${f}: неизвестная версия ${String(s.version)}`);
  return s;
}

export function saveSettings(s: Settings): void {
  writeFileAtomic(settingsFile(), JSON.stringify(s, null, 1) + '\n');
}

export function updateSettings(f: (s: Settings) => Settings): Settings {
  const s = f(loadSettings());
  saveSettings(s);
  return s;
}

/** The working folder, or an error that tells how to set it (the program asks at first start). SANCHO_WORKSPACE
 *  overrides it for tests and command-line runs. */
export function workspaceDir(): string {
  const env = process.env.SANCHO_WORKSPACE;
  if (env) return path.resolve(env);
  const w = loadSettings().workspace;
  if (!w) throw new Error(`рабочая папка не выбрана: открой программу и выбери её при первом запуске (настройки ${settingsFile()})`);
  return w;
}
