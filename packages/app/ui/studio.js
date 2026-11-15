// The studio screens of this package. «Ролики»: every episode of the working folder with what it has and the next
// step. «Просмотр и приёмка»: one video frame by frame with its shots, words, gate findings, review notes and the
// numbers next to the reference. Times on the page are seconds of the video file; the episode's clock is W.offset
// later (a draft of shots 13-27 starts at 18.8 s of the episode).
'use strict';

// ---------------------------------------------------------------------------------------------------------- Ролики

const chosenVariant = new Map(); // episode -> the plan picked in its row

const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
// the step a row sends to, as the screen is called in «экран … ещё не собран»
const SCREEN_OF = { script: 'сценария', voice: 'голоса', plan: 'плана', build: 'сборки', watch: 'просмотра', publish: 'выкладки' };

/** the hook frame of an episode (the middle of its first shot), or a plain tile while no video has that shot */
function hookTile(ep) {
  const box = el('div', 'hook');
  if (!ep.hook) { box.append(el('span', '', 'кадра ещё нет')); return box; }
  const img = document.createElement('img');
  img.alt = `Кадр хука: ${ep.title}`; img.loading = 'lazy'; img.decoding = 'async';
  img.src = `/api/app/thumb?id=${encodeURIComponent(ep.hook.id)}&k=${ep.hook.key}`;
  img.onerror = () => { box.textContent = ''; box.append(el('span', '', 'кадр не открылся')); };
  box.append(img);
  return box;
}

