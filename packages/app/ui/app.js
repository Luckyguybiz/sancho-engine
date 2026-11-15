// The window of Sancho Engine: the frame (sections, addresses after #), the build screen and the system section
// (self-test, machine, working folder, keys). The studio screens are in studio.js and publish.js. The page talks only
// to its own program over sancho://app (no port): /api/desktop/* is the shell, /api/app/* the studio. No data goes into
// innerHTML: everything is built with textContent.
'use strict';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const num = (x, d = 1) => (x === null || x === undefined ? '?' : Number(x).toFixed(d).replace('.', ','));
const plural = (n, one, few, many) => { const a = Math.abs(n) % 100, b = a % 10; return `${n} ${a > 10 && a < 20 ? many : b === 1 ? one : b >= 2 && b <= 4 ? few : many}`; };
const remember = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { /* no storage: nothing is remembered */ } return null; };

async function request(base, path, opts = {}) {
  const res = await fetch(base + path, { method: opts.method ?? 'GET', headers: opts.body ? { 'content-type': 'application/json' } : undefined, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data && data.error) || `ошибка ${res.status}`);
  return data;
}
/** the shell: self-test, machine, working folder, keys, the build job */
const api = (path, opts) => request('/api/desktop/', path, opts);
/** the studio: videos, the viewer, notes, the publish schedule */
const studio = (path, opts) => request('/api/app/', path, opts);

function showError(id, e) { const p = $(id); p.textContent = e ? String(e.message || e) : ''; p.hidden = !e; }

// ------------------------------------------------------------------------------------------------ sections and addresses

const SYSTEM = ['selftest', 'resources', 'workspace', 'keys'];
const loaders = {}; // section -> what to do when it opens (given the address's parameters)
const leavers = {}; // section -> what to stop when it closes
let current = null;

function go(id, arg) {
  const qs = arg && Object.keys(arg).length ? '?' + new URLSearchParams(arg).toString() : '';
  if (location.hash === `#${id}${qs}`) route(); else location.hash = `#${id}${qs}`;
}

function show(id, arg) {
  if (current && current !== id && leavers[current]) leavers[current]();
  current = id;
  for (const v of document.querySelectorAll('.view')) v.hidden = v.id !== id;
  const sys = SYSTEM.includes(id);
  $('system-tabs').hidden = !sys;
  if (sys) remember('system.tab', id);
  for (const b of document.querySelectorAll('.nav nav button')) b.classList.toggle('on', b.dataset.view === (sys ? 'system' : id));
  for (const b of $('system-tabs').children) b.classList.toggle('on', b.dataset.view === id);
  if (loaders[id]) Promise.resolve(loaders[id](arg || {})).catch((e) => console.error(e));
}

function route() {
  if (!status || !status.workspace) return;
  const [name, qs] = location.hash.slice(1).split('?');
  let id = name === 'system' ? remember('system.tab') || 'selftest' : name;
  if (!id || id === 'first' || !document.getElementById(id) || !document.getElementById(id).classList.contains('view')) id = 'videos';
  show(id, Object.fromEntries(new URLSearchParams(qs || '')));
}

window.addEventListener('hashchange', route);
for (const b of document.querySelectorAll('.nav nav button, #system-tabs button')) b.onclick = () => go(b.dataset.view);

// ------------------------------------------------------------------------------------------------------- first start

let status = null;

async function loadStatus() {
  status = await api('status');
  $('suggested').textContent = status.suggested;
  const first = !status.workspace;
  document.querySelector('.nav nav').style.visibility = first ? 'hidden' : 'visible';
  if (first) { for (const v of document.querySelectorAll('.view')) v.hidden = v.id !== 'first'; $('system-tabs').hidden = true; }
  return status;
}

async function chooseWorkspace(pick) {
  showError('first-err', null);
  try {
    const r = await api('workspace', { method: 'POST', body: pick ? { pick: true, path: status && status.suggested } : { path: status.suggested } });
    if (r.cancelled) return;
    await loadStatus();
    go('selftest');
    runSelftest();
  } catch (e) { showError('first-err', e); }
}

// ----------------------------------------------------------------------------------------------------------- self-test

