// DEFECTS E11 · audit В6: packages import only downwards (docs/ARCHITECTURE.md: app -> server -> pipeline -> media ->
// {backends, gates, audio} -> {render, assets} -> platform -> core -> schema; media judges the finished file with the
// gates, so it sits above them (second audit, 15 Nov: the test did not see media at all); inside a brace the package.json order,
// render on assets; publish beside gates, on schema only; cli sits with app; desktop, the shell, on top of all), and
// schema, core and the publish core touch no files, network, processes, clock or randomness. A violation fails here; a
// known one is listed with its audit finding and must leave the list when it is fixed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');
const RANK: Record<string, number> = { schema: 0, core: 1, platform: 1.5, assets: 2, render: 2.5, 'backend-studio': 3, 'backend-own': 3, gates: 3, audio: 3, publish: 3, media: 3.5, pipeline: 4, server: 5, cli: 6, app: 6, desktop: 7 };
const DIR: Record<string, string> = { schema: 'packages/schema', core: 'packages/core', platform: 'packages/platform', render: 'packages/render', assets: 'packages/assets', 'backend-studio': 'packages/backends/studio',
  'backend-own': 'packages/backends/own', gates: 'packages/gates', audio: 'packages/audio', media: 'packages/media', pipeline: 'packages/pipeline', publish: 'packages/publish', server: 'packages/server', cli: 'packages/cli', app: 'packages/app', desktop: 'packages/desktop' };
// known violations: file -> imported package, with the finding that will remove them
const KNOWN: Record<string, string> = {
  'packages/backends/own/tools/render-episode.ts -> pipeline': 'audit В6 (render)',
  'packages/backends/own/tools/render-stills.ts -> pipeline': 'audit В6 (render)',
};

const files = (dir: string): string[] => {
  const out: string[] = [];
  const walk = (d: string) => { if (!fs.existsSync(d)) return; for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (!['node_modules', 'test', 'tests', '.cache'].includes(e.name)) walk(p); } else if (/\.(ts|mts|mjs|js)$/.test(e.name)) out.push(p); } };
  walk(path.join(ROOT, dir));
  return out;
};
const ownerOf = (abs: string) => Object.entries(DIR).filter(([, d]) => abs.startsWith(path.join(ROOT, d) + path.sep)).sort((a, b) => b[1].length - a[1].length)[0]?.[0];

test('imports go only down the layers', () => {
  const found: string[] = [];
  const seenKnown = new Set<string>();
  for (const [pkg, dir] of Object.entries(DIR)) for (const f of files(dir)) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/(?:import|export)[^'"`]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      const spec = m[1] ?? m[2];
      let target: string | undefined;
      if (spec.startsWith('@sancho/')) target = spec.slice(8).split('/')[0];
      else if (spec.startsWith('.')) target = ownerOf(path.resolve(path.dirname(f), spec));
      if (!target || target === pkg || !(target in RANK)) continue;
      if (RANK[target] < RANK[pkg]) continue;
      const key = `${path.relative(ROOT, f).split(path.sep).join('/')} -> ${target}`;   // (KNOWN names files with a slash on every system)
      if (KNOWN[key]) { seenKnown.add(key); continue; }
      found.push(`${key} (${pkg} ${RANK[pkg]} imports ${target} ${RANK[target]})`);
    }
  }
  assert.deepEqual(found, []);
  assert.deepEqual(Object.keys(KNOWN).filter((k) => !seenKnown.has(k)), [], 'a known violation was fixed: remove it from KNOWN');
});

test('schema, core and the publish core touch no files, network, processes, clock or randomness', () => {
  const bad: string[] = [];
  for (const dir of ['packages/schema/src', 'packages/core/src', 'packages/publish/src/core']) for (const f of files(dir)) {
    const src = fs.readFileSync(f, 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    const rules: [RegExp, string][] = [[/from\s+['"](node:)?(fs|net|http|https|child_process|os|worker_threads|dgram|tls)['"]/, 'a system module'],
      [/\bDate\.now\(|\bnew Date\(|\bperformance\.now\(/, 'the clock'], [/\bMath\.random\(/, 'randomness'], [/\bfetch\(|\bXMLHttpRequest\b/, 'the network'], [/\bprocess\.(env|cwd|argv)\b/, 'the process']];
    for (const [re, what] of rules) if (re.test(src)) bad.push(`${path.relative(ROOT, f)}: ${what}`);
  }
  assert.deepEqual(bad, []);
});
