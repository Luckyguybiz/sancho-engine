// DEFECTS E21 (coordinator, 15 Nov): `sancho build` of granny-loud 1-12 wrote its journal and its draft and then held the
// run-heavy queue at 0% CPU with no child: two unix sockets kept its event loop busy, the stderr pipes of the headless
// Chrome it started, whose crash reporter outlives Chrome and keeps their write ends open. A finished command now gets
// a few seconds for its loop to empty, then names what holds it and exits with its own code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasProgram } from '@sancho/platform';

const SUPPORT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../support');

/** run a support script as a command: its output, its exit code and the seconds from its «готово» to its exit */
function run(file: string, env: Record<string, string> = {}, killAfterMs = 30000): Promise<{ out: string; err: string; code: number | null; after: number }> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['--no-warnings', path.join(SUPPORT, file)], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '', done = 0;
    p.stdout.on('data', (c) => { out += c; if (!done && /готово/.test(out)) done = Date.now(); });
    p.stderr.on('data', (c) => { err += c; });
    const kill = setTimeout(() => p.kill('SIGKILL'), killAfterMs);
    p.on('exit', (code) => { clearTimeout(kill); resolve({ out, err, code, after: done ? (Date.now() - done) / 1000 : Infinity }); });
  });
}
const group = (out: string) => Number(/группа (\d+)/.exec(out)?.[1]);
const killGroup = (pid: number) => { try { process.kill(-pid, 'SIGKILL'); } catch { /* gone */ } };

// (the child is a line of /bin/sh that leaves its pipe to a background job: there is no such shell on Windows)
test('a command whose child left a pipe open exits a moment after its last word, names the pipe and keeps its code', { skip: process.platform === 'win32' ? 'нет /bin/sh' : false, timeout: 60000 }, async () => {
  const r = await run('held-pipe.ts');
  killGroup(group(r.out));
  assert.equal(r.code, 3, r.err);
  assert.ok(r.after < 3, `вышла через ${r.after} с`);
  assert.match(r.err, /команда закончила работу, но процесс держат: .*Pipe.*; выхожу/);
  // without the guard the same command waits for the survivor (the build of v9 waited minutes)
  const held = await run('held-pipe.ts', { GUARD: '0' }, 4000);
  killGroup(group(held.out));
  assert.equal(held.code, null, 'killed: it would not leave by itself');
});

test('the picture renderer closed: the command leaves in seconds', { skip: hasProgram('chrome') ? false : 'нет Chrome', timeout: 120000 }, async () => {
  const r = await run('chrome-closed.ts', {}, 90000);
  assert.equal(r.code, 0, r.err.slice(-800));
  assert.ok(r.after < 8, `вышла через ${r.after} с; ${r.err.slice(-400)}`);
});