function renderReport(r, running) {
  const list = $('st-checks');
  list.textContent = '';
  $('st-empty').hidden = !!r || running;
  const v = $('st-verdict');
  if (running) { v.hidden = false; v.className = 'verdict run'; v.textContent = 'Идёт проверка: около 10-30 секунд…'; }
  else if (r) {
    v.hidden = false;
    v.className = 'verdict ' + (r.ok ? 'ok' : 'bad');
    const failed = r.checks.filter((c) => !c.ok && c.required).map((c) => c.name);
    v.textContent = r.ok ? `Самотест пройден · ${num(r.seconds)} с · ${new Date(r.at).toLocaleString('ru-RU')}` : `Самотест не пройден: ${failed.join(', ')}`;
    $('ver').textContent = `${r.build.version} · ${r.build.commit || '?'} · Electron ${r.build.electron}`;
  } else v.hidden = true;
  if (!r) return;
  for (const c of r.checks) {
    const li = el('li', c.ok ? 'ok' : c.required ? 'bad' : 'soft');
    li.append(el('span', 'dot'));
    const name = el('span', 'name', c.name);
    name.append(el('span', 'req', c.required ? 'обязательно' : 'для сведения'));
    li.append(name, el('span', 'detail', c.detail), el('span', 'ms', c.ms >= 1000 ? `${num(c.ms / 1000)} с` : `${c.ms} мс`));
    list.append(li);
  }
}

let selftestRuns = false;
async function runSelftest() {
  if (selftestRuns) return;
  selftestRuns = true;
  const b = $('st-run');
  b.disabled = true;
  renderReport(null, true);
  try { renderReport(await api('selftest', { method: 'POST' }), false); }
  catch (e) { const v = $('st-verdict'); v.className = 'verdict bad'; v.textContent = 'Самотест остановился: ' + e.message; }
  finally { b.disabled = false; selftestRuns = false; }
}

// ------------------------------------------------------------------------------------------------------------- machine

async function loadProfile() {
  const g = $('res-grid');
  g.textContent = '';
  const p = await api('profile');
  const tile = (k, v, s) => { const t = el('div', 'tile'); t.append(el('div', 'k', k), el('div', 'v', v)); if (s) t.append(el('div', 's', s)); g.append(t); };
  const kind = { 'mac-16': 'Mac 16 ГБ: одна тяжёлая задача за раз', 'gpu-workstation': 'станция с видеокартой: много окон рендера и несколько роликов', other: 'обычная машина: число задач по замеру' }[p.kind];
  tile('Класс машины', p.kind, kind);
  tile('Система', `${p.os === 'mac' ? 'macOS' : p.os === 'win' ? 'Windows' : 'Linux'} ${p.arch}`, p.osVersion);
  tile('Процессор', `${p.cores} потоков`, p.cpuModel);
  tile('Память', `${num(p.memGB, 0)} ГБ`, `свободно сейчас ${num(p.availableGB)} ГБ`);
  for (const c of p.gpus) tile('Видеокарта', c.name, c.vramGB ? `${num(c.vramGB)} ГБ ${c.unified ? 'общей памяти' : 'видеопамяти'}${c.driver ? ` · драйвер ${c.driver}` : ''}` : 'объём видеопамяти не определён');
  if (!p.gpus.length) tile('Видеокарта', 'не определена', '');
  if (p.disk) tile('Диск рабочей папки', `${num(p.disk.freeGB, 0)} ГБ свободно`, `из ${num(p.disk.totalGB, 0)} ГБ`);
}

// ------------------------------------------------------------------------------------------------------ working folder

async function loadWorkspace() {
  const s = await loadStatus();
  const w = s.workspace;
  if (!w) return;
  $('ws-path').textContent = `${w.dir} · свободно ${num(w.freeGB)} ГБ${w.problems.length ? ' · ' + w.problems.join('; ') : ''}`;
  const l = w.library;
  $('lib-state').textContent = !l.installed ? `Не установлена. Нужен архив sancho-assets-${l.locked}.zip.`
    : `Установлена, хеш ${l.hash}${l.matchesCode ? ', совпадает с версией программы' : `; программа сделана с ${l.locked}, поставь этот архив`}${l.problems.length ? ` · ${plural(l.problems.length, 'файл не сходится', 'файла не сходятся', 'файлов не сходятся')} с манифестом` : ''}.`;
  $('ep-state').textContent = `В рабочей папке эпизодов: ${w.episodes}.${s.production ? ` Источник: ${s.production}.` : ''}`;
}

