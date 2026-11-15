// The screens of the shell itself: the first start, the build of a video, and the «Система» step (self-test, machine,
// working folder, keys). The parts are in kit.js, the frame in frame.js, the studio screens in studio.js and
// publish.js. The page talks only to its own program over sancho://app (no port).
'use strict';

// ------------------------------------------------------------------------------------------------------- first start

async function loadStatus() {
  status = await api('status');
  setPlaces(status.workspace && status.workspace.dir, status.home);
  $('suggested').textContent = tidy(status.suggested);
  const first = !status.workspace;
  $('steps').style.visibility = first ? 'hidden' : 'visible';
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
    li.append(name, el('span', 'detail', tidy(c.detail)), el('span', 'ms', c.ms >= 1000 ? `${num(c.ms / 1000)} с` : `${c.ms} мс`));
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
  // where the folder itself is, from the user's home (the one place a location of this machine is the point)
  const where = homePath(w.dir);
  $('ws-path').textContent = `${where} · свободно ${num(w.freeGB)} ГБ${w.problems.length ? ' · ' + tidy(w.problems.join('; ')) : ''}`;
  const l = w.library;
  $('lib-state').textContent = !l.installed ? `Не установлена. Нужен архив sancho-assets-${l.locked}.zip.`
    : `Установлена, хеш ${l.hash}${l.matchesCode ? ', совпадает с версией программы' : `; программа сделана с ${l.locked}, поставь этот архив`}${l.problems.length ? ` · ${plural(l.problems.length, 'файл не сходится', 'файла не сходятся', 'файлов не сходятся')} с манифестом` : ''}.`;
  $('ep-state').textContent = `В рабочей папке эпизодов: ${w.episodes}.${s.production ? ` Источник: ${tidy(s.production)}.` : ''}`;
  // one primary action: the library when it is missing or of another version, else the import while there are no episodes
  const needLibrary = !l.installed || !l.matchesCode || l.problems.length > 0;
  $('lib-install').className = needLibrary ? 'primary' : '';
  $('ep-import').className = !needLibrary && !w.episodes ? 'primary' : '';
}

async function installLibrary() {
  showError('lib-err', null);
  const b = $('lib-install');
  b.disabled = true;
  // unpacking and checking every file by its sha256 takes about twenty seconds: say so while it runs
  const was = $('lib-state').textContent;
  $('lib-state').textContent = 'Ставлю библиотеку из архива и сверяю каждый файл с манифестом: около 20 секунд…';
  try { const r = await api('library', { method: 'POST', body: {} }); if (r.cancelled) $('lib-state').textContent = was; else await loadWorkspace(); }
  catch (e) { $('lib-state').textContent = was; showError('lib-err', e); }
  finally { b.disabled = false; }
}

let importFrom = null;
const mb = (bytes) => (bytes >= 1073741824 ? `${num(bytes / 1073741824)} ГБ` : `${num(bytes / 1048576, 0)} МБ`);

function sumChoices() {
  const picked = [...$('ep-choices').querySelectorAll('input:checked')];
  const bytes = picked.reduce((a, i) => a + Number(i.dataset.bytes), 0);
  $('ep-choose-sum').textContent = picked.length ? `${plural(picked.length, 'эпизод', 'эпизода', 'эпизодов')} · ${mb(bytes)}` : 'ничего не выбрано';
  $('ep-import-go').disabled = !picked.length;
}

