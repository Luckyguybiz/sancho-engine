// Audit В3, DEFECTS E12 · the program depends on nothing installed on the machine: no system ffmpeg, Python, Chrome,
// no paths of one machine. Code that ships (packages/*/src) starts processes only through @sancho/platform, which in
// the installed program runs the bundled copies and nothing else. A known violation is listed with its owner and must
// leave the list when its file moves to platform; a new one fails here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');

// file -> what it still does, and who moves it to platform
const KNOWN: Record<string, string> = {
  // empty since `sancho build` makes the video on own code (14 Nov): the Studio picture is a factory tool
  // (packages/pipeline/tools/studio-picture.ts), outside the shipped code
};

const RULES: [string, RegExp][] = [
  ['процессы', /from\s+['"](node:)?child_process['"]|require\(\s*['"](node:)?child_process['"]\s*\)|import\(\s*['"](node:)?child_process['"]\s*\)/],
  ['путь одной машины', /['"`]\/Users\/|['"`][A-Za-z]:\\\\Users\\\\/],
  ['домашняя папка', /process\.env\.(HOME|USERPROFILE)\b|\bhomedir\(\)/],
  // a program named straight in a process call or as the head of a command array (run(['ffmpeg', ...])), not the
  // program names platform's own runProgram('ffmpeg', ...) takes
  ['системная программа по имени', /\b(execFileSync|execFile|spawnSync|spawn|execSync|exec)\(\s*['"](python3?|ffmpeg|ffprobe|whisper-cli|google-chrome|chrome\.exe)['"]|\b\w+\(\s*\[\s*['"](python3?|ffmpeg|ffprobe|whisper-cli)['"]\s*,/],
  // the installed program lives under «Sancho Engine.app» and «Programs\Sancho Engine»: URL.pathname keeps %20 and a
  // leading slash before the drive letter, fileURLToPath does not (DEFECTS E17)
  ['путь из адреса модуля через pathname', /URL\(\s*import\.meta\.url\s*\)\.pathname/],
];

function sources(): string[] {
  const out: string[] = [];
  const walk = (d: string, inSrc: boolean) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (['node_modules', '.cache', 'test', 'tests', 'tools', 'studio'].includes(e.name)) continue;
        walk(p, inSrc || e.name === 'src');
      } else if (inSrc && /\.(ts|mts|mjs|js)$/.test(e.name)) out.push(p);
    }
  };
  walk(path.join(ROOT, 'packages'), false);
  return out.filter((f) => !f.startsWith(path.join(ROOT, 'packages', 'platform') + path.sep));
}

test('shipped code starts programs and finds folders only through @sancho/platform', () => {
  const found: string[] = [];
  const seen = new Set<string>();
  for (const f of sources()) {
    const src = fs.readFileSync(f, 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [what, re] of RULES) {
      if (!re.test(src)) continue;
      const key = `${path.relative(ROOT, f).split(path.sep).join('/')}: ${what}`;
      if (KNOWN[key]) seen.add(key); else found.push(key);
    }
  }
  assert.deepEqual(found, [], 'вызов системной программы или путь машины мимо platform');
  assert.deepEqual(Object.keys(KNOWN).filter((k) => !seen.has(k)), [], 'известное нарушение исправлено: убери его из KNOWN');
});

test('the check itself catches a direct ffmpeg call and a machine path, and lets platform calls through', () => {
  const bad = "import { execFileSync } from 'node:child_process';\nexecFileSync('ffmpeg', ['-i', 'a']);\nconst p = '/Users/lucky/x';\n";
  const hits = RULES.filter(([, re]) => re.test(bad)).map(([w]) => w);
  assert.deepEqual(hits, ['процессы', 'путь одной машины', 'системная программа по имени']);
  assert.ok(RULES[3][1].test("run(['python3', script, 'rec'])"));
  assert.ok(RULES[4][1].test('const HERE = path.dirname(new URL(import.meta.url).pathname);'));
  assert.ok(!RULES[4][1].test('const HERE = path.dirname(fileURLToPath(import.meta.url));'));
  const good = "import { runProgram } from '@sancho/platform';\nrunProgram('ffmpeg', ['-hide_banner', '-version']);\ntryProgram('whisper', ['-m', model]);\nfor (const p of ['ffmpeg', 'ffprobe']) locate(p);\n";
  assert.deepEqual(RULES.filter(([, re]) => re.test(good)).map(([w]) => w), []);
});
