// The memo of a check (memo.ts): the same plan, command, engine, library and named files give the answer kept; a change
// of any of them is another check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { keysMemo, namedFiles, openCheckMemo, sourcesHash } from '../src/memo.ts';

function world(): { dir: string; repo: string; lib: string; voice: string; open: (o?: { planText?: string; args?: string[]; also?: string[] }) => ReturnType<typeof openCheckMemo> } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'memo-')), repo = path.join(dir, 'repo'), lib = path.join(dir, 'lib'), voice = path.join(dir, 'line.wav');
  fs.mkdirSync(path.join(repo, 'packages', 'core', 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'packages', 'backends', 'own', 'tools'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'packages', 'core', 'src', 'a.ts'), 'export const a = 1;');
  fs.writeFileSync(path.join(repo, 'packages', 'backends', 'own', 'tools', 'tool.ts'), 'tool 1');
  fs.mkdirSync(lib);
  fs.writeFileSync(path.join(lib, 'manifest.json'), '{"entries":[]}');
  fs.writeFileSync(voice, 'voice 1');
  const open = (o: { planText?: string; args?: string[]; also?: string[] } = {}) => {
    const planText = o.planText ?? JSON.stringify({ id: 'p', lines: [{ voice }] });
    return openCheckMemo({ repo, dir: path.join(dir, 'checks'), planText, plan: JSON.parse(planText), args: o.args ?? ['--lib', lib, '--check'], library: lib, also: o.also });
  };
  return { dir, repo, lib, voice, open };
}

test('the answer of a check is kept and told again; a change of the plan, the command, the engine, the library or a named file is another check', () => {
  const w = world();
  try {
    assert.equal(w.open().hit, null, 'nothing kept yet');
    w.open().save(1);
    assert.deepEqual(w.open().hit, { code: 1, out: '', err: '' });
    // the plan
    assert.equal(w.open({ planText: JSON.stringify({ id: 'p', lines: [{ voice: w.voice }], more: 1 }) }).hit, null);
    // the command
    assert.equal(w.open({ args: ['--lib', w.lib, '--check', '--crowd'] }).hit, null);
    assert.ok(w.open().hit, 'the first one is still there');
    // a file the plan names: the take of a line recorded again
    fs.writeFileSync(w.voice, 'voice 2, longer');
    assert.equal(w.open().hit, null, 'the voice of a line changed');
    w.open().save(0);
    assert.equal(w.open().hit?.code, 0);
    // the library
    fs.writeFileSync(path.join(w.lib, 'manifest.json'), '{"entries":[{"path":"props/a.json"}]}');
    assert.equal(w.open().hit, null, 'the library changed');
    w.open().save(0);
    // the engine: its core, its tool
    fs.writeFileSync(path.join(w.repo, 'packages', 'core', 'src', 'a.ts'), 'export const a = 2;');
    assert.equal(w.open().hit, null, 'the core changed');
    w.open().save(0);
    fs.writeFileSync(path.join(w.repo, 'packages', 'backends', 'own', 'tools', 'tool.ts'), 'tool 2');
    assert.equal(w.open().hit, null, 'the tool changed');
    // the video a check measures: there, then another
    const video = path.join(w.dir, 'out.mp4');
    w.open({ also: [video] }).save(0);
    assert.ok(w.open({ also: [video] }).hit);
    fs.writeFileSync(video, 'frames');
    assert.equal(w.open({ also: [video] }).hit, null, 'the video came to be');
  } finally { fs.rmSync(w.dir, { recursive: true, force: true }); }
});

test('the print of the engine is its code by path and bytes; the files a plan names are told with their size', () => {
  const w = world();
  try {
    const a = sourcesHash(w.repo);
    assert.equal(sourcesHash(w.repo), a);
    fs.writeFileSync(path.join(w.repo, 'packages', 'core', 'src', 'b.ts'), '');
    assert.notEqual(sourcesHash(w.repo), a, 'a new file of the code');
    const named = namedFiles({ lines: [{ voice: w.voice, text: 'not/a/file.wav' }], audio: { cues: [{ file: w.voice }] } });
    assert.equal(named.length, 1, 'a file there is, told once');
    assert.ok(named[0].startsWith(`${w.voice} 7 `), named[0]);
  } finally { fs.rmSync(w.dir, { recursive: true, force: true }); }
});

test('the keys of shots are kept by the same print, whichever shots a run asks for; two runs that write at once keep both', () => {
  const w = world();
  try {
    const planText = JSON.stringify({ id: 'p', lines: [{ voice: w.voice }] });
    const open = (args: string[], text = planText) => keysMemo({ repo: w.repo, dir: path.join(w.dir, 'keys'), planText: text, plan: JSON.parse(text), args, library: w.lib });
    const a = open(['--lib', w.lib, '--shots', '1-2', '--cache-plan', '--keys']);
    assert.equal(a.get('1', 30), undefined);
    a.set('1', 30, { key: 'k1', whole: 'w1' }); a.set('2', 12, { key: 'k2' }); a.putText('steps 0-42', '[]');
    // another run of the same plan asks for other shots and writes meanwhile
    const b = open(['--lib', w.lib, '--shots', '3-3', '--workers', '4']);
    b.set('3', 9, { key: 'k3', prior: 'p3' });
    a.flush(); b.flush();
    const c = open(['--lib', w.lib]);
    assert.deepEqual([c.get('1', 30), c.get('2', 12), c.get('3', 9)], [{ key: 'k1', whole: 'w1' }, { key: 'k2' }, { key: 'k3', prior: 'p3' }]);
    assert.equal(c.text('steps 0-42'), '[]');
    assert.equal(c.get('1', 31), undefined, 'a shot of another length is another shot');
    // what changes the picture is another print: the size, the tune, the plan
    assert.equal(open(['--lib', w.lib, '--size', '1280x720']).get('1', 30), undefined);
    assert.equal(open(['--lib', w.lib, '--tune', '{}']).get('1', 30), undefined);
    assert.equal(open(['--lib', w.lib], JSON.stringify({ id: 'p2' })).get('1', 30), undefined);
  } finally { fs.rmSync(w.dir, { recursive: true, force: true }); }
});