async function installLibrary() {
  showError('lib-err', null);
  const b = $('lib-install');
  b.disabled = true;
  try { const r = await api('library', { method: 'POST', body: {} }); if (!r.cancelled) await loadWorkspace(); }
  catch (e) { showError('lib-err', e); }
  finally { b.disabled = false; }
}

async function importEpisodes() {
  showError('ep-err', null);
  const b = $('ep-import');
  b.disabled = true;
  const out = $('ep-result');
  try {
    const r = await api('import', { method: 'POST', body: { pick: true, from: status && status.production } });
    if (r.cancelled) return;
    out.hidden = false;
    out.textContent = `Импортировано эпизодов: ${r.episodes.length} · файлов скопировано ${r.files} (${num(r.bytes / 1048576)} МБ), без изменений ${r.unchanged}, пропущено ${r.skipped} (${num(r.skippedBytes / 1073741824)} ГБ рендеров и сборок).`;
    await loadWorkspace();
  } catch (e) { showError('ep-err', e); }
  finally { b.disabled = false; }
}

// ---------------------------------------------------------------------------------------------------------------- keys

async function loadKeys() {
  const k = await api('secrets');
  $('keys-where').textContent = k.where ? `Хранилище: ${k.where}` : `Хранилище недоступно: ${k.problem}`;
  const list = $('keys-list');
  list.textContent = '';
  for (const key of k.keys) {
    const box = el('div', 'key');
    const left = el('div');
    left.append(el('div', 't', key.title), el('div', 'n', key.name));
    box.append(left, el('div', key.set ? 'set' : 'unset', key.set ? 'задан' : 'не задан'));
    const form = el('form');
    const input = el('input');
    input.type = 'password'; input.autocomplete = 'off'; input.placeholder = key.set ? 'новое значение, чтобы заменить' : 'значение ключа';
    input.setAttribute('aria-label', key.title);
    const save = el('button', 'primary', 'Сохранить');
    form.append(input, save);
    if (key.set) {
      const del = el('button', '', 'Удалить');
      del.type = 'button';
      del.onclick = async () => { if (confirm(`Удалить ${key.title} из хранилища системы?`)) { await api('secrets/' + encodeURIComponent(key.name), { method: 'DELETE' }); loadKeys(); } };
      form.append(del);
    }
    form.onsubmit = async (ev) => {
      ev.preventDefault();
      const value = input.value.trim();
      input.value = '';
      if (!value) return;
      try { await api('secrets', { method: 'POST', body: { name: key.name, value } }); loadKeys(); } catch (e) { alert(e.message); }
    };
    box.append(form);
    list.append(box);
  }
}

// --------------------------------------------------------------------------------------------------------------- build

const STATUS = { start: 'идёт', progress: 'идёт', done: 'готово', cached: 'из кэша', error: 'ошибка' };
// pipeline's stages by their ids; a stage it adds later shows by its id until it gets a name here
const STAGES = { solve: 'Решение планов', path: 'Путь камеры до рендера', picture: 'Кадры', finish: 'Финиш: голос, музыка, титры', asr: 'Распознавание речи', accept: 'Приёмка против образца', gates: 'Ворота', prune: 'Уборка старых сборок' };
let buildTimer = null;
let buildWanted = null; // the video the address asked for

function renderJob(job) {
  const list = $('build-stages');
  list.textContent = '';
  const v = $('build-verdict');
  $('build-open').hidden = !(job && job.result);
  if (!job) { v.hidden = true; return; }
  v.hidden = false;
  const part = job.shots ? `, планы ${job.shots[0]}-${job.shots[1]}` : '';
  if (job.state === 'running') { v.className = 'verdict run'; v.textContent = `Идёт сборка ${job.plan}${part}…`; }
  else if (job.state === 'failed') { v.className = 'verdict bad'; v.textContent = `Сборка ${job.plan} остановилась: ${job.error}`; }
  else {
    const g = job.result && job.result.gates;
    v.className = 'verdict ' + (g && !g.pass ? 'bad' : 'ok');
    v.textContent = `Сборка ${job.plan}${part} готова${g ? ` · ворота ${g.pass ? 'пройдены' : 'не пройдены'}` : ''} · ${job.result.release ? 'выпуск' : 'черновик'}`;
    $('build-watch').onclick = () => go('watch', { id: job.plan });
  }
  // the last event of each stage
  const last = new Map();
  for (const e of job.events) last.set(e.stage, e);
  for (const e of last.values()) {
    const li = el('li', e.status === 'error' ? 'bad' : e.status === 'start' || e.status === 'progress' ? 'soft' : 'ok');
    li.append(el('span', 'dot'));
    const name = el('span', 'name', STAGES[e.stage] || e.stage);
    name.append(el('span', 'req', STATUS[e.status] || e.status));
    const detail = e.error || (e.total ? `кадр ${e.done} из ${e.total}` : '') || [e.out, e.note].filter(Boolean).join(' · ');
    li.append(name, el('span', 'detail', detail), el('span', 'ms', e.seconds ? `${num(e.seconds)} с` : ''));
    list.append(li);
  }
}

