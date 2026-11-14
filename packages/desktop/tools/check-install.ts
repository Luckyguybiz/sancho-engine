// Installs a built .dmg into a clean folder and runs the installed program's self-test there, with an environment that
// has nothing of the developer's machine: PATH of the system only (no Homebrew ffmpeg, no Node), no SANCHO_* variables,
// fresh settings and working folders. Passes only when the report says the program is packaged, every bundled program
// came from its bundle and every required check is green (milestone M7 b).
//
//   node packages/desktop/tools/check-install.ts --dmg FILE [--keep]

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const arg = (f: string) => { const i = process.argv.indexOf(f); return i >= 0 ? process.argv[i + 1] : undefined; };
const dmg = arg('--dmg');
if (!dmg || !fs.existsSync(dmg)) throw new Error('нужен --dmg путь к образу');
if (process.platform !== 'darwin') throw new Error('проверка .dmg только на Mac');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-install-check-'));
const mount = path.join(root, 'mnt'), apps = path.join(root, 'Applications'), cfg = path.join(root, 'config'), ws = path.join(root, 'Sancho Engine');
fs.mkdirSync(mount); fs.mkdirSync(apps);
try {
  execFileSync('/usr/bin/hdiutil', ['attach', '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mount, dmg], { stdio: 'ignore' });
  try {
    const app = fs.readdirSync(mount).find((n) => n.endsWith('.app'));
    if (!app) throw new Error('в образе нет .app');
    execFileSync('/usr/bin/ditto', [path.join(mount, app), path.join(apps, app)]);
  } finally {
    execFileSync('/usr/bin/hdiutil', ['detach', mount, '-force'], { stdio: 'ignore' });
  }
  const app = path.join(apps, 'Sancho Engine.app');
  const exe = path.join(app, 'Contents', 'MacOS', 'Sancho Engine');
  const size = Number(execFileSync('/usr/bin/du', ['-sk', app], { encoding: 'utf8' }).split('\t')[0]) / 1024;
  console.log(`установлено: ${app} (${size.toFixed(0)} МБ)`);
  const env: NodeJS.ProcessEnv = { HOME: os.homedir(), USER: process.env.USER, TMPDIR: process.env.TMPDIR, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'ru_RU.UTF-8' };
  const report = path.join(root, 'report.json');
  const r = spawnSync(exe, ['--selftest', '--config-dir', cfg, '--workspace', ws, '--report', report], { env, encoding: 'utf8', timeout: 300000 });
  process.stdout.write(r.stdout);
  if (!fs.existsSync(report)) throw new Error(`самотест не написал отчёт (код ${r.status}): ${(r.stderr ?? '').slice(-1500)}`);
  const rep = JSON.parse(fs.readFileSync(report, 'utf8')) as { ok: boolean; build: { packaged: boolean; commit: string }; checks: { id: string; ok: boolean; detail: string }[] };
  const programs = rep.checks.find((c) => c.id === 'programs')!;
  const problems = [
    !rep.build.packaged ? 'программа не считает себя установленной (нет build.json)' : '',
    !/ffmpeg: комплект · ffprobe: комплект · whisper: комплект/.test(programs.detail) ? `программы не из комплекта: ${programs.detail}` : '',
    !rep.ok ? 'обязательные проверки не прошли' : '',
  ].filter(Boolean);
  fs.copyFileSync(report, path.join(path.dirname(dmg), path.basename(dmg).replace(/\.dmg$/, '.selftest.json')));
  if (problems.length) { console.error(problems.join('\n')); process.exitCode = 1; }
  else console.log(`установка из ${path.basename(dmg)} в чистую папку прошла самотест, коммит ${rep.build.commit}`);
} finally {
  if (!process.argv.includes('--keep')) fs.rmSync(root, { recursive: true, force: true });
  else console.log(`оставлено: ${root}`);
}
