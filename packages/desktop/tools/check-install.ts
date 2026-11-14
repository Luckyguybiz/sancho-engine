// Installs a built .dmg into a clean folder and runs the installed program's self-test there, with an environment that
// has nothing of the developer's machine: PATH of the system only (no Homebrew ffmpeg, no Node), no SANCHO_* variables,
// fresh settings and working folders. While it runs, every process of the program's tree is sampled (executable path)
// and its open files are listed, and platform writes each program it starts (SANCHO_PROGRAM_LOG). Passes only when the
// report says the program is packaged, every bundled program came from its bundle, every required check is green and
// nothing ran or was opened from the source tree, Homebrew, /usr/local, Python or Google Chrome (milestone M7 b).
//
//   node packages/desktop/tools/check-install.ts --dmg FILE [--keep]

import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const arg = (f: string) => { const i = process.argv.indexOf(f); return i >= 0 ? process.argv[i + 1] : undefined; };
const dmg = arg('--dmg');
if (!dmg || !fs.existsSync(dmg)) throw new Error('нужен --dmg путь к образу');
if (process.platform !== 'darwin') throw new Error('проверка .dmg только на Mac');

/** Paths the installed program must never run or open. */
export const FORBIDDEN: [RegExp, string][] = [
  [/\/sancho-engine(-wt)?\//, 'дерево исходников'], [/^\/opt\/homebrew\//, 'Homebrew'], [/^\/usr\/local\//, '/usr/local'],
  [/[Pp]ython/, 'Python'], [/Google Chrome\.app/, 'Google Chrome'], [/\/Roblox Истории Claude\//, 'папка производства'],
];

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-install-check-'));
const mount = path.join(root, 'mnt'), apps = path.join(root, 'Applications'), cfg = path.join(root, 'config'), ws = path.join(root, 'Sancho Engine');
fs.mkdirSync(mount); fs.mkdirSync(apps);

/** pid -> [ppid, executable] for every process now. */
function processes(): Map<number, [number, string]> {
  const out = execFileSync('/bin/ps', ['-ax', '-o', 'pid=,ppid=,comm='], { encoding: 'utf8', maxBuffer: 16 << 20 });
  const m = new Map<number, [number, string]>();
  for (const line of out.split('\n')) {
    const r = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (r) m.set(Number(r[1]), [Number(r[2]), r[3].trim()]);
  }
  return m;
}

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
  const programLog = path.join(root, 'programs.jsonl');
  const env: NodeJS.ProcessEnv = { HOME: os.homedir(), USER: process.env.USER, TMPDIR: process.env.TMPDIR, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'ru_RU.UTF-8', SANCHO_PROGRAM_LOG: programLog };
  const report = path.join(root, 'report.json');
  // started from a clean folder, as Finder does (its working folder must not be the source tree this tool runs in)
  const child = spawn(exe, ['--selftest', '--config-dir', cfg, '--workspace', ws, '--report', report], { env, cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.on('data', (c: Buffer) => { stdout += c; process.stdout.write(c); });
  child.stderr.on('data', (c: Buffer) => { stderr += c; });
  // sample the program's process tree and the files its processes hold open while the self-test runs
  const seen = new Map<string, number>();
  const opened = new Set<string>();
  let samples = 0, lsofAt = 0;
  const tree = new Set<number>([child.pid!]);
  const timer = setInterval(() => {
    try {
      const ps = processes();
      for (let grown = true; grown;) {
        grown = false;
        for (const [pid, [ppid]] of ps) if (!tree.has(pid) && tree.has(ppid)) { tree.add(pid); grown = true; }
      }
      for (const pid of tree) { const p = ps.get(pid); if (p) seen.set(p[1], (seen.get(p[1]) ?? 0) + 1); }
      samples++;
      if (Date.now() - lsofAt > 1500) {
        lsofAt = Date.now();
        const alive = [...tree].filter((p) => ps.has(p));
        try {
          const l = execFileSync('/usr/sbin/lsof', ['-n', '-P', '-Fn', '-p', alive.join(',')], { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] });
          for (const line of l.split('\n')) if (line.startsWith('n/')) opened.add(line.slice(1));
        } catch (e) { const out = (e as { stdout?: string }).stdout; if (out) for (const line of out.split('\n')) if (line.startsWith('n/')) opened.add(line.slice(1)); }
      }
    } catch { /* a process ended between ps and lsof */ }
  }, 80);
  const code: number = await new Promise((r) => child.on('exit', (c) => r(c ?? -1)));
  clearInterval(timer);
  if (!fs.existsSync(report)) throw new Error(`самотест не написал отчёт (код ${code}): ${stderr.slice(-1500)}`);
  const rep = JSON.parse(fs.readFileSync(report, 'utf8')) as { ok: boolean; build: { packaged: boolean; commit: string }; checks: { id: string; ok: boolean; detail: string }[] };
  const started = fs.existsSync(programLog) ? fs.readFileSync(programLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { kind: string; name: string; path: string }) : [];
  const startedBy = new Map<string, number>();
  for (const s of started) startedBy.set(`${s.kind} ${s.name} ${s.path}`, (startedBy.get(`${s.kind} ${s.name} ${s.path}`) ?? 0) + 1);
  // /var is /private/var on a Mac: ps and lsof print the real path
  const realApp = fs.realpathSync(app);
  const transient = (p: string) => p.startsWith('(') || p === '<defunct>';
  const outside = (p: string) => !transient(p) && !p.startsWith(app + '/') && !p.startsWith(realApp + '/') && !/^\/(usr\/(bin|sbin|lib|libexec)|bin|sbin|System|Library\/Apple)\//.test(p);
  const short = (p: string) => p.replace(realApp, '<app>').replace(app, '<app>');
  const bad: string[] = [];
  for (const p of [...seen.keys(), ...started.map((s) => s.path), ...opened]) for (const [re, what] of FORBIDDEN) if (re.test(p)) bad.push(`${what}: ${p}`);
  const programs = rep.checks.find((c) => c.id === 'programs')!;
  const problems = [
    !rep.build.packaged ? 'программа не считает себя установленной (нет build.json)' : '',
    !/ffmpeg: комплект · ffprobe: комплект · whisper: комплект/.test(programs.detail) ? `программы не из комплекта: ${programs.detail}` : '',
    !rep.ok ? 'обязательные проверки не прошли' : '',
    ...[...new Set(bad)].map((b) => `запрещённый путь: ${b}`),
  ].filter(Boolean);
  const lines = [
    `Проверка установки ${path.basename(dmg)} · ${new Date().toISOString()}`,
    `установлено в: ${app} (${size.toFixed(0)} МБ); настройки ${cfg}; рабочая папка ${ws}; PATH=${env.PATH}`,
    `самотест: ${rep.ok ? 'пройден' : 'НЕ ПРОЙДЕН'}, коммит ${rep.build.commit}, код выхода ${code}`,
    '',
    `Процессы программы (${samples} снимков ps, путь · в скольких снимках):`,
    ...[...seen].sort((a, b) => b[1] - a[1]).map(([p, n]) => `  ${short(p)} · ${n}${transient(p) ? '  (процесс завершается)' : outside(p) ? '  (вне программы)' : ''}`),
    '',
    'Запуски через platform (SANCHO_PROGRAM_LOG, что · файл · сколько раз):',
    ...[...startedBy].map(([k, n]) => `  ${short(k)} · ${n}`),
    '',
    `Открытые файлы вне программы и системы (lsof, ${opened.size} путей всего):`,
    ...[...opened].filter((p) => outside(p) && !p.startsWith(root) && !p.startsWith(fs.realpathSync(root)) && !p.startsWith(os.tmpdir()) && !p.startsWith('/private/var/folders') && !p.startsWith('/dev/')).sort().slice(0, 40).map((p) => `  ${p}`),
    '',
    problems.length ? `ПРОБЛЕМЫ:\n${problems.map((p) => '  ' + p).join('\n')}` : 'Запрещённых путей нет: ни дерева исходников, ни Homebrew, ни /usr/local, ни Python, ни Google Chrome.',
    '',
  ];
  const textReport = dmg.replace(/\.dmg$/, '.install-check.txt');
  fs.writeFileSync(textReport, lines.join('\n'));
  fs.copyFileSync(report, dmg.replace(/\.dmg$/, '.selftest.json'));
  console.log('\n' + lines.join('\n'));
  console.log(`отчёт проверки: ${textReport}`);
  if (problems.length) process.exitCode = 1;
} finally {
  if (!process.argv.includes('--keep')) fs.rmSync(root, { recursive: true, force: true });
  else console.log(`оставлено: ${root}`);
}
