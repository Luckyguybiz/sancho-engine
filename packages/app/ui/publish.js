// «Выкладка»: the videos that have a release with their titles and descriptions (checked by the channel's rules as they
// are typed), the findings of the live schedule, the plan of free slots for the chosen videos, the mark that the
// operator has posted them, and two weeks of the channel by day and slot. The time of a post is the scheduler's
// (packages/publish); the operator posts on Lucky Team by the plan file this screen writes.
'use strict';

const KIND = { same_time: 'Одно время', gap: 'Мало времени между', per_day: 'Много за сутки', repeat: 'Ролик дважды', duplicate_sha: 'Файл дважды', duplicate_title: 'Название дважды', status: 'Состояние записи', time: 'Время записи' };
const POST_STATUS = { scheduled: 'в расписании', queued: 'в очереди', published: 'вышел', cancelled: 'отменён', failed: 'не вышел', posted: 'поставлен оператором', plan: 'в плане' };
const base = (p) => (p ? p.split(/[\\/]/).pop() : '');
const WHERE = { new: () => 'ещё не в расписании', planned: (w) => `в плане на ${niceLocal(w)}`, posted: (w) => `поставлен оператором на ${niceLocal(w)}`, scheduled: (w) => `в расписании канала на ${niceLocal(w)}`, published: (w) => `вышел ${niceLocal(w)}` };

let P = null;                // the state on screen
const picked = new Set();    // videos ticked for the plan
const saving = new Map();    // video -> timer of its texts being saved

const short = (p) => shortPath(p, status && status.workspace ? status.workspace.dir : '');

function problemList(host, list) {
  host.textContent = '';
  for (const x of list) host.append(el('li', '', x));
  host.hidden = !list.length;
}

function candidateRow(c) {
  const row = el('article', 'pubvideo');
  const blocked = c.ready !== true ? c.ready : c.state !== 'new' && c.state !== 'planned' ? WHERE[c.state](c.when) : '';
  const tick = el('input');
  tick.type = 'checkbox'; tick.setAttribute('aria-label', `В план: ${c.name}`);
  const head = el('label', 'who');
  const name = el('span', 'name', c.name);
  const meta = el('span', 'meta', [c.id, `выпуск ${c.releaseName}`, c.ready === true ? WHERE[c.state](c.when) : `в план не идёт: ${c.ready}`].join(' · '));
  head.append(tick, name, meta);
  const title = el('input', 'text');
  title.type = 'text'; title.value = c.title; title.setAttribute('aria-label', 'Название'); title.placeholder = 'Название ролика на канале';
  const count = el('span', 'count');
  const tp = el('ul', 'problems');
  const desc = el('textarea');
  desc.value = c.description; desc.rows = 3; desc.setAttribute('aria-label', 'Описание'); desc.placeholder = 'Описание: одна строка сюжета и хэштеги';
  const dp = el('ul', 'problems');
  const sync = (problems) => {
    c.problems = problems;
    problemList(tp, problems.title);
    problemList(dp, problems.description);
    const ok = !problems.title.length && !problems.description.length;
    tick.disabled = !!blocked || !ok;
    if (tick.disabled) { tick.checked = false; picked.delete(c.id); } else tick.checked = picked.has(c.id);
    count.textContent = `${[...title.value].length}${P.rules && P.rules.title.max_chars ? ` из ${P.rules.title.max_chars}` : ''}`;
    count.className = problems.title.length ? 'count bad' : 'count';
    paintPlanButton();
  };
  const edited = () => {
    c.title = title.value; c.description = desc.value;
    count.textContent = `${[...title.value].length}${P.rules && P.rules.title.max_chars ? ` из ${P.rules.title.max_chars}` : ''}`;
    clearTimeout(saving.get(c.id));
    // the rules are checked by the program (the same check a plan makes), a moment after the typing stops
    saving.set(c.id, setTimeout(async () => {
      try { sync((await studio('publish/text', { method: 'POST', body: { id: c.id, title: title.value, description: desc.value } })).problems); }
      catch (e) { showError('pub-err', e); }
    }, 250));
  };
  title.oninput = edited; desc.oninput = edited;
  tick.onchange = () => { if (tick.checked) picked.add(c.id); else picked.delete(c.id); paintPlanButton(); };
  const t1 = el('div', 'field'); t1.append(el('span', 'label', 'Название'), title, count, tp);
  const t2 = el('div', 'field'); t2.append(el('span', 'label', 'Описание'), desc, dp);
  row.append(head, t1, t2);
  sync(c.problems);
  return row;
}

function paintPlanButton() {
  if (!P) return;
  const errors = P.findings.filter((f) => f.severity === 'error').length;
  const ready = P.candidates.filter((c) => picked.has(c.id));
  $('pub-plan').disabled = !!P.problem || errors > 0 || !ready.length;
  $('pub-plan-why').textContent = P.problem || errors ? '' : ready.length ? `в план пойдёт: ${plural(ready.length, 'ролик', 'ролика', 'роликов')}` : P.candidates.length ? 'Отметь ролики, которые пора ставить.' : '';
}

