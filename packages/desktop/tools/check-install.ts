// Installs a built .dmg into a clean folder and runs the installed program's self-test there, with an environment that
// has nothing of the developer's machine: PATH of the system only (no Homebrew ffmpeg, no Node), no SANCHO_* variables,
// fresh settings and working folders. While it runs, every process of the program's tree is sampled (executable path)
// and its open files are listed, and platform writes each program it starts (SANCHO_PROGRAM_LOG). Passes only when the
// report says the program is packaged, every bundled program came from its bundle, every required check is green and
// nothing ran or was opened from the source tree, Homebrew, /usr/local, Python or Google Chrome (milestone M7 b).
//
// With --build the installed program then builds a video of a working folder prepared beforehand (episodes imported,
// the asset library installed: nothing of the project placed by hand), the same call as the build button, watched the
// same way; the build passes when it finishes with a file and touched nothing forbidden (<dmg>.build-check.txt).
//
// With --proof DIR the installed program then takes pictures of its screens (videos, build, the viewer, the publish
// schedule, the system section; --more plan,voice adds others) for docs/proof: a screen is accepted by its picture.
//
//   node packages/desktop/tools/check-install.ts --dmg FILE [--workspace DIR] [--build ID [--shots A-B] [--draft] [--stop-after S]] [--keep]
//   (--stop-after S: «Остановить» after S seconds; the check passes when the build ends stopped, not failed)
//        [--proof DIR [--video ID] [--publishing DIR] [--screens a,b] [--more plan,voice] [--size WxH] [--watch-script JS]]

import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const arg = (f: string) => { const i = process.argv.indexOf(f); return i >= 0 ? process.argv[i + 1] : undefined; };
const dmg = arg('--dmg');
if (!dmg || !fs.existsSync(dmg)) throw new Error('нужен --dmg путь к образу');
if (process.platform !== 'darwin') throw new Error('проверка .dmg только на Mac');
const buildId = arg('--build');
if (buildId && !arg('--workspace')) throw new Error('--build собирает в подготовленной рабочей папке: нужен --workspace');