function videoRow(ep) {
  const row = el('article', 'video');
  const v = ep.variants.find((x) => x.id === chosenVariant.get(ep.episode)) || ep.variants[0];
  const head = el('div');
  head.append(el('div', 'title', ep.title), el('div', 'id', v.id));
  const meta = [ep.seconds ? `${mmss(ep.seconds)} по голосу` : '', ep.last ? `${ep.last.what} ${shortDate(ep.last.at)}` : ''].filter(Boolean).join(' · ');
  if (meta) head.append(el('div', 'meta', meta));
  if (ep.variants.length > 1) {
    const box = el('div', 'variant');
    const sel = Kit.select(ep.variants.map((x) => ({ value: x.id, text: x.label })), { label: 'План ролика', onChange: (id) => { chosenVariant.set(ep.episode, id); row.replaceWith(videoRow(ep)); } });
    sel.value = v.id;
    box.append(sel);
    head.append(box);
  }
  const actions = el('div', 'actions');
  const watch = () => go('watch', { id: v.id });
  const build = () => go('build', { id: v.id });
  if (v.next.action === 'watch') actions.append(Kit.button(v.next.text, { kind: 'primary', onClick: watch }), Kit.button('Собрать ещё', { onClick: build }));
  else if (v.next.action === 'build') { actions.append(Kit.button(v.next.text, { kind: 'primary', onClick: build })); if (v.videos) actions.append(Kit.button('Смотреть', { onClick: watch })); }
  else if (v.next.action === 'publish') actions.append(Kit.button(v.next.text, { kind: 'primary', onClick: () => go('publish') }), Kit.button('Смотреть', { onClick: watch }));
  else if (loaders[v.next.action]) { actions.append(Kit.button(v.next.text, { kind: 'primary', onClick: () => go(v.next.action, { id: v.id }) })); if (v.videos) actions.append(Kit.button('Смотреть', { onClick: watch })); }
  else {
    // the next step has no screen yet: the button says so instead of leading to an empty page
    const off = Kit.button(`Экран ${SCREEN_OF[v.next.action] || v.next.action} ещё не собран`, {});
    off.disabled = true;
    off.title = `Следующий шаг: ${v.next.text.toLowerCase()}. Пока он делается вне программы.`;
    actions.append(el('span', 'nextstep', `Дальше: ${v.next.text.toLowerCase()}`), off);
    if (v.videos) actions.append(Kit.button('Смотреть', { onClick: watch }));
  }
  row.append(hookTile(ep), head, Kit.steps(v.steps), actions);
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

// ----------------------------------------------------------------------------------------------- Просмотр и приёмка

let W = null;            // what the viewer shows: one version of one video
let curShot = -1, curWord = -2;

const refBox = el('div', 'player');
const ref = document.createElement('video');
ref.muted = true; ref.playsInline = true; ref.preload = 'metadata';
refBox.append(ref, el('span', 'tag', 'образец · без звука'));
refBox.hidden = true;
const syncRef = (t) => { if (!refBox.hidden && ref.readyState) ref.currentTime = Math.min(t, Math.max(0, (ref.duration || 0) - 0.05)); };

const player = Kit.player({
  kind: 'video', stretch: 'план',
  timeNote: (t) => (W && W.offset > 0.001 ? ` · в ролике ${tc(t + W.offset)}` : ''),
  onTime: (t, force) => paint(t, force),
  onReady: () => buildStrip(),
  onPlay: () => { if (!refBox.hidden) ref.play().catch(() => {}); },
  onPause: () => ref.pause(),
  onSeek: syncRef,
  onRate: (r) => { ref.playbackRate = r; },
  onError: () => showError('watch-err', new Error('Файл версии не открывается: он повреждён или убран из папки сборки. Собери версию заново.')),
});
const strip = Kit.strip({ onSeek: (t) => player.seek(t) });
const refButton = Kit.button('Образец рядом', { onClick: () => {
  refBox.hidden = !refBox.hidden;
  refButton.textContent = refBox.hidden ? 'Образец рядом' : 'Убрать образец';
  if (refBox.hidden) { ref.pause(); return; }
  if (!ref.getAttribute('src')) ref.src = '/api/app/media?ref=1';
  ref.playbackRate = player.rate();
  const sync = () => { syncRef(player.time()); if (!player.media.paused) ref.play().catch(() => {}); };
  if (ref.readyState) sync(); else ref.addEventListener('loadedmetadata', sync, { once: true });
} });
player.stage.append(refBox);
player.extra.append(refButton);
// the picture on the left as tall as the window lets it, its buttons with the lists on the right, the strip below both
$('watch-stage').append(player.stage);
$('watch-transport').append(player.transport);
$('watch-strip').append(strip);
const sideTabs = Kit.tabs([{ id: 'findings', title: 'Находки' }, { id: 'notes', title: 'Замечания' }, { id: 'accept', title: 'Против образца' }], (id) => { for (const n of ['findings', 'notes', 'accept']) $(`tab-${n}`).hidden = n !== id; });
$('watch-tabs').append(sideTabs);
sideTabs.pick('findings');

/** the time of a note in this file (notes keep the episode's clock), or null when it lies outside this file */
function noteTime(n) {
  if (n.t === null || n.t === undefined) return null;
  const t = n.t - W.offset;
  return t >= -1e-3 && t <= player.duration() + 1e-3 ? Math.max(0, t) : null;
}

function buildStrip() {
  const d = player.duration();
  strip.build({
    duration: d,
    cells: W.shots.map((s) => ({
      t0: s.t0, t1: s.t1, title: s.label + (s.hero ? ` · ${s.hero}` : ''),
      text: s.words.map((k) => W.wordAt.get(k)).filter(Boolean).map((w) => w.word).join(' ') || s.note || '',
      tip: [`план ${s.label}`, s.hero, s.note, tc(s.t0)].filter(Boolean).join(' · '),
      marks: [...(s.errors ? [{ text: `×${s.errors}`, kind: 'e', tip: `ошибок ворот: ${s.errors}` }] : []), ...(s.notes ? [{ text: `✎${s.notes}`, kind: 'm', tip: `открытых замечаний: ${s.notes}` }] : [])],
    })),
    ticks: [...W.findings.filter((f) => f.severity === 'error').map((f) => ({ t: f.t, kind: '' })), ...W.notes.filter((n) => n.status !== 'closed').map((n) => ({ t: noteTime(n), kind: 'note' }))],
  });
  $('strip-hint').textContent = !d ? '' : !W.shots.length ? 'У этой версии нет ни отчёта ворот, ни плана: ленты планов нет.'
    : `Лента: ${plural(W.shots.length, 'план', 'плана', 'планов')}${W.detailed ? '' : ' (без слов: эпизод не загрузился, показаны начала планов из отчёта ворот)'}. Красная засечка это ошибка ворот, синяя это замечание. Щелчок переносит к кадру.`;
  curShot = -1;
  paint(player.time(), true);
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

function paint(t, force) {
  if (!W || !W.video) return;
  const i = strip.setTime(t, !player.media.paused || force);
  paintNow(i, t);
  $('note-where').textContent = `кадр ${player.frame() + 1}${W.shots[i] ? `, план ${W.shots[i].label}` : ''}`;
  if (i !== curShot || force) {
    curShot = i;
    if ($('f-shot').checked) renderFindings(); else markHere();
  }
}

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

let pickedFinding = 0; // the latest click on a finding: a slower answer of an earlier click draws nothing

/**
 * A finding is clicked: the picture goes to its frame and shows what it is about. The actors it names get a frame (the
 * head for the gates of the head's place and size, the body otherwise; the camera's hero when it names nobody), a
 * finding about the zone or the captions gets the zone or the band. The places are the gates' own measure of that frame.
 */
async function showFinding(f, li) {
  const mine = ++pickedFinding;
  for (const x of $('findings').children) x.classList.toggle('picked', x === li);
  player.seek(f.t);
  try {
    const p = await studio(`watch/frame?id=${encodeURIComponent(W.id)}&t=${player.time() + W.offset}`);
    if (mine !== pickedFinding) return;
    const head = /^5\./.test(f.requirement) || /голов|лиц/i.test(f.text);
    const named = (head ? p.heads : p.bodies).filter((b) => f.text.includes(b.who));
    const boxes = named.length ? named : (head ? p.heads : p.bodies).filter((b) => b.who === p.hero);
    const marks = boxes.map((b) => ({ ...b, label: b.who }));
    if (p.safe && /вне зоны|зон/i.test(f.text)) marks.push({ x0: p.safe.left, y0: p.safe.top, x1: 1 - p.safe.right, y1: 1 - p.safe.bottom, kind: 'zone' });
    if (p.band && /титр/i.test(f.text)) marks.push({ x0: 0, y0: p.band[0], x1: 1, y1: p.band[1], kind: 'band' });
    player.mark(marks);
  } catch { player.mark(); /* the episode cannot be measured here: the frame alone */ }
}

function renderFindings() {
  const list = $('findings');
  list.textContent = '';
  const s = W.shots[curShot];
  let rows = W.findings;
  if ($('f-errors').checked) rows = rows.filter((f) => f.severity === 'error');
  if ($('f-req').value) rows = rows.filter((f) => f.requirement === $('f-req').value);
  if ($('f-shot').checked && s) rows = rows.filter((f) => f.plan === s.label || (f.plan === null && f.t !== null && f.t >= s.t0 && f.t < s.t1));
  rows = foldFindings(rows);
  // by shot in the order of the video, then what concerns the whole clip; inside a shot by requirement
  const groups = new Map();
  for (const f of rows) { const k = f.plan ?? ''; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(f); }
  const order = [...groups.keys()].sort((a, b) => { const i = W.shots.findIndex((x) => x.label === a), j = W.shots.findIndex((x) => x.label === b); return (i < 0 ? 1e9 : i) - (j < 0 ? 1e9 : j); });
  let shown = 0;
  for (const k of order) {
    const g = groups.get(k).sort((x, y) => x.requirement.localeCompare(y.requirement, 'ru', { numeric: true }) || (x.t ?? 0) - (y.t ?? 0));
    const shot = W.shots.find((x) => x.label === k);
    const head = el('li', 'group');
    head.dataset.plan = k;
    const errors = g.filter((f) => f.severity === 'error').length;
    head.append(el('span', '', k ? `План ${k}${shot && shot.hero ? ` · ${shot.hero}` : ''}` : 'Весь ролик'), el('span', errors ? 'n' : 'n calm', errors ? plural(errors, 'ошибка', 'ошибки', 'ошибок') : plural(g.length, 'заметка', 'заметки', 'заметок')));
    if (shot) head.onclick = () => { player.mark(); player.seek(shot.t0); };
    list.append(head);
    for (const f of g) {
      if (++shown > 400) break;
      const li = el('li', f.t !== null ? 'go' : '');
      li.dataset.plan = k;
      const tx = el('span', 'tx', f.text);
      const more = [f.n > 1 ? `${plural(f.n, 'проба', 'пробы', 'проб')} до ${tc(f.last ?? 0)}` : '', f.severity === 'error' ? '' : 'для сведения'].filter(Boolean).join(' · ');
      if (more) tx.append(el('small', '', more));
      li.append(el('span', 'tc', f.t !== null ? tc(f.t) : ''), el('span', `rq ${f.severity}`, f.requirement), tx);
      if (f.t !== null) li.onclick = () => showFinding(f, li);
      list.append(li);
    }
  }
  const none = $('findings-empty');
  none.hidden = rows.length > 0;
  if (!rows.length) none.textContent = !W.report ? `Находок нет: ${W.reportMissing}.` : $('f-shot').checked && s ? `В плане ${s.label} таких находок нет.` : W.findings.length ? 'Таких находок нет: сними галочку «только ошибки» или выбери все требования.' : 'Ворота ничего не нашли.';
  markHere();
}

const NOTE_STATUS = { open: 'открыто', in_progress: 'в работе', closed: 'закрыто' };
const versionName = (key) => String(key).split('/').pop().replace(/\.mp4$/, '');

function renderNotes() {
  const list = $('notes');
  list.textContent = '';
  sideTabs.count('notes', W.notes.filter((n) => n.status !== 'closed').length, false);
  for (const n of [...W.notes].sort((a, b) => (a.status === 'closed') - (b.status === 'closed') || (a.t ?? 0) - (b.t ?? 0))) {
    const t = noteTime(n);
    const li = el('li', t !== null ? 'go' : '');
    const tx = el('span', 'tx', n.text);
    if (n.todo) tx.append(el('span', 'todo', n.todo));
    const where = [n.shot ? `план ${n.shot}` : '', n.version && n.version !== W.current ? `записано на ${versionName(n.version)}` : '', t === null && n.t !== null ? 'вне этого отрезка' : '',
      n.status === 'closed' && n.closed_version ? `закрыто в ${versionName(n.closed_version)}` : ''].filter(Boolean).join(' · ');
    if (where) tx.append(el('small', '', where));
    li.append(el('span', 'tc', t !== null ? tc(t) : ''), el('span', 'rq note', n.id), tx);
    const ctl = el('span', 'ctl');
    const sel = Kit.select(Object.entries(NOTE_STATUS).map(([value, text]) => ({ value, text })), { label: 'Состояние замечания', onChange: async (status) => {
      sel.disabled = true;
      try { W.notes = (await studio('notes/status', { method: 'POST', body: { id: W.id, note: n.id, status, version: W.current } })).notes; afterNotes(); }
      catch (e) { showError('note-err', e); sel.disabled = false; }
    } });
    sel.value = n.status;
    sel.onclick = (ev) => ev.stopPropagation();
    ctl.append(sel);
    li.append(ctl);
    if (t !== null) li.onclick = () => { player.mark(); player.seek(t); };
    list.append(li);
  }
  $('notes-empty').hidden = W.notes.length > 0;
}

function afterNotes() {
  renderReview();
  for (const s of W.shots) s.notes = W.notes.filter((n) => { const t = noteTime(n); return n.status !== 'closed' && t !== null && t >= s.t0 - 1e-6 && t < s.t1 - 1e-6; }).length;
  renderNotes();
  buildStrip();
}

const acceptTable = Kit.table([
  { title: 'Мера', value: (c) => c.name },
  { title: 'У нас', value: (c) => fig(c.ours), cls: (c) => (c.pass ? 'yes' : 'no') },
  { title: 'Образец', value: (c) => fig(c.ref) },
  { title: 'Правило', value: (c) => c.rule },
]);
const fig = (x) => (x === null || x === undefined ? '' : typeof x === 'number' ? String(Math.round(x * 100) / 100).replace('.', ',') : String(x));
$('accept-box').append(acceptTable);

function renderAccept() {
  acceptTable.set(W.accept);
  sideTabs.count('accept', W.accept.filter((c) => !c.pass).length, true);
  acceptTable.hidden = !W.accept.length;
  $('accept-empty').hidden = W.accept.length > 0;
  $('accept-empty').textContent = W.report ? 'У этой версии числа против образца не считались: при сборке не было образца.' : 'Отчёта ворот нет, чисел против образца тоже.';
  const r = W.report;
  const pct = (x) => String(Math.round(x * 1000) / 10).replace('.', ',');
  $('accept-sound').textContent = r ? [r.wer !== null ? `Речь: распознано с ошибкой ${pct(r.wer)}%` : '', r.loudness ? `громкость ${String(r.loudness.lufs).replace('.', ',')} LUFS, пик ${String(r.loudness.tp).replace('.', ',')} дБ` : ''].filter(Boolean).join(' · ') : '';
}

const reviewError = $('review-err');
const decideButton = (text, decision, kind) => Kit.button(text, { kind, error: reviewError, onClick: async () => {
  await studio('review', { method: 'POST', body: { id: W.id, version: W.current, decision } });
  // the decision changes what the version can become (a release) and how the list of versions names it
  const fresh = await studio(`watch?id=${encodeURIComponent(W.id)}&v=${encodeURIComponent(W.current)}`);
  W.decision = fresh.decision; W.release = fresh.release;
  renderReview();
} });
const acceptButton = decideButton('Принять', 'accepted', 'primary');
// «Сделать выпуск»: the accepted draft of the whole clip with passed gates becomes the release the publish step takes
const releaseButton = Kit.button('Сделать выпуск', { kind: 'primary', error: reviewError, onClick: async () => {
  const r = await studio('release', { method: 'POST', body: { id: W.id, version: W.current } });
  await loadWatch({ id: W.id, v: r.release });
} });
const toPublish = Kit.button('К выкладке', { kind: 'primary', onClick: () => go('publish') });
$('review-actions').append(decideButton('Вернуть на доработку', 'returned', ''), acceptButton, releaseButton, toPublish);

/** what the review said about this very file, and what an acceptance does not give by itself */
function renderReview() {
  const d = W.decision, st = $('review-state');
  showError(reviewError, null);
  const open = W.notes.filter((n) => n.status !== 'closed').length;
  const isRelease = !!W.current && W.current.startsWith('release/');
  const rel = W.release || { can: false, why: null };
  // one primary action at a time: accept, then make the release, then go to the publish step
  releaseButton.hidden = !rel.can;
  toPublish.hidden = !isRelease;
  acceptButton.hidden = isRelease;
  acceptButton.className = rel.can ? '' : 'primary';
  if (isRelease) { st.className = 'state yes'; st.textContent = 'Это выпуск: файл с пройденными воротами, принятый приёмкой. Дальше его берёт «Выкладка».'; return; }
  if (!d) { st.className = 'state'; st.textContent = `Решения приёмки по этой версии ещё нет.${open ? ` Открытых замечаний: ${open}.` : ''}`; return; }
  const when = shortDate(d.at);
  if (d.decision === 'returned') { st.className = 'state no'; st.textContent = `Возвращено на доработку ${when}. Открытых замечаний: ${open}.`; return; }
  st.className = 'state yes';
  // accepted: either the release can be made now, or the reason it cannot is said in the build's own terms
  st.textContent = rel.can ? `Принято ${when}. Ворота пройдены, ролик целый: можно делать выпуск.${open ? ` Открытых замечаний: ${open}.` : ''}`
    : `Принято ${when}. Выпуска из этой версии не будет: ${rel.why || 'причина не названа'}.${open ? ` Открытых замечаний: ${open}.` : ''}`;
}

function renderWatch() {
  const has = !!(W && W.video);
  $('watch-body').hidden = !has;
  $('watch-empty').hidden = has;
  $('watch-version').hidden = !W || W.versions.length === 0;
  $('watch-id').textContent = W ? W.id : '';
  $('watch-to-build').hidden = true;
  if (!has) player.set({});
  if (!W) {
    $('watch-title').textContent = 'Просмотр';
    $('watch-empty-text').textContent = 'Выбери ролик на экране «Ролики»: здесь он смотрится по кадрам, с планами, находками ворот и замечаниями.';
    return;
  }
  $('watch-title').textContent = W.title;
  const sel = $('watch-version');
  sel.textContent = '';
  const said = { accepted: ' · принят', returned: ' · возвращён' };
  for (const v of W.versions) { const o = el('option', '', `${v.kind === 'release' ? 'выпуск' : 'черновик'} · ${v.name} · ${shortDate(v.at)}${said[v.decision] || ''}`); o.value = v.key; sel.append(o); }
  if (!has) {
    $('watch-empty-text').textContent = 'У этого ролика ещё нет ни черновика, ни выпуска. Собери черновик, и он откроется здесь.';
    $('watch-to-build').hidden = false;
    return;
  }
  sel.value = W.current;
  W.wordAt = new Map(W.words.map((w) => [w.i, w]));
  const v = $('watch-verdict');
  const facts = `${W.range && W.range.shots ? `планы ${W.range.shots[0]}-${W.range.shots[1]}` : 'весь ролик'} · ${tc(W.duration)} · ${W.fps} к/с`;
  if (!W.report) { v.className = 'verdict'; v.textContent = `${facts} · ${W.reportMissing}`; }
  else if (W.report.pass) { v.className = 'verdict ok'; v.textContent = `Ворота пройдены · ${facts}`; }
  else { v.className = 'verdict bad'; v.textContent = `Ворота не пройдены: ${Object.entries(W.report.counts).sort((a, b) => a[0].localeCompare(b[0], 'ru', { numeric: true })).map(([k, n]) => `${k} (${n})`).join(', ')} · ${facts}`; }
  sideTabs.count('findings', W.findings.filter((f) => f.severity === 'error').length, true);
  const reqs = [...new Set(W.findings.map((f) => f.requirement))].sort((a, b) => a.localeCompare(b, 'ru', { numeric: true }));
  const req = $('f-req');
  req.textContent = '';
  for (const [value, text] of [['', 'все требования'], ...reqs.map((r) => [r, `требование ${r} (${W.findings.filter((f) => f.requirement === r).length})`])]) { const o = el('option', '', text); o.value = value; req.append(o); }
  req.hidden = reqs.length < 2;
  player.mark();
  refButton.hidden = !W.reference;
  if (!W.reference) refBox.hidden = true;
  curShot = -1; curWord = -2;
  player.set({ src: `/api/app/media?f=${encodeURIComponent(W.video)}`, fps: W.fps, frames: W.frames, duration: W.duration, marks: W.shots.map((s) => s.t0), tag: `${W.current.startsWith('release') ? 'выпуск' : 'черновик'} · ${versionName(W.current)}` });
  renderFindings();
  renderNotes();
  renderAccept();
  renderReview();
  buildStrip();
}

async function loadWatch(arg) {
  showError('watch-err', null);
  player.stop();
  if (!arg.id) { W = null; renderWatch(); return; }
  try {
    W = await studio(`watch?id=${encodeURIComponent(arg.id)}${arg.v ? `&v=${encodeURIComponent(arg.v)}` : ''}`);
    renderWatch();
    if (arg.t) player.media.addEventListener('loadedmetadata', () => player.seek(Number(arg.t)), { once: true });
  } catch (e) { W = null; renderWatch(); showError('watch-err', e); }
}

loaders.watch = loadWatch;
leavers.watch = () => { player.stop(); ref.pause(); };

$('watch-version').onchange = () => go('watch', { id: W.id, v: $('watch-version').value });
$('watch-back').onclick = () => go('videos');
$('watch-to-videos').onclick = () => go('videos');
$('watch-to-build').onclick = () => go('build', W ? { id: W.id } : {});
$('f-shot').onchange = renderFindings;
$('f-errors').onchange = renderFindings;
$('f-req').onchange = renderFindings;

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
    const t = player.time();
    const s = W.shots[curShot];
    W.notes = (await studio('notes', { method: 'POST', body: { id: W.id, text, todo: $('note-todo').value.trim(), version: W.current, t: Math.round((t + W.offset) * 1000) / 1000, frame: player.frame() + (W.range ? W.range.from : 0), shot: s ? s.n : null } })).notes;
    $('note-text').value = ''; $('note-todo').value = '';
    afterNotes();
  } catch (e) { showError('note-err', e); }
  finally { noteSaving = false; $('note-add').disabled = false; }
};

window.addEventListener('resize', () => { if (W && W.video && !$('watch').hidden) buildStrip(); });
