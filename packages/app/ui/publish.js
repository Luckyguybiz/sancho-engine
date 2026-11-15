// «Выкладка»: the findings of the live schedule, the plan of slots for new videos and two weeks of the channel by day
// and slot. The time of a post is the scheduler's (packages/publish); the operator posts on Lucky Team by the plan.
'use strict';

const KIND = { same_time: 'Одно время', gap: 'Мало времени между', per_day: 'Много за сутки', repeat: 'Ролик дважды', duplicate_sha: 'Файл дважды', duplicate_title: 'Название дважды', status: 'Состояние записи', time: 'Время записи' };
const POST_STATUS = { scheduled: 'в расписании', queued: 'в очереди', published: 'вышел', cancelled: 'отменён', failed: 'не вышел' };
const base = (p) => (p ? p.split(/[\\/]/).pop() : '');

function renderPublish(s) {
  const r = s.rules;
  $('pub-sub').textContent = [s.dir || 'папка выкладки не выбрана', r && r.timezone, r && `слоты ${r.slots.join(', ')}`, r && `до ${r.max_per_day} в сутки`, r && `между роликами от ${r.min_gap_minutes} мин`].filter(Boolean).join(' · ');
  const v = $('pub-verdict');
  v.hidden = false;
  const errors = s.findings.filter((f) => f.severity === 'error').length;
  if (s.problem) { v.className = 'verdict bad'; v.textContent = s.problem; }
  else if (errors) { v.className = 'verdict bad'; v.textContent = `В расписании ${base(s.schedule)} ${plural(errors, 'ошибка', 'ошибки', 'ошибок')}: исправь на Lucky Team и выгрузи заново. До этого план не строится.`; }
  else { v.className = 'verdict ok'; v.textContent = `Расписание ${base(s.schedule)} · ${plural(s.posts, 'запись', 'записи', 'записей')} · нарушений нет`; }

  const list = $('pub-findings');
  list.textContent = '';
  for (const f of s.findings) {
    const li = el('li', f.severity === 'error' ? 'bad' : 'soft');
    li.append(el('span', 'dot'));
    const name = el('span', 'name', KIND[f.kind] || f.kind);
    name.append(el('span', 'req', f.severity === 'error' ? 'ошибка' : 'в прошлом, для сведения'));
    li.append(name, el('span', 'detail', f.text), el('span', 'ms', ''));
    list.append(li);
  }

  $('pub-plan').disabled = !!s.problem || errors > 0 || !s.videos;
  $('pub-plan-why').textContent = s.problem || errors ? '' : s.videos ? `новые ролики берутся из ${base(s.videos)}` : 'В папке выкладки нет videos.json: это список новых роликов (id, title, description, release).';

  $('pub-planbox').hidden = !s.plan;
  if (s.plan) {
    const p = s.plan.plan;
    const head = $('pub-plan-head');
    head.textContent = `План ${base(s.plan.file)}${s.planStale ? ' устарел: расписание или правила изменились после него. Построй заново.' : ''}`;
    head.className = s.planStale ? 'state mt14 bad-text' : 'state mt14';
    const items = $('pub-items');
    items.textContent = '';
    for (const i of p.items) { const li = el('li'); li.append(el('span', 'when', i.local), el('span', 'title', i.title), el('span', 'id', i.id)); items.append(li); }
    if (!p.items.length) { const li = el('li'); li.append(el('span', 'when', ''), el('span', 'title', 'В плане ни одного ролика.')); items.append(li); }
    const sk = $('pub-skipped');
    sk.textContent = '';
    for (const x of p.skipped) { const li = el('li'); li.append(el('span', 'when', x.id), el('span', 'title', x.reason)); sk.append(li); }
    $('pub-skipped-head').hidden = !p.skipped.length;
  }

  const days = $('pub-days');
  days.textContent = '';
  for (const d of s.days) {
    const row = el('div', 'day');
    row.append(el('div', 'date', d.label));
    const cells = el('div', 'cells');
    for (const c of d.slots) {
      const cell = el('div', ['slot', c.post ? (c.planned ? 'plan' : 'busy') : 'free', c.past ? 'past' : '', c.bad ? 'bad' : ''].filter(Boolean).join(' '));
      cell.append(el('span', 'time', c.time), el('span', 'id', c.post ? c.post.title || c.post.id : c.past ? 'прошло' : 'свободно'));
      if (c.post) cell.title = `${c.post.title} · ${c.post.id} · ${c.planned ? 'в плане' : POST_STATUS[c.post.status] || c.post.status}`;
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

let planning = false;
$('pub-plan').onclick = async () => {
  if (planning) return;
  planning = true;
  showError('pub-err', null);
  $('pub-plan').disabled = true;
  try {
    const r = await studio('publish/plan', { method: 'POST' });
    if (r.refused) showError('pub-err', new Error(`План не построен: ${r.refused}`));
  } catch (e) { showError('pub-err', e); }
  planning = false;
  await loadPublish();
};
$('pub-folder').onclick = async () => { try { const r = await studio('publish/folder', { method: 'POST' }); if (!r.cancelled) await loadPublish(); } catch (e) { showError('pub-err', e); } };
$('pub-open').onclick = () => studio('open', { method: 'POST', body: { what: 'publishing' } }).catch((e) => showError('pub-err', e));
$('pub-refresh').onclick = loadPublish;
loaders.publish = loadPublish;