/** Paths the installed program must never run or open. */
export const FORBIDDEN: [RegExp, string][] = [
  [/\/sancho-engine(-wt)?\//, 'дерево исходников'], [/^\/opt\/homebrew\//, 'Homebrew'], [/^\/usr\/local\//, '/usr/local'],
  [/[Pp]ython/, 'Python'], [/Google Chrome\.app/, 'Google Chrome'], [/\/Roblox Истории Claude\//, 'папка производства'],
];

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-install-check-'));
const mount = path.join(root, 'mnt'), apps = path.join(root, 'Applications'), cfg = path.join(root, 'config');
const ws = arg('--workspace') ? path.resolve(arg('--workspace')!) : path.join(root, 'Sancho Engine');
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

interface Watched { code: number; stdout: string; stderr: string; seen: Map<string, number>; opened: Set<string>; samples: number; started: { kind: string; name: string; path: string }[] }

/** Run the installed program with the bare environment and watch its process tree, open files and program starts. */
async function watched(exe: string, args: string[], env: NodeJS.ProcessEnv, programLog: string): Promise<Watched> {
  const child = spawn(exe, args, { env: { ...env, SANCHO_PROGRAM_LOG: programLog }, cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.on('data', (c: Buffer) => { stdout += c; process.stdout.write(c); });
  child.stderr.on('data', (c: Buffer) => { stderr += c; });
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
  const started = fs.existsSync(programLog) ? fs.readFileSync(programLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { kind: string; name: string; path: string }) : [];
  return { code, stdout, stderr, seen, opened, samples, started };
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
  const env: NodeJS.ProcessEnv = { HOME: os.homedir(), USER: process.env.USER, TMPDIR: process.env.TMPDIR, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'ru_RU.UTF-8' };
  // /var is /private/var on a Mac: ps and lsof print the real path
  const realApp = fs.realpathSync(app);
  const realRoot = fs.realpathSync(root);
  const realWs = fs.existsSync(ws) ? fs.realpathSync(ws) : ws;
  const transient = (p: string) => p.startsWith('(') || p === '<defunct>';
  const outside = (p: string) => !transient(p) && !p.startsWith(app + '/') && !p.startsWith(realApp + '/') && !/^\/(usr\/(bin|sbin|lib|libexec)|bin|sbin|System|Library\/Apple)\//.test(p);
  const short = (p: string) => p.replace(realApp, '<app>').replace(app, '<app>');
  /** forbidden paths a run touched, and the lines of its part of the report */
  const watchReport = (w: Watched): { bad: string[]; lines: string[] } => {
    const bad: string[] = [];
    // the working folder is the user's own place wherever it lies (a check may keep it in the repository's cache):
    // what the program opens there is its work, not a path of the developer's machine; programs it runs are still judged
    const inWorkspace = (p: string) => p.startsWith(ws + path.sep) || p.startsWith(realWs + path.sep);
    for (const p of [...w.seen.keys(), ...w.started.map((s) => s.path)]) for (const [re, what] of FORBIDDEN) if (re.test(p)) bad.push(`${what}: ${p}`);
    for (const p of w.opened) if (!inWorkspace(p)) for (const [re, what] of FORBIDDEN) if (re.test(p)) bad.push(`${what}: ${p}`);
    for (const s of w.started) if (outside(s.path)) bad.push(`программа не из комплекта и не из системы: ${s.name} ${s.path}`);
    const startedBy = new Map<string, number>();
    for (const s of w.started) startedBy.set(`${s.kind} ${s.name} ${s.path}`, (startedBy.get(`${s.kind} ${s.name} ${s.path}`) ?? 0) + 1);
    const elsewhere = (p: string) => outside(p) && !p.startsWith(root) && !p.startsWith(realRoot) && !p.startsWith(ws) && !p.startsWith(os.tmpdir()) && !p.startsWith('/private/var/folders') && !p.startsWith('/dev/');
    return {
      bad: [...new Set(bad)],
      lines: [
        `Процессы программы (${w.samples} снимков ps, путь · в скольких снимках):`,
        ...[...w.seen].sort((a, b) => b[1] - a[1]).map(([p, n]) => `  ${short(p)} · ${n}${transient(p) ? '  (процесс завершается)' : outside(p) ? '  (вне программы)' : ''}`),
        '',
        'Запуски через platform (SANCHO_PROGRAM_LOG, что · файл · сколько раз):',
        ...[...startedBy].map(([k, n]) => `  ${short(k)} · ${n}`),
        '',
        `Открытые файлы вне программы, системы и рабочей папки (lsof, ${w.opened.size} путей всего):`,
        ...[...w.opened].filter(elsewhere).sort().slice(0, 40).map((p) => `  ${p}`),
      ],
    };
  };

  // the self-test
  const report = path.join(root, 'report.json');
  const st = await watched(exe, ['--selftest', '--config-dir', cfg, '--workspace', ws, '--report', report], env, path.join(root, 'programs-selftest.jsonl'));
  if (!fs.existsSync(report)) throw new Error(`самотест не написал отчёт (код ${st.code}): ${st.stderr.slice(-1500)}`);
  const rep = JSON.parse(fs.readFileSync(report, 'utf8')) as { ok: boolean; build: { packaged: boolean; commit: string }; checks: { id: string; ok: boolean; detail: string }[] };
  const sr = watchReport(st);
  const programs = rep.checks.find((c) => c.id === 'programs')!;
  const problems = [
    !rep.build.packaged ? 'программа не считает себя установленной (нет build.json)' : '',
    !/ffmpeg: комплект · ffprobe: комплект · whisper: комплект/.test(programs.detail) ? `программы не из комплекта: ${programs.detail}` : '',
    !rep.ok ? 'обязательные проверки не прошли' : '',
    ...sr.bad.map((b) => `запрещённый путь: ${b}`),
  ].filter(Boolean);
  const lines = [
    `Проверка установки ${path.basename(dmg)} · ${new Date().toISOString()}`,
    `установлено в: ${app} (${size.toFixed(0)} МБ); настройки ${cfg}; рабочая папка ${ws}; PATH=${env.PATH}`,
    `самотест: ${rep.ok ? 'пройден' : 'НЕ ПРОЙДЕН'}, коммит ${rep.build.commit}, код выхода ${st.code}`,
    '',
    ...sr.lines,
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

  // a video build of the prepared working folder, as the build button does it
  if (buildId) {
    const jobFile = path.join(root, 'build.json');
    const t0 = Date.now();
    const args = ['--build', buildId, '--config-dir', cfg, '--workspace', ws, '--report', jobFile, ...(arg('--shots') ? ['--shots', arg('--shots')!] : []), ...(process.argv.includes('--draft') ? ['--draft'] : []), ...(arg('--stop-after') ? ['--stop-after', arg('--stop-after')!] : [])];
    const stopping = !!arg('--stop-after');
    const b = await watched(exe, args, env, path.join(root, 'programs-build.jsonl'));
    const job = fs.existsSync(jobFile) ? JSON.parse(fs.readFileSync(jobFile, 'utf8')) as { state: string; error?: string; result?: { release: string | null; draft?: string; dir: string; gates?: { pass: boolean; counts: Record<string, number> }; range?: { from: number; to: number; total: number; fps: number }; picture?: { drawn: number; cached: number } } } : null;
    const file = job?.result?.release ?? job?.result?.draft ?? null;
    const br = watchReport(b);
    const probe = file && fs.existsSync(file) ? execFileSync(path.join(app, 'Contents', 'Resources', 'vendor', 'bin', 'ffprobe'), ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height', '-of', 'compact', file], { encoding: 'utf8' }).trim() : '';
    const bproblems = [
      !job ? `программа не написала отчёт сборки (код ${b.code}): ${b.stderr.slice(-800)}` : stopping ? (job.state !== 'stopped' ? `«Остановить» не остановила сборку: она кончилась состоянием ${job.state}${job.error ? ` (${job.error})` : ''}` : '') : job.state !== 'done' ? `сборка остановилась: ${job.error}` : '',
      !stopping && job?.state === 'done' && !(file && fs.existsSync(file)) ? 'сборка закончилась без файла ролика' : '',
      ...br.bad.map((x) => `запрещённый путь: ${x}`),
    ].filter(Boolean);
    const blines = [
      `Сборка из установленной программы ${path.basename(dmg)} · ${new Date().toISOString()}`,
      `план ${buildId}${arg('--shots') ? `, планы ${arg('--shots')}` : ''}; рабочая папка ${ws} (эпизод импортирован, библиотека установлена, данных проекта нет); ${((Date.now() - t0) / 1000).toFixed(0)} с, код выхода ${b.code}`,
      '',
      'Шаги (как их пишет программа):',
      ...b.stdout.split('\n').filter((l) => / с · /.test(l) || /^(готово|сборка остановилась|остановлена через)/.test(l)).map((l) => '  ' + l.trim()),
      '',
      job?.result ? `итог: ${file ?? '-'} · кадры ${job.result.range ? `${job.result.range.from}..${job.result.range.to} из ${job.result.range.total}, ${job.result.range.fps} к/с` : '?'} · сегменты нарисовано ${job.result.picture?.drawn ?? '?'}, из кэша ${job.result.picture?.cached ?? '?'} · ворота ${job.result.gates ? `${job.result.gates.pass ? 'пройдены' : 'не пройдены'} ${JSON.stringify(job.result.gates.counts)}` : 'не считались'}` : '',
      probe ? `файл (ffprobe комплекта): ${probe.replace(/\n/g, ' · ')}` : '',
      '',
      ...br.lines,
      '',
      bproblems.length ? `ПРОБЛЕМЫ:\n${bproblems.map((p) => '  ' + p).join('\n')}` : stopping ? 'Сборка из установленной программы остановлена кнопкой и кончилась состоянием «остановлена», запрещённых путей нет.' : 'Сборка прошла из установленной программы, запрещённых путей нет.',
      '',
    ].filter((l, i, a) => l !== '' || a[i - 1] !== '');
    const buildReport = dmg.replace(/\.dmg$/, stopping ? '.stop-check.txt' : '.build-check.txt');
    fs.writeFileSync(buildReport, blines.join('\n'));
    console.log('\n' + blines.join('\n'));
    console.log(`отчёт сборки: ${buildReport}`);
    if (bproblems.length) process.exitCode = 1;
  }

  // pictures of the screens from the installed program (docs/proof/app-<screen>-<date>.png): the same bare environment,
  // watched the same way; a screen is accepted by its picture
  const proofDir = arg('--proof');
  if (proofDir) {
    const dir = path.resolve(proofDir);
    fs.mkdirSync(dir, { recursive: true });
    const day = new Date().toLocaleDateString('sv-SE'); // the local date, YYYY-MM-DD
    const video = arg('--video') ?? buildId ?? '';
    const pub = arg('--publishing');
    const only = arg('--screens')?.split(',');
    // what must hold on a screen for its picture to count: a collapsed layout still gives a picture (15 Nov: the
    // viewer's video shrank to a strip 25 px wide after a style change and the picture was not looked at)
    const shown = (id: string) => `!document.getElementById('${id}').hidden`;
    const wide = `(() => { const v = document.querySelector('#watch-stage video'); if (!v) return false; const r = v.getBoundingClientRect(); return r.width >= 200 && r.height >= 300; })()`;
    const screens: { name: string; route: string; wait: number; script?: string; expect?: string }[] = [
      { name: 'videos', route: 'videos', wait: 3000, expect: `${shown('videos')} && document.querySelectorAll('#videos-list .video').length > 0` },
      ...(video ? [{ name: 'build', route: `build?id=${video}`, wait: 3000, expect: shown('build') }, { name: 'watch', route: `watch?id=${video}`, wait: 8000, script: arg('--watch-script') ?? 'player.seek(player.duration() / 2)', expect: `${shown('watch')} && ${wide}` }] : []),
      { name: 'publish', route: 'publish', wait: 3000, expect: shown('publish') },
      { name: 'system', route: 'selftest', wait: 3000, expect: shown('selftest') },
      ...(arg('--more')?.split(',').map((x) => ({ name: x.split('?')[0], route: x.includes('?') || !video ? x : `${x}?id=${video}`, wait: 6000 })) ?? []),
    ].filter((x) => !only || only.includes(x.name));
    const pbad: string[] = [];
    const made: string[] = [];
    // no screen names a path of this machine in full: inside the working folder from its root, the home as «~»
    const noPaths = `!/\\/Users\\/|[A-Z]:\\\\Users\\\\/.test(document.querySelector('main').innerText)`;
    for (const sc of screens) {
      const file = path.join(dir, `app-${sc.name}-${day}.png`);
      fs.rmSync(file, { force: true });
      const expect = [sc.expect, noPaths].filter(Boolean).map((x) => `(${x})`).join(' && ');
      const w = await watched(exe, ['--config-dir', cfg, '--workspace', ws, '--screenshot', file, '--route', sc.route, '--size', arg('--size') ?? '1440x900', '--screenshot-wait', String(sc.wait), '--expect', expect,
        ...(sc.script ? ['--script', sc.script] : []), ...(pub ? ['--publishing', path.resolve(pub)] : [])], env, path.join(root, `programs-proof-${sc.name}.jsonl`));
      if (fs.existsSync(file) && fs.statSync(file).size > 20000) made.push(file); else pbad.push(`снимок экрана ${sc.name} не получился (код ${w.code}): ${w.stderr.slice(-300)}`);
      if (w.code === 3) pbad.push(`экран ${sc.name}: на странице не выполнено условие снимка (${w.stderr.trim().split('\n').pop()?.slice(0, 300)})`);
      if (w.code === 4) pbad.push(`экран ${sc.name}: программа не вышла после снимка за минуту`);
      pbad.push(...watchReport(w).bad.map((x) => `${sc.name}: запрещённый путь: ${x}`));
    }
    console.log(`\nСнимки экранов из установленной программы (${path.basename(dmg)}, коммит ${rep.build.commit}):\n${made.map((f) => '  ' + f).join('\n')}`);
    if (pbad.length) { console.log(`ПРОБЛЕМЫ снимков:\n${pbad.map((x) => '  ' + x).join('\n')}`); process.exitCode = 1; }
  }
} finally {
  if (!process.argv.includes('--keep')) fs.rmSync(root, { recursive: true, force: true });
  else console.log(`оставлено: ${root}`);
}
