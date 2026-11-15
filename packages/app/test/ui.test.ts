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
  assert.deepEqual(scripts, ['kit.js', 'frame.js', 'app.js', 'studio.js', 'publish.js', 'start.js']);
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

const frame = fs.readFileSync(path.join(UI, 'frame.js'), 'utf8');
const STEPS = [...frame.slice(frame.indexOf('const STEPS'), frame.indexOf('];', frame.indexOf('const STEPS'))).matchAll(/id: '([a-z]+)'/g)].map((m) => m[1]);
const SYSTEM = [...frame.slice(frame.indexOf('const SYSTEM')).split('\n')[0].matchAll(/'([a-z]+)'/g)].map((m) => m[1]);

test('the menu is the ten steps of docs/APP.md in order; every screen the scripts open or load is a step', () => {
  assert.deepEqual(STEPS, ['videos', 'script', 'voice', 'plan', 'build', 'watch', 'publish', 'warehouse', 'samples', 'system']);
  const views = new Set([...html.matchAll(/<section id="([^"]+)" class="view/g)].map((m) => m[1]));
  const known = new Set([...STEPS, ...SYSTEM]);
  for (const v of views) assert.ok(v === 'first' || known.has(v), `экран ${v} не открыть из меню`);
  for (const v of SYSTEM) assert.ok(views.has(v), `в «Системе» есть ${v}, а экрана нет`);
  const own = ['app.js', 'studio.js', 'publish.js'].map((f) => fs.readFileSync(path.join(UI, f), 'utf8')).join('\n');
  for (const m of own.matchAll(/\bgo\('([a-z]+)'/g)) assert.ok(known.has(m[1]), `переход на экран ${m[1]}, которого нет`);
  for (const m of own.matchAll(/loaders\.([a-z]+) =/g)) assert.ok(views.has(m[1]), `загрузчик экрана ${m[1]}, у которого нет разметки`);
});

test('a screen of another owner is a step of the list: ui/screens/<step>.js that joins by Sancho.screen with that id', () => {
  const steps = new Set(['script', 'voice', 'plan', 'warehouse', 'samples']);
  const dir = path.join(UI, 'screens');
  for (const f of fs.readdirSync(dir)) {
    if (f.startsWith('.')) continue;
    const id = f.replace(/\.js$/, '');
    assert.ok(f.endsWith('.js') && steps.has(id), `${f}: экран называется шагом из списка (script, voice, plan, warehouse, samples)`);
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.match(src, new RegExp(`Sancho\\.screen\\(\\{\\s*id: '${id}'`), `${f} подключается как Sancho.screen({ id: '${id}', … })`);
    assert.doesNotMatch(src, /\.innerHTML\b|\.style\.cssText|document\.write/, `${f}: данные только через textContent, стили только из деталей`);
  }
  for (const f of fs.readdirSync(path.join(APP, 'src', 'screens'))) {
    if (f.startsWith('.')) continue;
    assert.ok(steps.has(f.replace(/\.ts$/, '')), `${f}: запросы экрана лежат под именем шага`);
    assert.match(fs.readFileSync(path.join(APP, 'src', 'screens', f), 'utf8'), /export async function handle\(/, `${f} отдаёт handle(req, route, ctx)`);
  }
});

test('the page works under the shell\'s content policy: no inline styles, scripts or handlers, no outside addresses', () => {
  assert.doesNotMatch(html, /\sstyle="/, 'inline style');
  assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)[^>]*>/, 'inline script');
  assert.doesNotMatch(html, /\son[a-z]+="/, 'inline handler');
  for (const f of fs.readdirSync(UI)) {
    if (!/\.(js|css|html)$/.test(f)) continue;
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

test('no path of this machine reaches the screen: the working folder from its root, the home as «~», on both systems', async () => {
  // the kit in a bare context: its helpers are plain functions of the page
  const vm = await import('node:vm');
  const ctx = vm.createContext({ document: {}, localStorage: {}, fetch: () => {} });
  vm.runInContext(`${fs.readFileSync(path.join(UI, 'kit.js'), 'utf8')}\n;globalThis.kit = { tidy, setPlaces, homePath, shortPath };`, ctx);
  const { tidy, setPlaces, homePath } = (ctx as unknown as { kit: { tidy(t: unknown): string; setPlaces(w: string, h: string): void; homePath(p: string): string } }).kit;
  assert.equal(tidy('/Users/nik/Sancho Engine/episodes/a/b.json'), '/Users/nik/Sancho Engine/episodes/a/b.json', 'до статуса оболочки текст не трогается');
  setPlaces('/Users/nik/Sancho Engine', '/Users/nik');
  assert.equal(tidy('нет файла /Users/nik/Sancho Engine/episodes/a/engine/plan.json: ENOENT'), 'нет файла episodes/a/engine/plan.json: ENOENT');
  assert.equal(tidy('папка /Users/nik/Sancho Engine не пуста'), 'папка рабочая папка не пуста');
  assert.equal(tidy('архив /Users/nik/Downloads/sancho-assets.zip'), 'архив ~/Downloads/sancho-assets.zip');
  assert.equal(homePath('/Users/nik/Sancho Engine'), '~/Sancho Engine');
  assert.equal(tidy(null), '');
  assert.equal(tidy(new Error('сбой в /Users/nik/x').message), 'сбой в ~/x');
  setPlaces('C:\\Users\\nik\\Sancho Engine', 'C:\\Users\\nik');
  assert.equal(tidy('нет файла C:\\Users\\nik\\Sancho Engine\\episodes\\a\\plan.json'), 'нет файла episodes\\a\\plan.json');
  assert.equal(tidy('нет файла C:/Users/nik/Sancho Engine/episodes/a/plan.json'), 'нет файла episodes/a/plan.json');
  assert.equal(homePath('C:\\Users\\nik\\Sancho Engine'), '~\\Sancho Engine');
  // every text of an error and of a detail passes through it
  const kit = fs.readFileSync(path.join(UI, 'kit.js'), 'utf8');
  assert.match(kit, /function showError\(id, e\) \{[^}]*tidy\(/);
});
