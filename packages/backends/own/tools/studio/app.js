// Студия мультфильма (ADR 0013): страница просмотрщика. Маршруты #/series, #/episode/ID, #/shot/ID/АКТ/N, #/rig/ГЕРОЙ,
// #/world/МЕСТО. Каждый экран заново спрашивает сервер (эпизод в работе). Данные идут в страницу только как textContent.
// Готовность экрана для снимка: document.body.dataset.ready = маршрут.
import { rigScreen, worldScreen } from './view3d.js';

const main = document.getElementById('main');
export const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined && text !== null) e.textContent = String(text); return e; };
export const add = (parent, ...kids) => { for (const k of kids) if (k) parent.appendChild(k); return parent; };
export const num = (x, d = 1) => (x === null || x === undefined || Number.isNaN(Number(x)) ? '?' : Number(x).toFixed(d).replace('.', ','));
export const tc = (t) => { const s = Math.max(0, t), m = Math.floor(s / 60); return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0').replace('.', ',')}`; };
export async function api(path) {
  const r = await fetch(path);
  const j = await r.json().catch(() => ({ error: `сервер ответил ${r.status}` }));
  if (!r.ok || j.error) throw new Error(j.error || `сервер ответил ${r.status}`);
  return j;
}
const plural = (n, one, few, many) => { const a = Math.abs(n) % 100, b = a % 10; return `${n} ${a > 10 && a < 20 ? many : b === 1 ? one : b >= 2 && b <= 4 ? few : many}`; };
function head(title, sub) { const h = el('div'); add(h, el('h1', null, title)); if (sub) add(h, el('p', 'sub', sub)); return h; }
function table(cols, rows, opts = {}) {
  const t = el('table'), thead = el('thead'), tr = el('tr');
  for (const c of cols) add(tr, el('th', c.num ? 'num' : '', c.title));
  add(thead, tr); add(t, thead);
  const tb = el('tbody');
  for (const r of rows) {
    const row = el('tr', opts.onClick ? 'click' : '');
    for (const c of cols) { const v = c.get(r); const td = el('td', [c.num ? 'num' : '', c.cls ? c.cls(r) : ''].join(' ').trim()); if (v instanceof Node) td.appendChild(v); else td.textContent = v ?? ''; add(row, td); }
    if (opts.onClick) row.addEventListener('click', () => opts.onClick(r));
    add(tb, row);
  }
  return add(t, tb);
}
let SERIES = null;
async function series() { SERIES ??= await api('/api/series'); return SERIES; }

// ---------------------------------------------------------------- серия
async function seriesScreen() {
  const s = await api('/api/series');
  SERIES = s;
  const box = el('div');
  add(box, head(`Серия · ${s.title}`, `Канал ${s.channel} · кадр ${s.format.width}x${s.format.height}, ${s.format.fps} к/с · замечаний владельца в журнале: ${s.remarks}`));
  add(box, el('h2', null, `Герои · ${s.heroes.length}`));
  const hs = el('div', 'cards heroes');
  for (const h of s.heroes) {
    const c = el('div', 'card hero');
    if (h.skin) { const img = el('img', 'skin'); img.src = h.skin; img.alt = `скин ${h.name}`; add(c, img); } else add(c, el('div', 'empty', 'нет скина в библиотеке'));
    const name = el('div'); const sw = el('span', 'swatch'); sw.style.background = h.color; add(name, sw, el('b', null, h.name), el('span', 'tag', h.role));
    const kv = el('div', 'kv');
    add(kv, el('span', null, 'цвет'), el('span', 'mono', h.color), el('span', null, 'голос'), el('span', null, h.voice.name), el('span', null, 'модель'), el('span', null, `${h.voice.model} · ${num(h.voice.stability, 2)} · ${num(h.voice.similarity, 2)}`), el('span', null, 'жесты'), el('span', null, h.gestures));
    const rig = el('a', null, 'риг'); rig.href = `#/rig/${encodeURIComponent(h.name)}`;
    add(c, name, kv, el('p', 'faint', h.note), rig);
    add(hs, c);
  }
  add(box, hs);
  add(box, el('h2', null, `Места · ${s.places.length}`));
  const ps = el('div', 'cards places');
  for (const p of s.places) {
    const c = el('div', 'card place');
    if (p.tour) { const img = el('img'); img.src = p.tour; img.alt = `лист обхода ${p.id}`; add(c, img); } else add(c, el('div', 'empty', 'листа обхода нет'));
    const t = el('div'); add(t, el('b', null, p.id)); if (p.legacy) add(t, el('span', 'tag', 'место эпизода 1'));
    const a = el('a', null, 'открыть место'); a.href = `#/world/${p.id}`;
    add(c, t, el('div', 'muted', p.note), a);
    add(ps, c);
  }
  add(box, ps);
  add(box, el('h2', null, `Эпизоды · ${s.episodes.length}`));
  add(box, table([
    { title: 'Эпизод', get: (e) => e.id }, { title: 'Название', get: (e) => e.title }, { title: 'Создан', get: (e) => e.created },
    { title: 'Состояние', get: (e) => e.status }, { title: 'Актов', num: true, get: (e) => e.acts },
    { title: 'Замеры частей (мерок выполнено)', get: (e) => (e.parts.length ? e.parts.map((p) => `${p.id}: ${p.ok} из ${p.all}`).join(' · ') : 'замеров в реестре нет') },
  ], s.episodes, { onClick: (e) => { location.hash = `#/episode/${e.id}`; } }));
  main.replaceChildren(box);
}

// ---------------------------------------------------------------- эпизод
const LENS = { face: ['#d9534f', 'лицо'], close: ['#e8884a', 'крупный'], medium: ['#d8c24a', 'по пояс'], full: ['#7fbf5a', 'в рост'], side: ['#4fb39a', 'сбоку'], wide: ['#4a9fd8', 'общий'], low: ['#8a7ad8', 'снизу'], high: ['#c07ad8', 'сверху'], point: ['#7b8794', 'свой объектив (точки)'] };
const lensColor = (l) => (LENS[l] ?? ['#555', l])[0];

async function episodeScreen(id, q) {
  const s = await series();
  const e = await api(`/api/episode?id=${encodeURIComponent(id || s.episode)}`);
  const box = el('div');
  add(box, head(`Эпизод · ${e.title}`, `${e.id} · ${e.status || 'состояние не записано'} · ${plural(e.acts.reduce((a, x) => a + x.shots, 0), 'план', 'плана', 'планов')}, ${tc(e.seconds)} · папка ${e.folder}`));
  if (!e.acts.length) { add(box, el('div', 'empty', 'В эпизоде ещё нет планов актов (act-N/plan-act-N.json).')); main.replaceChildren(box); return; }
  add(box, el('h2', null, 'Акты'));
  const titles = (e.script?.acts ?? []).filter((a) => !a.hook);
  add(box, table([
    { title: 'Акт', get: (a) => `${a.n}${titles[a.n - 1] ? ' · ' + titles[a.n - 1].title : ''}` }, { title: 'Планов', num: true, get: (a) => a.shots }, { title: 'Длина', num: true, get: (a) => tc(a.seconds) },
    { title: 'Реплик', num: true, get: (a) => a.lines }, { title: 'Кадры просмотра', num: true, get: (a) => (a.stills ? `${a.shotsWithStill} из ${a.shots}` : 'нет кадров') },
    { title: 'Проверка', get: (a) => (a.check ? a.check.head.join(' · ') : 'нет check-act-N.txt') }, { title: 'План', get: (a) => a.plan },
  ], e.acts));
  add(box, el('h2', null, 'Раскладка по времени'));
  add(box, timeline(e, q));
  add(box, el('h2', null, 'Стандарт по актам (из check-act-N.txt)'));
  const withCheck = e.acts.filter((a) => a.check);
  if (!withCheck.length) add(box, el('div', 'empty', 'Проверок актов ещё нет.'));
  else {
    const rows = withCheck[0].check.rows.map((r, i) => ({ r, i }));
    add(box, table([
      { title: 'Мерка', get: (x) => x.r.measure }, { title: 'Норма', get: (x) => x.r.norm },
      ...withCheck.map((a) => ({ title: `Акт ${a.n}`, get: (x) => a.check.rows[x.i]?.value ?? '', cls: (x) => (a.check.rows[x.i]?.ok === true ? 'ok' : a.check.rows[x.i]?.ok === false ? 'bad' : '') })),
    ], rows));
  }
  main.replaceChildren(box);
}

function timeline(e, q) {
  const T = e.timeline, total = e.seconds;
  const heroes = [...new Set(T.lines.map((l) => l.who))];
  const tracks = [{ id: 'steps', name: 'Шаги сценария' }, { id: 'shots', name: 'Планы' }, ...heroes.map((h) => ({ id: 'line:' + h, name: h, color: e.colors[h] })), { id: 'music', name: 'Музыка' }, { id: 'captions', name: 'Надписи' }, { id: 'cues', name: 'Звуки' }, { id: 'fx', name: 'Эффекты' }];
  const RH = 22, RULER = 20, H = RULER + tracks.length * RH;
  const wrap = el('div', 'tl'), bar = el('div', 'tl-bar'), body = el('div', 'tl-body'), names = el('div', 'tl-names'), scroll = el('div', 'tl-scroll');
  const canvas = el('canvas', 'tl-canvas'), read = el('span', 'tl-read', 'Наведите на дорожку: время и план под курсором. Щелчок по плану открывает его.');
  const fitW = 1920 - 188 - 36 - 120 - 4;
  let pps = Number(q.get('z')) || fitW / total;
  const zoomBtns = [['весь эпизод', fitW / total], ['×4', (fitW / total) * 4], ['×12', (fitW / total) * 12]].map(([n, v]) => { const b = el('button', 'btn', n); b.addEventListener('click', () => { pps = v; draw(); }); return b; });
  const legend = el('div', 'legend');
  for (const [k, [c, n]] of Object.entries(LENS)) { const s = el('span'); const sw = el('span', 'swatch'); sw.style.background = c; add(s, sw, el('span', null, `${n} (${k})`)); add(legend, s); }
  add(bar, el('span', 'muted', 'масштаб'), ...zoomBtns, read);
  add(names, el('div', 'ruler', ''), ...tracks.map((t) => el('div', null, t.name)));
  add(scroll, canvas); add(body, names, scroll); add(wrap, bar, body);
  const foot = el('div', 'tl-bar'); add(foot, el('span', 'muted', 'Цвет плана по объективу:'), legend); add(wrap, foot);
  let cursor = null;
  function draw() {
    const W = Math.ceil(total * pps) + 2;
    canvas.width = W; canvas.height = H; canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    const g = canvas.getContext('2d');
    g.fillStyle = '#1c1f23'; g.fillRect(0, 0, W, H);
    g.font = '11px -apple-system, system-ui, sans-serif'; g.textBaseline = 'middle';
    // линейка: метки времени
    const step = [1, 2, 5, 10, 15, 30, 60].find((s) => s * pps >= 60) ?? 120;
    g.fillStyle = '#8b929b'; g.strokeStyle = '#2f343a';
    for (let t = 0; t <= total; t += step) { const x = t * pps; g.fillRect(x, RULER - 6, 1, 6); g.fillText(tc(t).replace(/,\d$/, ''), x + 3, 9); }
    const y = (i) => RULER + i * RH;
    tracks.forEach((_, i) => { g.fillStyle = i % 2 ? '#1f2226' : '#1c1f23'; g.fillRect(0, y(i), W, RH); });
    const box = (i, t0, t1, color, text) => {
      const x0 = t0 * pps, w = Math.max(1, (t1 - t0) * pps - 1);
      g.fillStyle = color; g.fillRect(x0, y(i) + 3, w, RH - 6);
      if (text && w > 26) { g.save(); g.beginPath(); g.rect(x0, y(i), w - 2, RH); g.clip(); g.fillStyle = '#0d0f11'; g.fillText(text, x0 + 3, y(i) + RH / 2); g.restore(); }
    };
    const ti = (id) => tracks.findIndex((t) => t.id === id);
    T.steps.forEach((s, k) => { const t1 = T.steps[k + 1]?.t ?? total; box(ti('steps'), s.t, t1, k % 2 ? '#3a4250' : '#465062', s.id); });
    for (const s of T.shots) box(ti('shots'), s.t, s.t + s.dur, lensColor(s.lens), String(s.i));
    for (const l of T.lines) box(ti('line:' + l.who), l.t, l.t + l.dur, e.colors[l.who] ?? '#aaa', l.text);
    T.music.forEach((m, k) => { if (m.cont) return; let j = k + 1; while (T.music[j]?.cont) j++; const t1 = T.music[j]?.t ?? total; box(ti('music'), m.t, t1, m.title ? (k % 2 ? '#3f6f5e' : '#4d8a74') : '#2a2d31', m.title ?? 'тишина'); });
    for (const c of T.captions) box(ti('captions'), c.t0, c.t1, c.top ? '#8c7a3c' : '#a08f4c', c.text);
    for (const c of T.cues) box(ti('cues'), c.t, c.t + Math.max(2 / pps, 0.05), '#9aa3ad');
    for (const f of T.fx) box(ti('fx'), f.t, f.t + Math.max(2 / pps, 0.05), '#c493d9');
    // границы актов
    g.fillStyle = '#e3e7ec';
    for (const s of T.shots.filter((s) => s.i === 1 && s.t > 0)) { g.fillRect(s.t * pps, 0, 2, H); g.fillText(`акт ${s.act}`, s.t * pps + 4, 9); }
    if (cursor !== null) { g.fillStyle = '#6aa9ff'; g.fillRect(cursor * pps, 0, 1, H); }
  }
  const at = (ev) => { const r = canvas.getBoundingClientRect(); return { t: (ev.clientX - r.left) / pps, row: Math.floor((ev.clientY - r.top - RULER) / RH) }; };
  const shotAt = (t) => T.shots.find((s) => t >= s.t && t < s.t + s.dur);
  canvas.addEventListener('mousemove', (ev) => {
    const { t, row } = at(ev); cursor = t; draw();
    const s = shotAt(t), tr = tracks[row];
    let what = '';
    if (tr?.id.startsWith('line:')) { const l = T.lines.find((x) => x.who === tr.name && t >= x.t && t < x.t + x.dur); if (l) what = ` · ${l.who}: ${l.text}`; }
    if (tr?.id === 'music') { const m = [...T.music].reverse().find((x) => x.t <= t); if (m) what = ` · ${m.title ?? 'тишина'}`; }
    if (tr?.id === 'cues') { const c = T.cues.filter((x) => Math.abs(x.t - t) < 4 / pps)[0]; if (c) what = ` · ${c.name}`; }
    read.textContent = `${tc(t)}${s ? ` · акт ${s.act}, план ${s.i} · шаг ${s.step ?? '?'} · ${(LENS[s.lens] ?? [0, s.lens])[1]} · ${s.actors.join(', ')}` : ''}${what}`;
  });
  canvas.addEventListener('click', (ev) => { const s = shotAt(at(ev).t); if (s) location.hash = `#/shot/${e.id}/${s.act}/${s.i}`; });
  draw();
  const t0 = Number(q.get('t'));
  if (t0) requestAnimationFrame(() => { scroll.scrollLeft = t0 * pps; });
  if (q.get('cursor')) { cursor = Number(q.get('cursor')); draw(); const s = shotAt(cursor); if (s) read.textContent = `${tc(cursor)} · акт ${s.act}, план ${s.i} · шаг ${s.step ?? '?'} · ${(LENS[s.lens] ?? [0, s.lens])[1]} · ${s.actors.join(', ')}`; }
  return wrap;
}

// ---------------------------------------------------------------- план
async function shotScreen(id, act, n) {
  const s = await series();
  const ep = id || s.episode;
  if (!act) { location.hash = `#/shot/${ep}/1/1`; return 'redirect'; }
  const v = await api(`/api/shot?id=${encodeURIComponent(ep)}&act=${act}&n=${n}`);
  const box = el('div');
  const nav = el('div', 'row');
  const link = (txt, to) => { const a = el('a', 'btn', txt); a.href = to; return a; };
  add(nav, v.prev ? link('← прежний', `#/shot/${ep}/${act}/${v.prev}`) : null, v.next ? link('следующий →', `#/shot/${ep}/${act}/${v.next}`) : null, link('к раскладке', `#/episode/${ep}?z=${(1920 - 344) / 565 * 12}&t=${Math.max(0, v.t0 - 20)}`));
  add(box, head(`План · акт ${act}, план ${v.n} из ${v.of}`, `шаг ${v.step ?? '?'} · с ${num(v.t0, 2)} по ${num(v.t0 + v.dur, 2)} с от начала акта · ${num(v.dur, 2)} с · объектив ${v.lens}`), nav);
  const row = el('div', 'row'); row.style.marginTop = '10px';
  const left = el('div', 'col'); left.style.width = '960px'; left.style.flex = 'none';
  if (v.still) { const img = el('img', 'still'); img.src = v.still; img.alt = 'кадр просмотра'; add(left, img, el('div', 'faint', `Кадр просмотра из ${v.stillsDir} (середина плана, снят render-blocky --stills).${v.stillOlder ? ' Кадры акта сняты раньше последней записи плана: план могли поправить после съёмки.' : ''}`)); }
  else add(left, el('div', 'empty', `Кадра этого плана нет в ${v.stillsDir}: снимите кадры акта (render-blocky --stills).`));
  const r = v.record;
  add(left, el('h2', null, 'Запись плана'));
  const cam = r.cam || {};
  const kv = el('div', 'kv');
  const pair = (k, val) => add(kv, el('span', null, k), el('span', 'mono', val));
  pair('объектив', `${cam.rig ?? 'point'} на ${cam.on ?? '?'}${cam.eye ? ` · глаз [${cam.eye.join(', ')}] → цель [${(cam.look || []).join(', ')}] · fov ${cam.fov}` : ''}${cam.az !== undefined ? ` · az ${cam.az}` : ''}${cam.push ? ` · наезд ${cam.push}` : ''}${cam.orbit ? ` · облёт ${cam.orbit}` : ''}`);
  pair('место', `at [${(r.at || []).join(', ')}] · свет ${r.light ?? 'по умолчанию'}`);
  if (r.beam) pair('луч', `солнце из [${r.beam.from.join(', ')}] на пол [${r.beam.at.join(', ')}]${r.beam.to ? ` → [${r.beam.to.join(', ')}]${r.beam.dur ? ` за ${r.beam.dur} с` : ''}` : ''}${r.beam.power !== undefined ? ` · сила ${r.beam.power}` : ''}`);
  pair('эффекты', r.fx.length ? r.fx.map((f) => `${f.type}${f.on ? ' на ' + f.on : ''}${f.t !== undefined ? ' @' + f.t : ''}`).join(', ') : 'нет');
  pair('предметы', `${r.props.length}${r.props.some((p) => p.to) ? ' · летят: ' + r.props.filter((p) => p.to).map((p) => p.kind).join(', ') : ''}`);
  add(left, kv);
  add(left, el('h2', null, 'Актёры плана'));
  add(left, table([
    { title: 'Актёр', get: (x) => x[0] }, { title: 'Место [x, z, поворот]', get: (x) => (x[1].place ? `[${x[1].place.join(', ')}]` : '') },
    { title: 'Поза', get: (x) => x[1].pose ?? '' }, { title: 'Лицо', get: (x) => x[1].face ?? '' },
    { title: 'Действия (t от начала плана)', get: (x) => { const all = (x[1].act ?? []).filter((a) => !a.talk), now = all.filter((a) => (a.t ?? 0) >= 0), before = all.length - now.length; return (now.map(actText).join(' · ') || 'нет') + (before ? ` (и ${before} до начала плана: продолжение прежнего)` : ''); } },
  ], Object.entries(r.actors)));
  const right = el('div', 'col grow');
  add(right, el('h2', null, `Шаг сценария ${v.step ?? ''}`));
  if (v.scriptStep) {
    add(right, el('div', null, v.scriptStep.action));
    for (const l of v.scriptStep.lines ?? []) { const d = el('div', 'muted'); const sw = el('span', 'swatch'); sw.style.background = v.colors[l.who] ?? '#999'; add(d, sw, el('span', null, `${l.who}: ${l.text}${l.note ? ` (${l.note})` : ''}`)); add(right, d); }
  } else add(right, el('div', 'empty', 'Шага нет в script.json эпизода.'));
  add(right, el('h2', null, `Реплики в плане · ${v.lines.length}`));
  if (!v.lines.length) add(right, el('div', 'muted', 'В этом плане реплик нет.'));
  for (const l of v.lines) {
    const d = el('div', 'line'); const sw = el('span'); const s0 = el('span', 'swatch'); s0.style.background = v.colors[l.who] ?? '#999'; add(sw, s0, el('span', null, l.who));
    let player;
    if (l.voice) { player = el('audio'); player.controls = true; player.preload = 'none'; player.src = l.voice; } else player = el('span', 'err', l.missing ? 'файла дубля нет' : 'нет дубля');
    add(d, el('span', 'mono faint', `+${num(l.t, 2)}`), sw, el('span', null, `${l.text} · ${num(l.seconds, 2)} с`), player);
    add(right, d);
  }
  add(right, el('h2', null, v.staging ? `Постановка шага · ${v.staging.file}, строки ${v.staging.lines[0].n}…${v.staging.lines[v.staging.lines.length - 1].n}` : 'Постановка шага'));
  if (v.staging) {
    const code = el('div', 'code mono');
    for (const ln of v.staging.lines) { const d = el('div', ln.hit ? 'hit' : ''); add(d, el('span', 'n', ln.n), document.createTextNode(ln.text)); add(code, d); }
    add(right, code);
    if (v.staging.lines.some((l) => l.hit)) add(right, el('div', 'faint', 'Подсвечена строка, где стоит глаз объектива этого плана.'));
  } else add(right, el('div', 'empty', 'Шага нет в make-act-N.mjs акта.'));
  add(right, el('h2', null, `Принятые случаи проверки по шагу · ${v.accept.length}`));
  if (!v.accept.length) add(right, el('div', 'muted', 'Нет: проверка плана по этому шагу проходит без исключений.'));
  for (const a of v.accept) add(right, el('div', null, `${a.gap}: ${a.why}`));
  if (v.notes.length) { add(right, el('h2', null, 'Правки сборщика по правилам')); for (const n2 of v.notes) add(right, el('div', 'muted', n2)); }
  add(row, left, right); add(box, row);
  main.replaceChildren(box);
  const img = box.querySelector('img.still');
  if (img && !img.complete) await new Promise((r) => { img.onload = r; img.onerror = r; });
}
const actText = (a) => {
  const t = a.t !== undefined ? `${a.t}` : '';
  if (a.walk) return `${t} ${a.gait === 'run' ? 'бег' : 'шаг'} → ${a.walk.map((p) => `[${p.join(', ')}]`).join(' ')}`;
  if (a.pose) return `${t} поза ${a.pose}`;
  if (a.face) return `${t} лицо ${a.face}`;
  if (a.lift) return `${t} подскок ${a.lift}`;
  if (a.turn) return `${t} поворот ${a.turn}°`;
  if (a.move) return `${t} сдвиг [${a.move.join(', ')}]`;
  return `${t} ${Object.keys(a).filter((k) => k !== 't').join(' ')}`;
};

// ---------------------------------------------------------------- маршрутизатор
let seq = 0;
async function route() {
  const my = ++seq;
  const [p, qs] = (location.hash.replace(/^#\/?/, '') || 'series').split('?');
  const q = new URLSearchParams(qs || '');
  const parts = p.split('/').map(decodeURIComponent);
  for (const a of document.querySelectorAll('#nav a')) a.classList.toggle('on', a.dataset.r === parts[0]);
  delete document.body.dataset.ready; delete document.body.dataset.error;
  main.replaceChildren(el('div', 'muted', 'Читаю проект…'));
  try {
    let r;
    if (parts[0] === 'episode') r = await episodeScreen(parts[1], q);
    else if (parts[0] === 'shot') r = await shotScreen(parts[1], Number(parts[2]) || 0, Number(parts[3]) || 1);
    else if (parts[0] === 'rig') r = await rigScreen(main, parts[1] || 'JJ', q);
    else if (parts[0] === 'world') r = await worldScreen(main, parts[1] || 'castle', q, (await series()).episode);
    else r = await seriesScreen();
    if (r !== 'redirect' && my === seq) document.body.dataset.ready = location.hash;
  } catch (e) {
    if (my !== seq) return;
    main.replaceChildren(add(el('div'), el('h1', null, 'Не получилось открыть экран'), el('p', 'err', e.message)));
    document.body.dataset.error = e.message;
  }
}
window.addEventListener('hashchange', route);
route();