function renderPublish(s) {
  P = s;
  const r = s.rules;
  $('pub-sub').textContent = [s.dir ? short(s.dir) : 'папка выкладки не выбрана', r && r.timezone, r && `слоты ${r.slots.join(', ')}`, r && `до ${r.max_per_day} в сутки`, r && `между роликами от ${r.min_gap_minutes} мин`].filter(Boolean).join(' · ');
  const v = $('pub-verdict');
  v.hidden = false;
  const errors = s.findings.filter((f) => f.severity === 'error').length;
  if (s.problem) { v.className = 'verdict bad'; v.textContent = tidy(s.problem); }
  else if (errors) { v.className = 'verdict bad'; v.textContent = `В расписании ${base(s.schedule)} ${plural(errors, 'ошибка', 'ошибки', 'ошибок')}: исправь на Lucky Team и выгрузи заново. До этого план не строится.`; }
  else { v.className = 'verdict ok'; v.textContent = `Расписание ${base(s.schedule)} · ${plural(s.posts, 'запись', 'записи', 'записей')}${s.posted ? ` (из них поставлено по плану и ждёт выгрузки: ${s.posted})` : ''} · нарушений нет`; }

  const list = $('pub-findings');
  list.textContent = '';
  for (const f of s.findings) {
    const li = el('li', f.severity === 'error' ? 'bad' : 'soft');
    li.append(el('span', 'dot'));
    const name = el('span', 'name', KIND[f.kind] || f.kind);
    name.append(el('span', 'req', f.severity === 'error' ? 'ошибка' : 'в прошлом, для сведения'));
    li.append(name, el('span', 'detail', tidy(f.text)), el('span', 'ms', ''));
    list.append(li);
  }

  // the videos that have a release
  const box = $('pub-videos');
  box.textContent = '';
  for (const id of [...picked]) if (!s.candidates.some((c) => c.id === id && c.state === 'new')) picked.delete(id);
  for (const c of s.candidates) box.append(candidateRow(c));
  $('pub-videos-empty').hidden = s.candidates.length > 0 || !!s.problem && !s.rules;
  box.hidden = !s.candidates.length;
  paintPlanButton();

  // the plan
  $('pub-planbox').hidden = !s.plan;
  if (s.plan) {
    const p = s.plan.plan;
    const head = $('pub-plan-head');
    const done = s.planStale && p.items.length > 0 && p.items.every((i) => s.candidates.some((c) => c.id === i.id && c.state !== 'new' && c.state !== 'planned'));
    head.textContent = done ? `План ${base(s.plan.file)} выполнен: его ролики поставлены.` : `План ${base(s.plan.file)}${s.planStale ? ' устарел: расписание или правила изменились после него. Построй заново.' : ' · файл для оператора лежит в папке выкладки'}`;
    head.className = s.planStale && !done ? 'state mt14 bad-text' : 'state mt14';
    const items = $('pub-items');
    items.textContent = '';
    for (const i of p.items) { const li = el('li'); li.append(el('span', 'when', niceLocal(i.local)), el('span', 'title', i.title), el('span', 'id', i.id)); items.append(li); }
    if (!p.items.length) { const li = el('li'); li.append(el('span', 'when', ''), el('span', 'title', 'В плане ни одного ролика.')); items.append(li); }
    const sk = $('pub-skipped');
    sk.textContent = '';
    for (const x of p.skipped) { const li = el('li'); li.append(el('span', 'when', x.id), el('span', 'title', x.reason)); sk.append(li); }
    $('pub-skipped-head').hidden = !p.skipped.length;
    $('pub-posted').hidden = s.planStale || !p.items.length;
    $('pub-plan-hint').hidden = s.planStale;
  }

  const days = $('pub-days');
  days.textContent = '';
  for (const d of s.days) {
    const row = el('div', 'day');
    row.append(el('div', 'date', d.label));
    const cells = el('div', 'cells');
    for (const c of d.slots) {
      const cell = el('div', ['slot', c.post ? (c.planned ? 'plan' : c.post.status === 'posted' ? 'posted' : 'busy') : 'free', c.past ? 'past' : '', c.bad ? 'bad' : ''].filter(Boolean).join(' '));
      cell.append(el('span', 'time', c.time), el('span', 'id', c.post ? c.post.title || c.post.id : c.past ? 'прошло' : 'свободно'));
      if (c.post) cell.title = `${c.post.title} · ${c.post.id} · ${POST_STATUS[c.post.status] || c.post.status}`;
      cells.append(cell);
    }
    for (const o of d.other) {
      const cell = el('div', ['slot', 'busy', 'off', o.bad ? 'bad' : ''].filter(Boolean).join(' '));
      cell.append(el('span', 'time', o.time), el('span', 'id', o.title || o.id));
      cell.title = `${o.title} · ${o.id} · вне слотов правил`;
      cells.append(cell);
    }
    row.append(cells);
    days.append(row);
  }
}

async function loadPublish() {
  showError('pub-err', null);
  try { renderPublish(await studio('publish')); } catch (e) { showError('pub-err', e); }
}

/** a button of the screen: off while its operation runs, the screen read again after it */
function operation(id, run) {
  let running = false;
  $(id).onclick = async () => {
    if (running) return;
    running = true;
    showError('pub-err', null);
    $(id).disabled = true;
    try { await run(); } catch (e) { showError('pub-err', e); }
    running = false;
    $(id).disabled = false;
    await loadPublish();
  };
}

operation('pub-plan', async () => {
  // texts still being saved go first: the plan is made from what is on the screen
  for (const c of P.candidates) if (picked.has(c.id)) { clearTimeout(saving.get(c.id)); await studio('publish/text', { method: 'POST', body: { id: c.id, title: c.title, description: c.description } }); }
  const r = await studio('publish/plan', { method: 'POST', body: { ids: [...picked] } });
  if (r.refused) throw new Error(`План не построен: ${r.refused}`);
  picked.clear();
});
operation('pub-posted', async () => { await studio('publish/posted', { method: 'POST' }); });
$('pub-folder').onclick = async () => { try { const r = await studio('publish/folder', { method: 'POST' }); if (!r.cancelled) await loadPublish(); } catch (e) { showError('pub-err', e); } };
$('pub-open').onclick = () => studio('open', { method: 'POST', body: { what: 'publishing' } }).catch((e) => showError('pub-err', e));
$('pub-refresh').onclick = loadPublish;
loaders.publish = loadPublish;