/** pick the folder, then show what it holds: the user ticks the episodes to bring (a whole production is gigabytes) */
async function chooseImport() {
  showError('ep-err', null);
  const b = $('ep-import');
  b.disabled = true;
  try {
    const r = await api('import', { method: 'POST', body: { pick: true, list: true, from: status && status.production } });
    if (r.cancelled) return;
    importFrom = r.from;
    const list = $('ep-choices');
    list.textContent = '';
    const few = r.choices.length <= 8;
    for (const c of r.choices) {
      const li = el('li'), label = el('label'), box = el('input');
      box.type = 'checkbox'; box.value = c.episode; box.dataset.bytes = String(c.bytes);
      box.checked = few || c.here;
      box.onchange = sumChoices;
      const name = el('span', 'n', c.episode);
      if (c.here) name.append(el('small', '', 'уже в рабочей папке, обновится'));
      label.append(box, name, el('span', 's', `${plural(c.files, 'файл', 'файла', 'файлов')} · ${mb(c.bytes)}`));
      li.append(label);
      list.append(li);
    }
    $('ep-choose-head').textContent = r.choices.length ? `В папке ${tidy(r.from)} эпизодов: ${r.choices.length}. Отметь, какие перенести.` : `В папке ${tidy(r.from)} эпизодов не нашлось: эпизод это папка со сценарием (script.json) или планами (shots).`;
    $('ep-choose').hidden = false;
    $('ep-result').hidden = true;
    sumChoices();
  } catch (e) { showError('ep-err', e); }
  finally { b.disabled = false; }
}

