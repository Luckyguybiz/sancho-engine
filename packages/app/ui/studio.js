// The studio screens. «Ролики»: every episode of the working folder with what it has and the next step. «Просмотр»:
// one video frame by frame with its shots, words, gate findings, review notes and the numbers next to the reference.
// Times on the page are seconds of the video file; the episode's clock is W.offset later (a draft of shots 13-27).
'use strict';

const tc = (t) => { const s = Math.max(0, t); const m = Math.floor(s / 60); return `${m}:${(s - m * 60).toFixed(2).padStart(5, '0').replace('.', ',')}`; };
const shortDate = (iso) => new Date(iso).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// ---------------------------------------------------------------------------------------------------------- Ролики

const chosenVariant = new Map(); // episode -> the plan picked in its row

function videoRow(ep) {
  const row = el('article', 'video');
  const v = ep.variants.find((x) => x.id === chosenVariant.get(ep.episode)) || ep.variants[0];
  const head = el('div');
  head.append(el('div', 'title', ep.title), el('div', 'id', v.id));
  if (ep.variants.length > 1) {
    const box = el('div', 'variant');
    const sel = el('select');
    sel.setAttribute('aria-label', 'План ролика');
    for (const x of ep.variants) { const o = el('option', '', x.label); o.value = x.id; sel.append(o); }
    sel.value = v.id;
    sel.onchange = () => { chosenVariant.set(ep.episode, sel.value); row.replaceWith(videoRow(ep)); };
    box.append(sel);
    head.append(box);
  }
  const steps = el('ol', 'steps');
  for (const s of v.steps) {
    const li = el('li', `step ${s.state}`);
    li.append(el('span', 'dot'), el('span', 'name', s.name), el('span', 'detail', s.detail));
    steps.append(li);
  }
  const actions = el('div', 'actions');
  const add = (text, cls, f) => { const b = el('button', cls, text); b.onclick = f; actions.append(b); };
  const watch = () => go('watch', { id: v.id });
  const build = () => go('build', { plan: v.id });
  if (v.next.action === 'watch') { add(v.next.text, 'primary', watch); add('Собрать ещё', '', build); }
  else if (v.next.action === 'build') { add(v.next.text, 'primary', build); if (v.videos) add('Смотреть', '', watch); }
  else if (v.next.action === 'publish') { add(v.next.text, 'primary', () => go('publish')); add('Смотреть', '', watch); }
  else { actions.append(el('span', 'sub', v.next.text)); if (v.videos) add('Смотреть', '', watch); }
  row.append(head, steps, actions);
  return row;
}

async function loadVideos() {
  showError('videos-err', null);
  try {
    const r = await studio('videos');
    const list = $('videos-list');
    list.textContent = '';
    for (const ep of r.episodes) list.append(videoRow(ep));
    list.hidden = !r.episodes.length;
    $('videos-empty').hidden = r.episodes.length > 0;
    $('videos-import').hidden = !r.episodes.length;
    const seen = r.episodes.filter((e) => e.variants.some((v) => v.videos)).length;
    $('videos-sub').textContent = r.episodes.length ? `${plural(r.episodes.length, 'эпизод', 'эпизода', 'эпизодов')} в рабочей папке · с видео ${seen}` : '';
  } catch (e) { showError('videos-err', e); }
}

loaders.videos = loadVideos;
$('videos-refresh').onclick = loadVideos;
$('videos-import').onclick = () => go('workspace');
$('videos-import-first').onclick = () => go('workspace');

// --------------------------------------------------------------------------------------------------------- Просмотр

let W = null;            // what the viewer shows: one version of one video
let pps = 60;            // pixels a second of the strip
let curShot = -1, curWord = -2, raf = 0;
const ours = $('v-ours'), ref = $('v-ref');

const dur = () => (W && W.duration) || ours.duration || 0;
const frameOf = (t) => Math.min(Math.max(0, (W.frames || Math.round(dur() * W.fps)) - 1), Math.floor(t * W.fps + 1e-4));
const shotAt = (t) => { let k = -1; for (let i = 0; i < W.shots.length; i++) if (t >= W.shots[i].t0 - 1e-4) k = i; return k; };

