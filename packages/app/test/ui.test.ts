// The window's files against each other and the house rules, without a browser: every element the scripts ask for by
// id is in the page (a mistyped id is a dead button), every section of the menu exists, nothing needs an inline style
// or script (the content policy of the shell forbids both), no long or middle dashes in what people read.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const APP = path.resolve(import.meta.dirname, '..');
const UI = path.join(APP, 'ui');
const html = fs.readFileSync(path.join(UI, 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));

test('every id the scripts use is in the page, each id once, every script of the page exists', () => {
  assert.deepEqual(scripts, ['app.js', 'studio.js', 'publish.js', 'start.js']);
  const all = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(all.filter((x, i) => all.indexOf(x) !== i), [], 'an id twice');
  const missing: string[] = [];
  for (const f of scripts) {
    const src = fs.readFileSync(path.join(UI, f), 'utf8');
    for (const m of src.matchAll(/\$\('([^']+)'\)/g)) if (!ids.has(m[1])) missing.push(`${f}: ${m[1]}`);
    for (const m of src.matchAll(/showError\('([^']+)'/g)) if (!ids.has(m[1])) missing.push(`${f}: ${m[1]}`);
    // ids built from a name: $(`tab-${n}`) over the names listed beside it
    for (const m of src.matchAll(/for \(const n of \[([^\]]+)\]\) \$\(`([a-z-]+)\$\{n\}`\)/g)) for (const n of m[1].split(',').map((x) => x.trim().replace(/'/g, ''))) if (!ids.has(m[2] + n)) missing.push(`${f}: ${m[2]}${n}`);
  }
  assert.deepEqual(missing, []);
});

test('every section of the menu is a view of the page, and every view can be reached', () => {
  const views = new Set([...html.matchAll(/<section id="([^"]+)" class="view/g)].map((m) => m[1]));
  const menu = [...html.matchAll(/<button data-view="([^"]+)"/g)].map((m) => m[1]);
  for (const v of menu) assert.ok(v === 'system' || views.has(v), `в меню есть ${v}, а экрана нет`);
  const app = fs.readFileSync(path.join(UI, 'app.js'), 'utf8') + fs.readFileSync(path.join(UI, 'studio.js'), 'utf8') + fs.readFileSync(path.join(UI, 'publish.js'), 'utf8');
  for (const v of views) assert.ok(v === 'first' || menu.includes(v), `экран ${v} не открыть из меню`);
  for (const m of app.matchAll(/\bgo\('([a-z]+)'/g)) assert.ok(views.has(m[1]) || m[1] === 'system', `переход на экран ${m[1]}, которого нет`);
  for (const m of app.matchAll(/loaders\.([a-z]+) =/g)) assert.ok(views.has(m[1]), `загрузчик экрана ${m[1]}, которого нет`);
});

test('the page works under the shell\'s content policy: no inline styles, scripts or handlers, no outside addresses', () => {
  assert.doesNotMatch(html, /\sstyle="/, 'inline style');
  assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)[^>]*>/, 'inline script');
  assert.doesNotMatch(html, /\son[a-z]+="/, 'inline handler');
  for (const f of fs.readdirSync(UI)) {
    const s = fs.readFileSync(path.join(UI, f), 'utf8');
    assert.doesNotMatch(s, /https?:\/\//, `${f}: an address outside the program`);
    assert.doesNotMatch(s, /\binnerHTML\b(?! *:)(?!.*everything is built)/, `${f}: innerHTML`);
  }
});

test('texts follow the house rules: no long or middle dashes anywhere in the package', () => {
  const dashes = new RegExp('[' + String.fromCharCode(0x2013, 0x2014) + ']');
  const bad: string[] = [];
  for (const f of fs.readdirSync(APP, { recursive: true }) as string[]) {
    if (!/\.(html|css|js|ts|json|md)$/.test(f) || f.includes('node_modules')) continue;
    if (dashes.test(fs.readFileSync(path.join(APP, f), 'utf8'))) bad.push(f);
  }
  assert.deepEqual(bad, []);
});