async function loadBuild(arg) {
  if (arg && arg.plan) buildWanted = arg.plan;
  const b = await api('build');
  $('build-support').textContent = b.support.ok ? 'Свой рендер в скрытых окнах программы, комплектные ffmpeg и распознавание речи.' : b.support.why.charAt(0).toUpperCase() + b.support.why.slice(1);
  const sel = $('build-plan');
  const keep = buildWanted || sel.value;
  buildWanted = null;
  sel.textContent = '';
  for (const p of b.plans) { const o = el('option', '', p); o.value = p; sel.append(o); }
  if (keep && b.plans.includes(keep)) sel.value = keep;
  const short = !!(b.data && !b.data.ok);
  $('build-data').hidden = !short;
  if (short) $('build-data').textContent = `Сборке не хватает данных: ${b.data.missing.join(', ')}. Нужна библиотека ассетов, в которой они есть (Система, «Рабочая папка»).`;
  const can = b.support.ok && !short && b.plans.length > 0 && !(b.job && b.job.state === 'running');
  $('build-run').disabled = !can; $('build-draft').disabled = !can;
  if (!b.plans.length) $('build-support').textContent += ' В рабочей папке нет роликов: импортируй эпизоды.';
  renderJob(b.job);
  clearTimeout(buildTimer);
  if (b.job && b.job.state === 'running' && current === 'build') buildTimer = setTimeout(() => loadBuild().catch(() => {}), 1000);
}

async function runBuild(draft) {
  showError('build-err', null);
  const from = Number($('build-from').value), to = Number($('build-to').value);
  const shots = $('build-from').value || $('build-to').value ? [from || to, to || from] : undefined;
  $('build-run').disabled = true; $('build-draft').disabled = true;
  try { await api('build', { method: 'POST', body: { plan: $('build-plan').value, draft, shots } }); }
  catch (e) { showError('build-err', e); }
  await loadBuild().catch((e) => showError('build-err', e));
}

loaders.build = loadBuild;
leavers.build = () => clearTimeout(buildTimer);
loaders.selftest = async () => { if (!selftestRuns) renderReport(await api('selftest'), false); };
loaders.resources = loadProfile;
loaders.workspace = loadWorkspace;
loaders.keys = loadKeys;

$('build-run').onclick = () => runBuild(false);
$('build-draft').onclick = () => runBuild(true);
$('build-open-file').onclick = () => api('open', { method: 'POST', body: { what: 'release' } }).catch((e) => showError('build-err', e));
$('build-open-dir').onclick = () => api('open', { method: 'POST', body: { what: 'build-dir' } }).catch((e) => showError('build-err', e));
$('use-suggested').onclick = () => chooseWorkspace(false);
$('pick-folder').onclick = () => chooseWorkspace(true);
$('st-run').onclick = runSelftest;
$('st-open').onclick = () => api('open', { method: 'POST', body: { what: 'report' } }).catch((e) => alert(e.message));
$('res-refresh').onclick = loadProfile;
$('ws-open').onclick = () => api('open', { method: 'POST', body: { what: 'workspace' } }).catch((e) => alert(e.message));
$('ws-change').onclick = async () => { const r = await api('workspace', { method: 'POST', body: { pick: true } }).catch((e) => alert(e.message)); if (r && !r.cancelled) loadWorkspace(); };
$('lib-install').onclick = installLibrary;
$('ep-import').onclick = importEpisodes;