/** the time of a note in this file (notes keep the episode's clock), or null when it lies outside this file */
function noteTime(n) {
  if (n.t === null || n.t === undefined) return null;
  const t = n.t - W.offset;
  return t >= -1e-3 && t <= dur() + 1e-3 ? Math.max(0, t) : null;
}

function seek(t) {
  if (!W || !W.video) return;
  ours.pause();
  // the middle of the frame: a time on a frame's edge may show the frame before it
  const f = frameOf(Math.min(Math.max(0, t), Math.max(0, dur() - 1e-3)));
  ours.currentTime = (f + 0.5) / W.fps;
  if (!$('ref-box').hidden && ref.readyState) ref.currentTime = Math.min(ours.currentTime, Math.max(0, (ref.duration || 0) - 0.05));
  paint(true);
}

function buildStrip() {
  const strip = $('strip');
  strip.textContent = '';
  const d = dur();
  if (!d) { $('strip-hint').textContent = ''; return; }
  const lens = W.shots.map((s) => s.t1 - s.t0).sort((a, b) => a - b);
  const median = lens.length ? lens[Math.floor(lens.length / 2)] : d;
  const room = strip.parentElement.clientWidth || 600;
  pps = Math.min(Math.max(room / d, 58 / Math.max(median, 0.05)), 24000 / d);
  strip.style.width = `${Math.max(room, Math.round(d * pps))}px`;
  W.shots.forEach((s, i) => {
    const c = el('div', 'cell');
    c.dataset.i = String(i);
    c.style.left = `${s.t0 * pps}px`;
    c.style.width = `${Math.max(2, (s.t1 - s.t0) * pps)}px`;
    c.append(el('div', 'n', s.label + (s.hero ? ` · ${s.hero}` : '')));
    c.append(el('div', 't', s.words.map((k) => W.wordAt.get(k)).filter(Boolean).map((w) => w.word).join(' ') || s.note || ''));
    const marks = el('div', 'marks');
    if (s.errors) { const e = el('span', 'e', `×${s.errors}`); e.title = `ошибок ворот: ${s.errors}`; marks.append(e); }
    if (s.notes) { const m = el('span', 'm', `✎${s.notes}`); m.title = `открытых замечаний: ${s.notes}`; marks.append(m); }
    c.append(marks);
    c.title = [`план ${s.label}`, s.hero, s.note, tc(s.t0)].filter(Boolean).join(' · ');
    strip.append(c);
  });
  const tick = (t, cls) => { if (t === null || t < 0 || t > d) return; const k = el('i', cls); k.style.left = `${t * pps}px`; strip.append(k); };
  for (const f of W.findings) if (f.severity === 'error') tick(f.t, 'tick');
  for (const n of W.notes) if (n.status !== 'closed') tick(noteTime(n), 'tick note');
  strip.append(el('i', 'head-line'));
  $('strip-hint').textContent = !W.shots.length ? 'У этой версии нет ни отчёта ворот, ни плана: ленты планов нет.'
    : `Лента: ${plural(W.shots.length, 'план', 'плана', 'планов')}${W.detailed ? '' : ' (без слов: эпизод не загрузился, показаны начала планов из отчёта ворот)'}. Красная засечка это ошибка ворот, чёрная это замечание. Щелчок переносит к кадру.`;
}

function paintNow(i, t) {
  const s = W.shots[i];
  const line = $('now-line');
  if (i !== curShot) {
    $('now-who').textContent = s ? [`план ${s.label}`, s.hero, s.note].filter(Boolean).join(' · ') : '';
    line.textContent = '';
    if (s) for (const k of s.words) { const w = W.wordAt.get(k); if (!w) continue; const sp = el('span', 'w', w.word); sp.dataset.k = String(k); line.append(sp, ' '); }
    curWord = -2;
  }
  let on = -1;
  if (s) for (const k of s.words) { const w = W.wordAt.get(k); if (w && t >= w.t0 - 1e-3) on = k; }
  if (on !== curWord) {
    for (const sp of line.children) { const k = Number(sp.dataset.k); sp.className = k === on ? 'w on' : k < on ? 'w past' : 'w'; }
    curWord = on;
  }
}

