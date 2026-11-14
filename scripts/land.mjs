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
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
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

// The checks wait their turn on the machine: run next to a render build they starved each other, and sessions
// stopped with "waiting for a free queue" until someone woke them (14 Nov). The landing does not hold the heavy
// slot itself: tests that render take it on their own. `--no-wait` skips the wait.
async function waitForQuietMachine() {
  if (process.argv.includes('--no-wait')) return;
  let slotHolder, availableGB;
  try {
    ({ slotHolder } = await import(pathToFileURL(join(here, 'packages/platform/src/slot.ts')).href));
    ({ availableGB } = await import(pathToFileURL(join(here, 'packages/platform/src/machine.ts')).href));
  } catch { return; } // a tree without the platform package has nothing to wait for
  const NEED_GB = 2;
  const deadline = Date.now() + 60 * 60_000;
  let told = '';
  for (;;) {
    const h = slotHolder();
    const free = availableGB();
    const why = h ? `идёт тяжёлая задача «${h.name}» (процесс ${h.pid})`
      : free < NEED_GB ? `свободной памяти ${free.toFixed(1)} ГБ, нужно ${NEED_GB}` : '';
    if (!why) return;
    if (Date.now() > deadline) fail(`Посадка не дождалась своей очереди за час: ${why}. main не тронут.`);
    if (why !== told) { told = why; console.log(`Посадка ждёт: ${why}.`); }
    await new Promise((r) => setTimeout(r, 5000));
  }
}

ensureDeps(here);
await waitForQuietMachine();
for (const [name, cmd] of [['проверка типов', ['run', 'typecheck']], ['тесты', ['test']]]) {
  const r = spawnSync('npm', cmd, { cwd: here, stdio: 'inherit' });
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
