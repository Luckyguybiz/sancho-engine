// A command whose child leaves a survivor holding the child's stderr (the shell exits, its sleep keeps the write end,
// as Chrome's crash reporter keeps Chrome's): the pipe never ends and the event loop never empties.
import { spawn } from 'node:child_process';
import { exitWhenDone } from '@sancho/cli/exit';

const p = spawn('/bin/sh', ['-c', 'sleep 20 1>&2 & exit 0'], { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
p.stderr!.on('data', () => {});
console.log(`группа ${p.pid}`);
p.on('exit', () => {
  process.exitCode = 3;
  console.log('готово');
  if (process.env.GUARD !== '0') exitWhenDone({ graceMs: 500 });
});