function paint(force) {
  if (!W || !W.video) return;
  const t = ours.currentTime || 0;
  const f = frameOf(t);
  const i = shotAt(t);
  const time = $('t-time');
  time.textContent = '';
  time.append(el('b', '', tc(t)), ` из ${tc(dur())} · кадр ${f + 1} из ${W.frames || Math.round(dur() * W.fps)}${W.offset > 0.001 ? ` · в ролике ${tc(t + W.offset)}` : ''}`);
  const strip = $('strip');
  const head = strip.querySelector('.head-line');
  if (head) {
    const x = t * pps;
    head.style.left = `${x}px`;
    const wrap = strip.parentElement;
    if ((!ours.paused || force) && (x < wrap.scrollLeft + 40 || x > wrap.scrollLeft + wrap.clientWidth - 60)) wrap.scrollLeft = Math.max(0, x - wrap.clientWidth / 3);
  }
  paintNow(i, t);
  $('note-where').textContent = `кадр ${f + 1}${W.shots[i] ? `, план ${W.shots[i].label}` : ''}`;
  if (i !== curShot || force) {
    for (const c of strip.querySelectorAll('.cell')) c.classList.toggle('on', Number(c.dataset.i) === i);
    curShot = i;
    if ($('f-shot').checked) renderFindings(); else markHere();
  }
  $('t-play').textContent = ours.paused ? 'Пуск' : 'Пауза';
}

function loop() { paint(false); raf = ours.paused ? 0 : requestAnimationFrame(loop); }

/** findings that say the same about one shot (the report probes every 1/30 s) fold into one row with the count */
function foldFindings(list) {
  const out = [];
  const seen = new Map();
  for (const f of list) {
    const k = `${f.plan}|${f.requirement}|${f.text.replace(/[0-9]+([.,][0-9]+)?/g, '#')}`;
    const g = seen.get(k);
    if (g) { g.n++; g.last = f.t; continue; }
    const row = { ...f, n: 1, last: f.t };
    seen.set(k, row);
    out.push(row);
  }
  return out;
}

function markHere() {
  const s = W.shots[curShot];
  for (const li of $('findings').children) li.classList.toggle('here', !!s && li.dataset.plan === s.label);
}

function renderFindings() {
  const list = $('findings');
  list.textContent = '';
  const s = W.shots[curShot];
  let rows = W.findings;
  if ($('f-errors').checked) rows = rows.filter((f) => f.severity === 'error');
  if ($('f-shot').checked && s) rows = rows.filter((f) => f.plan === s.label || (f.plan === null && f.t !== null && f.t >= s.t0 && f.t < s.t1));
  rows = foldFindings(rows);
  for (const f of rows.slice(0, 400)) {
    const li = el('li', f.t !== null ? 'go' : '');
    li.dataset.plan = f.plan ?? '';
    const tx = el('span', 'tx', f.text);
    tx.append(el('small', '', [f.plan ? `план ${f.plan}` : 'весь ролик', f.n > 1 ? `${plural(f.n, 'проба', 'пробы', 'проб')} до ${tc(f.last ?? 0)}` : '', f.severity === 'error' ? '' : 'для сведения'].filter(Boolean).join(' · ')));
    li.append(el('span', 'tc', f.t !== null ? tc(f.t) : ''), el('span', `rq ${f.severity}`, f.requirement), tx);
    if (f.t !== null) li.onclick = () => seek(f.t);
    list.append(li);
  }
  const none = $('findings-empty');
  none.hidden = rows.length > 0;
  if (!rows.length) none.textContent = !W.report ? `Находок нет: ${W.reportMissing}.` : $('f-shot').checked && s ? `В плане ${s.label} находок нет.` : W.findings.length ? 'Ошибок нет, остались только заметки: сними галочку «только ошибки».' : 'Ворота ничего не нашли.';
  markHere();
}

