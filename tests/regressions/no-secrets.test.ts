// DEFECTS E10 · keys reached a session log. Nothing tracked by Git may carry a secret: Roblox session cookies, API keys
// and tokens of the services the project uses, private keys. The release script refuses secret-looking file names;
// this looks inside the files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');
const PATTERNS: [string, RegExp][] = [
  ['cookie Roblox', /_\|WARNING:-DO-NOT-SHARE-THIS/],
  ['ключ Anthropic', /sk-ant-[A-Za-z0-9_-]{20,}/],
  ['ключ OpenAI', /sk-(proj-)?[A-Za-z0-9]{32,}/],
  ['токен GitHub', /gh[pousr]_[A-Za-z0-9]{36,}/],
  ['ключ AWS', /AKIA[0-9A-Z]{16}/],
  ['ключ Google', /AIza[0-9A-Za-z_-]{35}/],
  ['токен Slack', /xox[abprs]-[A-Za-z0-9-]{10,}/],
  ['закрытый ключ', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
];

test('no tracked file carries a key, token or session cookie', () => {
  let files: string[];
  try { files = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean); }
  catch { return; } // a release archive has no Git; release.mjs checked it when packing
  const found: string[] = [];
  for (const f of files) {
    const p = path.join(ROOT, f);
    if (!fs.existsSync(p) || fs.statSync(p).size > 4_000_000) continue;
    const text = fs.readFileSync(p).toString('latin1');
    for (const [what, re] of PATTERNS) if (re.test(text) && f !== 'tests/regressions/no-secrets.test.ts') found.push(`${f}: ${what}`);
  }
  assert.deepEqual(found, []);
});
