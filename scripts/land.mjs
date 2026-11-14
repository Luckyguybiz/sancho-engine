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
console.log(`Посажено на main: ${git(['-C', mainTree, 'rev-parse', '--short', 'HEAD'])} (${branch}).`);