const NOTE_STATUS = { open: 'открыто', in_progress: 'в работе', closed: 'закрыто' };
const versionName = (key) => String(key).split('/').pop().replace(/\.mp4$/, '');

function renderNotes() {
  const list = $('notes');
  list.textContent = '';
  const open = W.notes.filter((n) => n.status !== 'closed').length;
  $('c-notes').textContent = open ? String(open) : '';
  for (const n of [...W.notes].sort((a, b) => (a.status === 'closed') - (b.status === 'closed') || (a.t ?? 0) - (b.t ?? 0))) {
    const t = noteTime(n);
    const li = el('li', t !== null ? 'go' : '');
    const tx = el('span', 'tx', n.text);
    const where = [n.shot ? `план ${n.shot}` : '', n.version && n.version !== W.current ? `записано на ${versionName(n.version)}` : '', t === null && n.t !== null ? 'вне этого отрезка' : '',
      n.status === 'closed' && n.closed_version ? `закрыто в ${versionName(n.closed_version)}` : ''].filter(Boolean).join(' · ');
    if (where) tx.append(el('small', '', where));
    li.append(el('span', 'tc', t !== null ? tc(t) : ''), el('span', 'rq', n.id), tx);
    const ctl = el('span', 'ctl');
    const sel = el('select');
    sel.setAttribute('aria-label', 'Состояние замечания');
    for (const [k, v] of Object.entries(NOTE_STATUS)) { const o = el('option', '', v); o.value = k; sel.append(o); }
    sel.value = n.status;
    sel.onclick = (ev) => ev.stopPropagation();
    sel.onchange = async () => {
      sel.disabled = true;
      try { W.notes = (await studio('notes/status', { method: 'POST', body: { id: W.id, note: n.id, status: sel.value, version: W.current } })).notes; afterNotes(); }
      catch (e) { showError('note-err', e); sel.disabled = false; }
    };
    ctl.append(sel);
    li.append(ctl);
    if (t !== null) li.onclick = () => seek(t);
    list.append(li);
  }
  $('notes-empty').hidden = W.notes.length > 0;
}

function afterNotes() {
  for (const s of W.shots) s.notes = W.notes.filter((n) => { const t = noteTime(n); return n.status !== 'closed' && t !== null && t >= s.t0 - 1e-6 && t < s.t1 - 1e-6; }).length;
  renderNotes();
  buildStrip();
  paint(true);
}

function renderAccept() {
  const body = $('accept').querySelector('tbody');
  body.textContent = '';
  const val = (x) => (x === null || x === undefined ? '' : typeof x === 'number' ? String(Math.round(x * 100) / 100).replace('.', ',') : String(x));
  for (const c of W.accept) {
    const tr = el('tr');
    tr.append(el('td', '', c.name), el('td', c.pass ? 'yes' : 'no', val(c.ours)), el('td', '', val(c.ref)), el('td', '', c.rule));
    body.append(tr);
  }
  const off = W.accept.filter((c) => !c.pass).length;
  $('c-accept').textContent = off ? String(off) : '';
  $('c-accept').className = off ? 'count bad' : 'count';
  $('accept').hidden = !W.accept.length;
  $('accept-empty').hidden = W.accept.length > 0;
  $('accept-empty').textContent = W.report ? 'У этой версии числа против образца не считались: при сборке не было образца.' : 'Отчёта ворот нет, чисел против образца тоже.';
  const r = W.report;
  const pct = (x) => String(Math.round(x * 1000) / 10).replace('.', ',');
  $('accept-sound').textContent = r ? [r.wer !== null ? `Речь: распознано с ошибкой ${pct(r.wer)}%` : '', r.loudness ? `громкость ${String(r.loudness.lufs).replace('.', ',')} LUFS, пик ${String(r.loudness.tp).replace('.', ',')} дБ` : ''].filter(Boolean).join(' · ') : '';
}

function showTab(name) {
  for (const b of document.querySelectorAll('#watch .side .tabs button')) b.classList.toggle('on', b.dataset.tab === name);
  for (const n of ['findings', 'notes', 'accept']) $(`tab-${n}`).hidden = n !== name;
}

