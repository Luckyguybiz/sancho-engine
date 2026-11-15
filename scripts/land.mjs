#!/usr/bin/env node
// Lands a work branch on main. main never receives a commit that was not rebased, type-checked and tested.
//
// Each session edits only in its own worktree (~/sancho-engine-wt/<name>, branch work/<name>).
// The main checkout (~/sancho-engine) is for integration: nobody edits there, so one session's
// unfinished work can never change what another session renders, measures or tests (DEFECTS E11).
//
//   node scripts/land.mjs            run inside your worktree, with everything committed
//   node scripts/land.mjs --check    rebase + typecheck + tests, do not move main
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// A tree's node_modules must match its package-lock.json: a workspace added by another session otherwise
// has no link and the type check fails for a reason that is not the lander's change.
function ensureDeps(dir) {
  const lock = join(dir, 'package-lock.json');
  if (!existsSync(lock)) return;
  const want = createHash('sha256').update(readFileSync(lock)).digest('hex');
  const marker = join(dir, 'node_modules', '.sancho-lock-sha');
  if (existsSync(marker) && readFileSync(marker, 'utf8').trim() === want) return;
  console.log(`Обновляю зависимости в ${dir} (изменился package-lock.json).`);
  const r = spawnSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: dir, stdio: 'inherit' });
  if (r.status !== 0) { console.error('npm ci не прошёл.'); process.exit(1); }
  writeFileSync(marker, want + '\n');
}

const check = process.argv.includes('--check');
const git = (args, opts = {}) => execFileSync('git', args, { encoding: 'utf8', ...opts }).trim();
const fail = (msg) => { console.error(msg); process.exit(1); };

const here = git(['rev-parse', '--show-toplevel']);
const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']);
if (!branch.startsWith('work/')) fail(`Ветка ${branch}: посадка идёт только из рабочих веток work/<имя>.`);
if (git(['status', '--porcelain', '--untracked-files=no'])) fail('В рабочем дереве есть незакоммиченные правки отслеживаемых файлов: закоммить или убери.');

const mainTree = git(['worktree', 'list', '--porcelain']).split('\n').find((l) => l.startsWith('worktree ')).slice('worktree '.length);
if (git(['-C', mainTree, 'rev-parse', '--abbrev-ref', 'HEAD']) !== 'main') fail(`Главная копия ${mainTree} не на ветке main.`);

const rebase = spawnSync('git', ['rebase', 'main'], { cwd: here, stdio: 'inherit' });
if (rebase.status !== 0) fail('Перенос на main остановился на конфликте: разреши, `git rebase --continue`, затем запусти посадку снова.');

// One landing at a time, and never behind a render build.
// 15 Nov: with builds running all night the landings queued behind the heavy slot (and behind run-heavy) and eleven
// commits of three sessions waited for hours. A landing needs memory, not the render slot: its tests get a lock
// folder of their own (SANCHO_LOCK_DIR), so a test that renders does not wait for a real build, and a lock file in
// the main checkout keeps two landings from racing for main. `--no-wait` skips both waits.
const landLock = join(git(['-C', mainTree, 'rev-parse', '--absolute-git-dir']), 'sancho-land.lock');
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
function releaseLandLock() {
  try { if (Number(readFileSync(landLock, 'utf8').split(' ')[0]) === process.pid) rmSync(landLock, { force: true }); } catch { /* gone */ }
}
async function takeLandLock() {
  const deadline = Date.now() + 60 * 60_000;
  let told = '';
  for (;;) {
    try {
      writeFileSync(landLock, `${process.pid} ${branch} ${new Date().toISOString()}\n`, { flag: 'wx' });
      process.once('exit', releaseLandLock);
      return;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let holder = '';
      try { holder = readFileSync(landLock, 'utf8').trim(); } catch { continue; }
      const pid = Number(holder.split(' ')[0]);
      if (!pid || !alive(pid)) { try { rmSync(landLock, { force: true }); } catch { /* raced */ } continue; }
      if (Date.now() > deadline) fail(`Посадка не дождалась своей очереди за час: сажает ${holder}. main не тронут.`);
      if (holder !== told) { told = holder; console.log(`Посадка ждёт другую посадку: ${holder}.`); }
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}
async function waitForMemory() {
  let availableGB;
  try { ({ availableGB } = await import(pathToFileURL(join(here, 'packages/platform/src/machine.ts')).href)); } catch { return; }
  const NEED_GB = 2;
  const deadline = Date.now() + 30 * 60_000;
  let told = false;
  for (;;) {
    const free = availableGB();
    if (free >= NEED_GB) return;
    if (Date.now() > deadline) fail(`Посадка не дождалась памяти за полчаса: свободно ${free.toFixed(1)} ГБ, нужно ${NEED_GB}. main не тронут.`);
    if (!told) { told = true; console.log(`Посадка ждёт память: свободно ${free.toFixed(1)} ГБ, нужно ${NEED_GB}.`); }
    await new Promise((r) => setTimeout(r, 5000));
  }
}

const wait = !process.argv.includes('--no-wait');
if (wait) await takeLandLock();
// main may have moved while this landing waited for the one before it
const again = spawnSync('git', ['rebase', 'main'], { cwd: here, stdio: 'inherit' });
if (again.status !== 0) fail('Перенос на main остановился на конфликте: разреши, `git rebase --continue`, затем запусти посадку снова.');
ensureDeps(here);
if (wait) await waitForMemory();
const testEnv = { ...process.env, SANCHO_LOCK_DIR: mkdtempSync(join(tmpdir(), 'sancho-land-locks-')) };
for (const [name, cmd] of [['проверка типов', ['run', 'typecheck']], ['тесты', ['test']]]) {
  const r = spawnSync('npm', cmd, { cwd: here, stdio: 'inherit', env: testEnv });
  if (r.status !== 0) fail(`Посадка отменена: ${name} не прошли. main не тронут.`);
}
if (check) { console.log('Проверка пройдена, main не тронут (--check).'); process.exit(0); }

if (git(['-C', mainTree, 'status', '--porcelain', '--untracked-files=no'])) {
  fail(`В главной копии ${mainTree} есть незакоммиченные правки: там никто не правит. Перенеси их в своё рабочее дерево.`);
}
const merge = spawnSync('git', ['-C', mainTree, 'merge', '--ff-only', branch], { stdio: 'inherit' });
if (merge.status !== 0) fail('main не сдвинулся: кто-то посадил правки раньше или мешает неотслеживаемый файл в главной копии. Повтори посадку.');
ensureDeps(mainTree);
console.log(`Посажено на main: ${git(['-C', mainTree, 'rev-parse', '--short', 'HEAD'])} (${branch}).`);
