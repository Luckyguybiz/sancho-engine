// The shell itself, without a window: Electron with --selftest renders in its own hidden windows (WebGPU on Metal or
// Direct3D 12), checks the reference frame of the built-in scene and determinism across two windows, the Studio
// references of the hook when the source tree has them (same thresholds as tests/render-golden.test.ts with the
// external Chrome), encodes, recognises a phrase with the bundled whisper.cpp and writes its report.
// Skipped, with the reason, only where there is no display or the shell is not set up in this tree; on the acceptance
// machine (SANCHO_ACCEPTANCE=1) those are failures.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { electronPath } from '../tools/electron.ts';
import { goldenSetPresent } from './golden.ts';

const APP = path.resolve(import.meta.dirname, '..');
const noDisplay = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
const electron = electronPath();
const why = noDisplay ? 'нет дисплея: окнам оболочки негде жить' : !electron ? 'оболочка не установлена в этом дереве (node packages/desktop/tools/setup.ts)' : '';
if (why && process.env.SANCHO_ACCEPTANCE === '1') test('acceptance: the shell self-test can run here', () => assert.fail(why));

interface Check { id: string; ok: boolean; required: boolean; detail: string }

test('shell self-test without a window: hidden-window render, reference frame, determinism, encoding, speech', { skip: why || false, timeout: 300000 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-shell-test-'));
  try {
    const ws = path.join(dir, 'ws'), cfg = path.join(dir, 'cfg'), report = path.join(dir, 'report.json');
    const r = spawnSync(electron!, [APP, '--selftest', '--config-dir', cfg, '--workspace', ws, '--report', report], { encoding: 'utf8', timeout: 280000, killSignal: 'SIGKILL', env: { ...process.env, ELECTRON_ENABLE_LOGGING: '' } });
    // SIGKILL, not the default SIGTERM: a shell that hangs under a loaded machine ignored SIGTERM and held node --test and
    // the landing for 17 minutes (15 Nov, load average 200); killed, the test fails with what it printed
    assert.notEqual(r.signal, 'SIGKILL', `самотест оболочки не уложился в 280 с (машина перегружена?):\n${String(r.stdout).slice(-1500)}`);
    const out = `${r.stdout}\n${(r.stderr ?? '').split('\n').filter((l) => !/ExperimentalWarning|trace-warnings/.test(l)).join('\n')}`;
    assert.ok(fs.existsSync(report), `отчёта нет, код ${r.status}:\n${out.slice(-2000)}`);
    const rep = JSON.parse(fs.readFileSync(report, 'utf8')) as { ok: boolean; checks: Check[]; build: { host: string; electron: string } };
    const by = (id: string) => rep.checks.find((c) => c.id === id);
    for (const id of ['version', 'programs', 'webgpu', 'frame', 'encode', 'speech', 'secrets']) assert.equal(by(id)?.ok, true, `${id}: ${by(id)?.detail}`);
    assert.match(by('frame')!.detail, /детерминизм есть/);
    assert.match(rep.build.host, /^electron Chrome\/\d+.* Electron\/45\./, 'рисует окно оболочки, а не внешний Chrome');
    if (goldenSetPresent()) assert.equal(by('golden')?.ok, true, `кадр хука против Studio через окно оболочки: ${by('golden')?.detail}`);
    assert.equal(rep.ok, true, out.slice(-1500));
    assert.equal(r.status, 0);
    // the report lands in the logs of the given settings folder as well
    assert.ok(fs.readdirSync(path.join(cfg, 'logs')).some((f) => /^selftest-.*\.txt$/.test(f)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