function renderWatch() {
  const has = !!(W && W.video);
  $('watch-body').hidden = !has;
  $('watch-empty').hidden = has;
  $('watch-version').hidden = !W || W.versions.length === 0;
  $('watch-id').textContent = W ? W.id : '';
  $('watch-to-build').hidden = true;
  if (!W) {
    $('watch-title').textContent = 'Просмотр';
    $('watch-empty-text').textContent = 'Выбери ролик на экране «Ролики»: здесь он смотрится по кадрам, с планами, находками ворот и замечаниями.';
    return;
  }
  $('watch-title').textContent = W.title;
  const sel = $('watch-version');
  sel.textContent = '';
  for (const v of W.versions) { const o = el('option', '', `${v.kind === 'release' ? 'выпуск' : 'черновик'} · ${v.name} · ${shortDate(v.at)}`); o.value = v.key; sel.append(o); }
  if (!has) {
    $('watch-empty-text').textContent = 'У этого ролика ещё нет ни черновика, ни выпуска. Собери черновик, и он откроется здесь.';
    $('watch-to-build').hidden = false;
    return;
  }
  sel.value = W.current;
  W.wordAt = new Map(W.words.map((w) => [w.i, w]));
  const v = $('watch-verdict');
  const facts = `${W.range && W.range.shots ? `планы ${W.range.shots[0]}-${W.range.shots[1]}` : 'весь ролик'} · ${tc(W.duration)} · ${W.fps} к/с`;
  const errors = W.findings.filter((f) => f.severity === 'error').length;
  if (!W.report) { v.className = 'verdict'; v.textContent = `${facts} · ${W.reportMissing}`; }
  else if (W.report.pass) { v.className = 'verdict ok'; v.textContent = `Ворота пройдены · ${facts}`; }
  else { v.className = 'verdict bad'; v.textContent = `Ворота не пройдены: ${Object.entries(W.report.counts).sort((a, b) => a[0].localeCompare(b[0], 'ru', { numeric: true })).map(([k, n]) => `${k} (${n})`).join(', ')} · ${facts}`; }
  $('c-findings').textContent = errors ? String(errors) : '';
  $('c-findings').className = errors ? 'count bad' : 'count';
  $('v-ours-tag').textContent = `${W.current.startsWith('release') ? 'выпуск' : 'черновик'} · ${versionName(W.current)}`;
  $('t-ref').hidden = !W.reference;
  if (!W.reference) $('ref-box').hidden = true;
  curShot = -1; curWord = -2;
  ours.src = `/api/app/media?f=${encodeURIComponent(W.video)}`;
  ours.playbackRate = Number($('t-speed').value);
  renderFindings();
  renderNotes();
  renderAccept();
  buildStrip();
  paint(true);
}

async function loadWatch(arg) {
  showError('watch-err', null);
  const id = (arg && arg.id) || remember('watch.id');
  ours.pause();
  if (!id) { W = null; renderWatch(); return; }
  try {
    W = await studio(`watch?id=${encodeURIComponent(id)}${arg && arg.v ? `&v=${encodeURIComponent(arg.v)}` : ''}`);
    remember('watch.id', id);
    renderWatch();
    if (arg && arg.t) ours.addEventListener('loadedmetadata', () => seek(Number(arg.t)), { once: true });
  } catch (e) { W = null; renderWatch(); showError('watch-err', e); }
}

loaders.watch = loadWatch;
leavers.watch = () => { ours.pause(); ref.pause(); };

ours.addEventListener('loadedmetadata', () => { buildStrip(); paint(true); });
ours.addEventListener('play', () => { if (!$('ref-box').hidden) ref.play().catch(() => {}); if (!raf) raf = requestAnimationFrame(loop); });
ours.addEventListener('pause', () => { ref.pause(); paint(false); });
ours.addEventListener('seeked', () => paint(false));
ours.addEventListener('ended', () => paint(false));
ours.addEventListener('error', () => { if (W && W.video && ours.getAttribute('src')) showError('watch-err', new Error('Файл версии не открывается: он повреждён или убран из папки сборки. Собери версию заново.')); });

