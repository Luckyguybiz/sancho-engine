// DEFECTS E3 · comparison and sheet runs: the shared .cache/out keeps one run of each tool, the frames drawn only for a
// sheet go once it is built, nothing without the tool's mark is touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dropFrames, startRun } from '../src/node/runs.ts';

const GONE = 999_999_999; // no process has this id

function tree(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-runs-'));
  const out = path.join(root, '.cache', 'out');
  const run = (name: string, mark: object | null) => {
    fs.mkdirSync(path.join(out, name), { recursive: true });
    fs.writeFileSync(path.join(out, name, 'sheet.jpg'), 'x');
    if (mark) fs.writeFileSync(path.join(out, name, '.sancho-run.json'), JSON.stringify(mark));
  };
  run('cmp-old', { tool: 'compare-baked', pid: GONE });
  run('cmp-running', { tool: 'compare-baked', pid: process.pid });
  run('cast', { tool: 'cast-sheet', pid: GONE });
  run('someone-else', null);
  return root;
}

test('a run in .cache/out replaces the finished runs of its own tool only', () => {
  const root = tree();
  try {
    const out = path.join(root, '.cache', 'out');
    const removed = startRun('compare-baked', path.join(out, 'cmp-new'), { root });
    assert.deepEqual(removed, ['cmp-old']);
    assert.deepEqual(fs.readdirSync(out).sort(), ['cast', 'cmp-new', 'cmp-running', 'someone-else']);
    assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'cmp-new', '.sancho-run.json'), 'utf8')).tool, 'compare-baked');
    // the same folder again: the run's own folder is never removed
    assert.deepEqual(startRun('compare-baked', path.join(out, 'cmp-new'), { root }), []);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a run outside .cache/out deletes nothing around it', () => {
  const root = tree();
  try {
    const elsewhere = path.join(root, 'mine', 'cmp');
    fs.mkdirSync(path.join(root, 'mine', 'cmp-old'), { recursive: true });
    fs.writeFileSync(path.join(root, 'mine', 'cmp-old', '.sancho-run.json'), JSON.stringify({ tool: 'compare-baked', pid: GONE }));
    assert.deepEqual(startRun('compare-baked', elsewhere, { root }), []);
    assert.ok(fs.existsSync(path.join(root, 'mine', 'cmp-old')));
    assert.ok(fs.existsSync(path.join(root, '.cache', 'out', 'cmp-old')), 'чужая папка запуска не трогает общий кэш');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('the frames of a sheet go once it is built, unless asked to keep them', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-frames-'));
  try {
    for (const f of ['studio-1.png', 'own-1.png', 'sheet.html', 'sheet.jpg', 'shots.json']) fs.writeFileSync(path.join(d, f), 'x');
    assert.equal(dropFrames(d, ['studio-1.png', 'own-1.png', 'sheet.html'], true), 0);
    assert.equal(fs.readdirSync(d).length, 5);
    assert.equal(dropFrames(d, ['studio-1.png', 'own-1.png', 'sheet.html', 'own-1.png', 'missing.png'], false), 3);
    assert.deepEqual(fs.readdirSync(d).sort(), ['sheet.jpg', 'shots.json']);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