async function importEpisodes() {
  showError('ep-err', null);
  const only = [...$('ep-choices').querySelectorAll('input:checked')].map((i) => i.value);
  if (!only.length || !importFrom) return;
  const go = $('ep-import-go');
  go.disabled = true;
  const out = $('ep-result');
  try {
    out.hidden = false;
    out.textContent = 'Копирую документы и звук эпизодов…';
    const r = await api('import', { method: 'POST', body: { from: importFrom, only } });
    $('ep-choose').hidden = true;
    out.textContent = `Импортировано эпизодов: ${r.episodes.length} · файлов скопировано ${r.files} (${mb(r.bytes)}), без изменений ${r.unchanged}, пропущено ${r.skipped} (${mb(r.skippedBytes)} рендеров и сборок).`;
    await loadWorkspace();
  } catch (e) { out.hidden = true; showError('ep-err', e); }
  finally { go.disabled = false; }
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
const STAGES = { solve: 'Решение планов', path: 'Путь камеры до рендера', assets: 'Ассеты отрезка', picture: 'Кадры', finish: 'Финиш: голос, музыка, титры', asr: 'Распознавание речи', accept: 'Приёмка против образца', gates: 'Ворота', prune: 'Уборка старых сборок' };
let buildTimer = null;
let buildWanted = null; // the video the address asked for

const clock = (iso) => new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
/** a stretch of time in words: «меньше минуты», «4 мин», «1 ч 12 мин» */
function span(seconds) {
  const m = Math.round(seconds / 60);
  return m < 1 ? 'меньше минуты' : m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч ${m % 60} мин`;
}
const since = (iso) => span(Math.max(0, (Date.now() - Date.parse(iso)) / 1000));

/** what a waiting build waits for, in one line */
function waitLine(w, machine) {
  if (w.kind === 'memory') {
    const free = machine ? machine.availableGB : w.freeGB;
    return w.needGB ? `ждёт память: свободно ${num(free)} ГБ, нужно ${num(w.needGB)} ГБ` : w.text;
  }
  return w.holder ? `ждёт очереди: машину занял «${w.holder.name}» с ${clock(w.holder.since)}, идёт ${since(w.holder.since)}` : w.text;
}

function fact(host, name, value, cls) {
  host.append(el('dt', '', name), el('dd', cls || '', value));
}

/** the summary of a finished build: a draft or a release, why not a release, the gates, what was drawn */
function renderSummary(job) {
  const host = $('build-facts');
  host.textContent = '';
  const r = job.result, g = r.gates;
  const whole = !job.shots;
  fact(host, 'Получилось', r.release ? 'выпуск' : `черновик${whole ? '' : `, планы ${job.shots[0]}-${job.shots[1]}`}`);
  if (!r.release) fact(host, 'Почему не выпуск', tidy(job.why) || (whole ? (g && !g.pass ? 'ворота не пройдены' : 'ворота пройдены: ждёт решения приёмки на «Просмотре»') : 'собрана часть планов, выпуск даёт только целый ролик'));
  if (g) {
    const errors = Object.values(g.counts || {}).reduce((a, x) => a + x, 0);
    fact(host, 'Ворота', g.pass ? 'пройдены' : `не пройдены: ${plural(errors, 'ошибка', 'ошибки', 'ошибок')} (${Object.entries(g.counts).map(([k, n]) => `${k}: ${n}`).join(', ')})`, g.pass ? '' : 'bad-text');
  } else fact(host, 'Ворота', 'не считались');
  if (r.picture) fact(host, 'Кадры', `нарисовано планов: ${r.picture.drawn}, из кэша: ${r.picture.cached}`);
  if (job.finished) fact(host, 'Время', span((Date.parse(job.finished) - Date.parse(job.started)) / 1000));
  const file = r.release || r.draft;
  if (file) fact(host, 'Файл', shortPath(file, status && status.workspace ? status.workspace.dir : ''));
}

function renderJob(job, machine, support) {
  const list = $('build-stages');
  list.textContent = '';
  const v = $('build-verdict');
  const done = !!(job && job.state === 'done' && job.result);
  $('build-summary').hidden = !done;
  $('build-wait').hidden = !(job && job.wait);
  $('build-running').hidden = !(job && job.state === 'running');
  if (!job) { v.hidden = true; return; }
  v.hidden = false;
  const part = job.shots ? `, планы ${job.shots[0]}-${job.shots[1]}` : '';
  if (job.state === 'running') {
    const canStop = !!(support && support.stop);
    $('build-stop').hidden = !canStop;
    $('build-stop').disabled = !!job.stopping;
    // without the stop of a build nothing here pretends to be one
    $('build-stop-hint').textContent = job.stopping ? 'дойдёт до ближайшей точки и остановится; готовое останется в кэше' : canStop ? 'готовые планы останутся в кэше, следующая сборка продолжит с них' : 'Остановить сборку в этой версии можно только выходом из программы: готовые планы останутся в кэше.';
    if (job.stopping) { v.className = 'verdict run'; v.textContent = `Останавливаю сборку ${job.plan}${part}…`; $('build-wait').hidden = true; }
    else if (job.wait) {
      v.className = 'verdict wait';
      v.textContent = `Сборка ${job.plan}${part} ${waitLine(job.wait, machine)}`;
      $('build-wait-hint').textContent = `Это не ошибка: сборка пойдёт дальше сама, как только ${job.wait.kind === 'memory' ? 'памяти станет достаточно (закрой тяжёлые программы, чтобы ускорить)' : 'машина освободится'}. Ждёт с ${clock(job.wait.since)}, ${since(job.wait.since)}.`;
    } else {
      const last = job.events[job.events.length - 1];
      const now = last ? (STAGES[last.stage] || last.stage).toLowerCase() : '';
      const frames = last && last.total ? `: кадр ${last.done} из ${last.total}` : '';
      v.className = 'verdict run';
      v.textContent = `Идёт сборка ${job.plan}${part}${now ? ` · ${now}${frames}` : ''}${job.left !== null && job.left !== undefined ? ` · кадрам осталось около ${span(job.left)}` : ''}`;
    }
  }
  else if (job.state === 'stopped') { v.className = 'verdict'; v.textContent = `Сборка ${job.plan}${part} остановлена. Готовое осталось в кэше: следующая сборка продолжит с него.`; }
  else if (job.state === 'failed') { v.className = 'verdict bad'; v.textContent = tidy(`Сборка ${job.plan} остановилась: ${job.error}`); }
  else {
    const g = job.result && job.result.gates;
    // a draft whose gates found errors is a finished build with work left, not a failed one
    v.className = 'verdict ' + (g && !g.pass ? 'part' : 'ok');
    v.textContent = job.result.release ? `Выпуск готов · ${job.plan}` : `Черновик готов · ${job.plan}${part}${g ? ` · ворота ${g.pass ? 'пройдены' : 'не пройдены'}` : ''}`;
    $('build-watch').onclick = () => go('watch', { id: job.plan });
    Sancho.setVideo(job.plan);
    renderSummary(job);
  }
  // the last event of each stage
  const last = new Map();
  for (const e of job.events) last.set(e.stage, e);
  const tail = job.events[job.events.length - 1];
  for (const e of last.values()) {
    const waits = job.wait && e === tail;
    // a stage cut by «Остановить» is not an error of the build
    const cut = job.state === 'stopped' && (e.status === 'error' || e.status === 'start' || e.status === 'progress');
    const li = el('li', cut ? '' : e.status === 'error' ? 'bad' : e.status === 'start' || e.status === 'progress' ? 'soft' : 'ok');
    li.append(el('span', 'dot'));
    const name = el('span', 'name', STAGES[e.stage] || e.stage);
    name.append(el('span', 'req', cut ? 'остановлена' : waits ? 'ждёт' : STATUS[e.status] || e.status));
    const detail = cut ? '' : waits ? waitLine(job.wait, machine) : tidy(e.error || (e.total ? `кадр ${e.done} из ${e.total}` : '') || [e.out, e.note].filter(Boolean).join(' · '));
    li.append(name, el('span', 'detail', detail), el('span', 'ms', e.seconds ? `${num(e.seconds)} с` : ''));
    list.append(li);
  }
}

/** the last build of the chosen video by its log, shown while no build of it runs in this window */
async function renderLastBuild(job) {
  const id = $('build-plan').value;
  const box = $('build-last');
  if (!id || (job && job.plan === id)) { box.hidden = true; return; }
  const { last } = await studio(`build-log?id=${encodeURIComponent(id)}`);
  box.hidden = !last;
  if (!last) return;
  const part = last.shots ? `планы ${last.shots[0]}-${last.shots[1]}` : 'весь ролик';
  const stopped = last.stages.find((x) => x.state === 'error');
  $('build-last-head').textContent = `Прошлая сборка · ${last.at ? shortDate(last.at) : ''} · ${part} · ${last.result === 'release' ? 'выпуск' : last.result === 'draft' ? 'черновик' : stopped ? `остановилась на шаге «${(STAGES[stopped.stage] || stopped.stage).toLowerCase()}»` : `остановилась: ${last.reason || 'причина не записана'}`}`;
  $('build-last-head').className = last.result === 'stopped' ? 'state bad-text' : 'state';
  const rows = $('build-last-stages');
  rows.textContent = '';
  for (const x of last.stages) {
    const li = el('li', x.state === 'error' ? 'bad' : 'ok');
    li.append(el('span', 'dot'));
    const name = el('span', 'name', STAGES[x.stage] || x.stage);
    name.append(el('span', 'req', x.state === 'error' ? 'ошибка' : x.state === 'cached' ? 'из кэша' : 'готово'));
    li.append(name, el('span', 'detail', tidy(x.detail)), el('span', 'ms', x.seconds ? `${num(x.seconds)} с` : ''));
    rows.append(li);
  }
}

async function loadBuild(arg) {
  if (arg && arg.id) buildWanted = arg.id;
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
  const m = b.machine;
  // the queue of the machine: one heavy job at a time, who holds it and for how long already
  const running = b.job && b.job.state === 'running';
  const holds = m && (m.busy
    ? `Машину занял «${m.busy.name}» с ${clock(m.busy.since)}, идёт ${since(m.busy.since)}: ${running ? 'эта сборка ждёт за ним' : 'новая сборка встанет за ним в очередь'}.`
    : running ? `Машину держит эта сборка, с ${clock(b.job.started)} (${since(b.job.started)}).` : 'Машина свободна.');
  $('build-machine').textContent = m ? `${holds} Память: свободно ${num(m.availableGB)} ГБ, одной странице рендера нужно ${num(m.pageGB)} ГБ.` : '';
  renderJob(b.job, m, b.support);
  renderLastBuild(b.job).catch(() => { $('build-last').hidden = true; });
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

$('build-plan').onchange = () => { Sancho.setVideo($('build-plan').value); loadBuild().catch((e) => showError('build-err', e)); };
$('build-run').onclick = () => runBuild(false);
$('build-draft').onclick = () => runBuild(true);
$('build-stop').onclick = async () => {
  showError('build-err', null);
  $('build-stop').disabled = true;
  try { await api('build/stop', { method: 'POST' }); } catch (e) { showError('build-err', e); }
  await loadBuild().catch((e) => showError('build-err', e));
};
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
$('ep-import').onclick = chooseImport;
$('ep-import-go').onclick = importEpisodes;
$('ep-import-cancel').onclick = () => { $('ep-choose').hidden = true; };