$('t-play').onclick = () => { if (ours.paused) ours.play().catch((e) => showError('watch-err', e)); else ours.pause(); };
$('t-prev').onclick = () => seek((frameOf(ours.currentTime) - 1 + 0.5) / W.fps);
$('t-next').onclick = () => seek((frameOf(ours.currentTime) + 1 + 0.5) / W.fps);
$('t-prev-shot').onclick = () => { const i = shotAt(ours.currentTime); if (i < 0) return seek(0); seek(ours.currentTime - W.shots[i].t0 > 0.3 || i === 0 ? W.shots[i].t0 : W.shots[i - 1].t0); };
$('t-next-shot').onclick = () => { const i = shotAt(ours.currentTime); if (i + 1 < W.shots.length) seek(W.shots[i + 1].t0); };
$('t-speed').onchange = () => { ours.playbackRate = Number($('t-speed').value); ref.playbackRate = ours.playbackRate; };
$('t-ref').onclick = () => {
  const box = $('ref-box');
  box.hidden = !box.hidden;
  $('t-ref').textContent = box.hidden ? 'Образец рядом' : 'Убрать образец';
  if (box.hidden) { ref.pause(); return; }
  if (!ref.getAttribute('src')) ref.src = '/api/app/media?ref=1';
  ref.playbackRate = ours.playbackRate;
  const sync = () => { ref.currentTime = Math.min(ours.currentTime, Math.max(0, (ref.duration || 0) - 0.05)); if (!ours.paused) ref.play().catch(() => {}); };
  if (ref.readyState) sync(); else ref.addEventListener('loadedmetadata', sync, { once: true });
};
$('strip').onclick = (ev) => { const r = $('strip').getBoundingClientRect(); seek((ev.clientX - r.left) / pps); };
$('watch-version').onchange = () => go('watch', { id: W.id, v: $('watch-version').value });
$('watch-back').onclick = () => go('videos');
$('watch-to-videos').onclick = () => go('videos');
$('watch-to-build').onclick = () => go('build', W ? { plan: W.id } : {});
$('f-shot').onchange = renderFindings;
$('f-errors').onchange = renderFindings;
for (const b of document.querySelectorAll('#watch .side .tabs button')) b.onclick = () => showTab(b.dataset.tab);

let noteSaving = false;
$('note-form').onsubmit = async (ev) => {
  ev.preventDefault();
  if (noteSaving) return;
  showError('note-err', null);
  const text = $('note-text').value.trim();
  if (!text) { showError('note-err', new Error('Напиши, что не так в этом кадре.')); return; }
  noteSaving = true;
  $('note-add').disabled = true;
  try {
    const t = ours.currentTime || 0;
    const s = W.shots[shotAt(t)];
    W.notes = (await studio('notes', { method: 'POST', body: { id: W.id, text, version: W.current, t: Math.round((t + W.offset) * 1000) / 1000, frame: frameOf(t) + (W.range ? W.range.from : 0), shot: s ? s.n : null } })).notes;
    $('note-text').value = '';
    afterNotes();
  } catch (e) { showError('note-err', e); }
  finally { noteSaving = false; $('note-add').disabled = false; }
};

document.addEventListener('keydown', (ev) => {
  if ($('watch').hidden || !W || !W.video || ev.metaKey || ev.ctrlKey || ev.altKey) return;
  const tag = ev.target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (ev.key === ' ' && tag !== 'BUTTON') { ev.preventDefault(); $('t-play').click(); }
  else if (ev.key === 'ArrowLeft') { ev.preventDefault(); (ev.shiftKey ? $('t-prev-shot') : $('t-prev')).click(); }
  else if (ev.key === 'ArrowRight') { ev.preventDefault(); (ev.shiftKey ? $('t-next-shot') : $('t-next')).click(); }
});
window.addEventListener('resize', () => { if (W && W.video && !$('watch').hidden) { buildStrip(); paint(true); } });
