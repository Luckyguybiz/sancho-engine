// The parts every screen of Sancho Engine is built from (packages/app/README.md says how). One look for the whole
// program: a screen takes its buttons, lists, tables, states, the strip of time and the player from here and writes no
// styles of its own. Nothing here puts data into innerHTML: texts go in as textContent.
'use strict';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined && text !== null) e.textContent = text; return e; };
const num = (x, d = 1) => (x === null || x === undefined ? '?' : Number(x).toFixed(d).replace('.', ','));
/** a number with its word: plural(4, 'план', 'плана', 'планов') is "4 плана" */
const plural = (n, one, few, many) => { const a = Math.abs(n) % 100, b = a % 10; return `${n} ${a > 10 && a < 20 ? many : b === 1 ? one : b >= 2 && b <= 4 ? few : many}`; };
/** seconds as 1:02,35 */
const tc = (t) => { const s = Math.max(0, t); const m = Math.floor(s / 60); return `${m}:${(s - m * 60).toFixed(2).padStart(5, '0').replace('.', ',')}`; };
/** "2026-11-16 09:00" (a moment on the channel's clock) as "пн, 16 ноября · 09:00" */
const niceLocal = (label) => {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}:\d{2})$/.exec(label || '');
  if (!m) return label || '';
  return `${new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12)).toLocaleDateString('ru-RU', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'long' })} · ${m[4]}`;
};
const shortDate = (iso) => new Date(iso).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const remember = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { /* no storage: nothing is remembered */ } return null; };

/** A path for the screen: inside the working folder from its root, elsewhere its last two folders; never a path of
 *  this machine in full (the same program runs on another machine with another home). */
function shortPath(p, workspace) {
  if (!p) return '';
  const norm = String(p).replace(/\\/g, '/'), ws = workspace ? String(workspace).replace(/\\/g, '/').replace(/\/$/, '') : '';
  if (ws && norm === ws) return 'рабочая папка';
  if (ws && norm.startsWith(ws + '/')) return norm.slice(ws.length + 1);
  const parts = norm.split('/').filter(Boolean);
  return parts.length > 2 ? `…/${parts.slice(-2).join('/')}` : norm;
}

// where this machine keeps things: paths under them never reach the screen as they are
const places = { workspace: '', home: '' };
function setPlaces(workspace, home) { places.workspace = workspace || ''; places.home = home || ''; }

/** A text for the screen without the paths of this machine: what lies in the working folder is named from its root,
 *  the folder itself is «рабочая папка», the user's home is «~». Messages of the engine carry full paths; the same
 *  program on another machine has another home, and a path from the root of the disk tells the reader nothing. */
function tidy(text) {
  let s = String(text ?? '');
  const forms = (p) => [...new Set([p, p.replace(/\\/g, '/'), p.replace(/\//g, '\\')])].filter(Boolean);
  const ws = places.workspace.replace(/[\\/]+$/, ''), home = places.home.replace(/[\\/]+$/, '');
  if (ws) for (const f of forms(ws)) { s = s.split(f + '/').join('').split(f + '\\').join('').split(f).join('рабочая папка'); }
  if (home) for (const f of forms(home)) s = s.split(f).join('~');
  return s;
}

/** where a folder of this machine is, from the user's home (for the working folder itself: its place is the point) */
function homePath(p) {
  const home = places.home.replace(/[\\/]+$/, '');
  return home && String(p).startsWith(home) ? '~' + String(p).slice(home.length) : String(p);
}

async function request(base, path, opts = {}) {
  const res = await fetch(base + path, { method: opts.method ?? 'GET', headers: opts.body ? { 'content-type': 'application/json' } : undefined, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data && data.error) || `ошибка ${res.status}`);
  return data;
}
/** the shell: self-test, machine, working folder, keys, the build job */
const api = (path, opts) => request('/api/desktop/', path, opts);
/** the studio: /api/app/<screen>/… of every screen */
const studio = (path, opts) => request('/api/app/', path, opts);

function showError(id, e) { const p = typeof id === 'string' ? $(id) : id; p.textContent = e ? tidy(e.message || e) : ''; p.hidden = !e; }

const Kit = {
  /** A button. onClick may be async: the button is off while it runs, so an action cannot start twice (10.3); what it
   *  throws goes to o.error (an element of Kit.error) when given. kind: 'primary' (one a screen), 'quiet', or none. */
  button(text, o = {}) {
    const b = el('button', o.kind || '', text);
    b.type = 'button';
    if (o.title) b.title = o.title;
    if (o.onClick) b.onclick = async () => {
      if (b.disabled) return;
      b.disabled = true;
      if (o.error) showError(o.error, null);
      try { await o.onClick(b); } catch (e) { if (o.error) showError(o.error, e); else console.error(e); }
      finally { if (!o.keepOff) b.disabled = false; }
    };
    return b;
  },

  /** The top of a screen: its name, one line under it, the actions on the right. */
  head(title, sub, actions = []) {
    const h = el('header', 'head');
    const left = el('div');
    left.append(el('h1', '', title));
    const s = el('p', 'sub', sub || '');
    left.append(s);
    const a = el('div', 'actions');
    a.append(...actions);
    h.append(left, a);
    return Object.assign(h, { setSub: (t) => { s.textContent = t; } });
  },

  /** A line that says how things stand: 'ok', 'bad', 'run' (a long operation in progress) or '' (neutral). */
  verdict(state, text) {
    const v = el('div', `verdict ${state || ''}`.trim(), tidy(text));
    return Object.assign(v, { set: (st, t) => { v.className = `verdict ${st || ''}`.trim(); v.textContent = tidy(t); v.hidden = false; } });
  },

  /** The place of a screen's error: hidden until Kit.button or showError fills it. */
  error() { const p = el('p', 'err'); p.hidden = true; return p; },

  /** An empty state: what is missing, what to do, the button that does it. */
  empty(text, hint, actions = []) {
    const d = el('div', 'empty');
    d.append(el('p', '', text));
    if (hint) d.append(el('p', 'hint', hint));
    if (actions.length) { const a = el('div', 'actions mt12'); a.append(...actions); d.append(a); }
    return d;
  },

  /** A list of rows with a state dot: checks, stages of a long operation, findings. item: { state: 'ok' | 'bad' | 'soft'
   *  (running or a note) | '', name, sub (under the name), detail, right (a short figure), onClick }. */
  rows(items = []) {
    const list = el('ol', 'checks');
    const set = (rows) => {
      list.textContent = '';
      for (const r of rows) {
        const li = el('li', r.state || '');
        li.append(el('span', 'dot'));
        const name = el('span', 'name', r.name);
        if (r.sub) name.append(el('span', 'req', r.sub));
        li.append(name, el('span', 'detail', tidy(r.detail || '')), el('span', 'ms', r.right || ''));
        if (r.onClick) { li.classList.add('go'); li.onclick = r.onClick; }
        list.append(li);
      }
    };
    set(items);
    return Object.assign(list, { set });
  },

  /** A table. cols: [{ title, value: (row) => text, cls: (row) => 'no' | 'yes' | '' }]. */
  table(cols, rows = []) {
    const t = el('table', 'table');
    const head = el('tr');
    for (const c of cols) head.append(el('th', '', c.title));
    const thead = el('thead'); thead.append(head);
    const body = el('tbody');
    t.append(thead, body);
    const set = (list) => {
      body.textContent = '';
      for (const r of list) {
        const tr = el('tr');
        for (const c of cols) tr.append(el('td', c.cls ? c.cls(r) || '' : '', c.value(r)));
        if (r.onClick) { tr.classList.add('go'); tr.onclick = r.onClick; }
        body.append(tr);
      }
    };
    set(rows);
    return Object.assign(t, { set });
  },

  /** The steps of a video, each a dot and its state in words. step: { name, state: 'ok' | 'part' | 'bad' | 'none', detail }. */
  steps(steps) {
    const ol = el('ol', 'steps');
    for (const s of steps) {
      const li = el('li', `step ${s.state}`);
      const text = tidy(s.detail || '');
      const detail = el('span', 'detail', text);
      // a long detail (the text of an error) keeps to four lines; the whole of it is in the hint
      if (text.length > 70) detail.title = text;
      li.append(el('span', 'dot'), el('span', 'name', s.name), detail);
      ol.append(li);
    }
    return ol;
  },

  /** Tabs. items: [{ id, title }]; onPick(id). Returns the bar with pick(id) and count(id, n, bad). */
  tabs(items, onPick) {
    const bar = el('div', 'tabs');
    const counts = {};
    for (const it of items) {
      const b = el('button', '', it.title);
      b.type = 'button'; b.dataset.tab = it.id;
      counts[it.id] = el('span', 'count');
      b.append(counts[it.id]);
      b.onclick = () => pick(it.id);
      bar.append(b);
    }
    function pick(id) { for (const b of bar.children) b.classList.toggle('on', b.dataset.tab === id); if (onPick) onPick(id); }
    return Object.assign(bar, { pick, count: (id, n, bad) => { counts[id].textContent = n ? String(n) : ''; counts[id].className = bad && n ? 'count bad' : 'count'; } });
  },

  /** A labelled control in a row: Kit.field('Ролик', select). */
  field(label, ...controls) { const r = el('div', 'row'); r.append(el('span', 'label', label), ...controls); return r; },

  /** A select of options [{ value, text }]. */
  select(options, o = {}) {
    const s = el('select');
    if (o.label) s.setAttribute('aria-label', o.label);
    const set = (list, keep) => { const was = keep ?? s.value; s.textContent = ''; for (const x of list) { const op = el('option', '', x.text); op.value = x.value; s.append(op); } if (list.some((x) => x.value === was)) s.value = was; };
    set(options);
    if (o.onChange) s.onchange = () => o.onChange(s.value);
    return Object.assign(s, { set });
  },

  /** A search line: onInput(text) a little after the typing stops. */
  search(placeholder, onInput) {
    const i = el('input', 'search');
    i.type = 'search'; i.placeholder = placeholder; i.setAttribute('aria-label', placeholder);
    let timer = 0;
    i.oninput = () => { clearTimeout(timer); timer = setTimeout(() => onInput(i.value.trim()), 180); };
    return i;
  },

  /**
   * Pictures with their names: places, heroes, outfits, faces, frames of shots. item: { image (an address of this
   * program, loaded when it comes into view), title, note, tall (9:16 instead of a square), onClick }. set(items) fills it.
   */
  gallery(items = []) {
    const g = el('div', 'gallery');
    const set = (list) => {
      g.textContent = '';
      for (const it of list) {
        const f = el(it.onClick ? 'button' : 'figure', it.tall ? 'shot tall' : 'shot');
        if (it.onClick) { f.type = 'button'; f.onclick = it.onClick; }
        const pic = el('span', 'pic');
        // a picture that does not come (not drawn yet, the machine busy) leaves the tile with a word, not a blank;
        // the error still reaches the gallery for a screen that says why in its own line
        if (it.image) {
          const img = document.createElement('img'); img.loading = 'lazy'; img.alt = '';
          img.addEventListener('error', () => { pic.classList.add('none'); pic.textContent = it.missing || 'картинки пока нет'; });
          img.src = it.image; pic.append(img);
        } else if (it.missing) { pic.classList.add('none'); pic.textContent = it.missing; }
        f.append(pic, el('span', 'cap', it.title));
        if (it.note) f.append(el('span', 'note', it.note));
        if (it.tip) f.title = it.tip;
        g.append(f);
      }
    };
    set(items);
    return Object.assign(g, { set });
  },

  /**
   * The strip of time: a cell a stretch (a shot, a phrase, a take), as wide as it is long, marks under it, ticks on the
   * edge, a yellow line for now. o.onSeek(t) when it is clicked.
   *   build({ duration, cells: [{ t0, t1, title, text, tip, marks: [{ text, kind: 'e' | 'm', tip }] }], ticks: [{ t, kind: '' | 'note' }] })
   *   setTime(t, follow) -> the index of the cell under t
   */
  strip(o = {}) {
    const wrap = el('div', 'strip-wrap');
    const strip = el('div', 'strip');
    wrap.append(strip);
    let pps = 60, cells = [], on = -1, head = null;
    strip.onclick = (ev) => { if (o.onSeek) o.onSeek((ev.clientX - strip.getBoundingClientRect().left) / pps); };
    function build(d) {
      strip.textContent = '';
      cells = d.cells || [];
      on = -1; head = null;
      if (!d.duration) return;
      const lens = cells.map((c) => c.t1 - c.t0).sort((a, b) => a - b);
      const median = lens.length ? lens[Math.floor(lens.length / 2)] : d.duration;
      const room = wrap.clientWidth || 600;
      pps = Math.min(Math.max(room / d.duration, 58 / Math.max(median, 0.05)), 24000 / d.duration);
      strip.style.width = `${Math.max(room, Math.round(d.duration * pps))}px`;
      cells.forEach((c, i) => {
        const cell = el('div', 'cell');
        cell.dataset.i = String(i);
        cell.style.left = `${c.t0 * pps}px`;
        cell.style.width = `${Math.max(2, (c.t1 - c.t0) * pps)}px`;
        cell.append(el('div', 'n', c.title), el('div', 't', c.text || ''));
        const marks = el('div', 'marks');
        for (const m of c.marks || []) { const s = el('span', m.kind || 'm', m.text); if (m.tip) s.title = m.tip; marks.append(s); }
        cell.append(marks);
        if (c.tip) cell.title = c.tip;
        strip.append(cell);
      });
      for (const t of d.ticks || []) { if (t.t === null || t.t < 0 || t.t > d.duration) continue; const k = el('i', `tick ${t.kind || ''}`.trim()); k.style.left = `${t.t * pps}px`; strip.append(k); }
      head = el('i', 'head-line');
      strip.append(head);
    }
    function setTime(t, follow) {
      let i = -1;
      for (let k = 0; k < cells.length; k++) if (t >= cells[k].t0 - 1e-4) i = k;
      if (head) {
        const x = t * pps;
        head.style.left = `${x}px`;
        if (follow && (x < wrap.scrollLeft + 40 || x > wrap.scrollLeft + wrap.clientWidth - 60)) wrap.scrollLeft = Math.max(0, x - wrap.clientWidth / 3);
      }
      if (i !== on) { for (const c of strip.querySelectorAll('.cell')) c.classList.toggle('on', Number(c.dataset.i) === i); on = i; }
      return i;
    }
    return Object.assign(wrap, { build, setTime });
  },

  /**
   * The player: a video (9:16) or a sound with stepping by frame and by stretch, the time, the speed. Keys while the
   * screen is open: space, the arrows by frame, comma and period by stretch (Shift and an arrow too). The picture
   * (stage) and the buttons (transport) are two elements: a screen may put them in different places.
   *   mark([{ x0, y0, x1, y1, label, kind }])  frames over the picture in shares of the frame; mark() clears them
   *   set({ src, fps, frames, duration, marks: [t0 of each stretch], tag })   what plays; marks are for the «план» steps
   *   seek(t)  pause and go to the frame of t;  time()  seconds now;  frame()  the frame now
   *   o.onTime(t, force)  on every frame while it plays and after every seek
   *   o.kind 'video' | 'audio';  o.stretch  the word on the stretch buttons ('план', 'фраза')
   *   stage  the dark box of the picture: a second picture goes beside the first (the reference)
   */
  player(o = {}) {
    const root = el('div', 'kit-player');
    const audio = o.kind === 'audio';
    const media = document.createElement(audio ? 'audio' : 'video');
    media.preload = 'auto';
    if (!audio) media.playsInline = true;
    const stage = el('div', audio ? 'players sound' : 'players');
    const box = el('div', 'player');
    const tag = el('span', 'tag');
    // the picture with a layer over it for marks (the hero or the zone a finding is about)
    const frame = el('span', 'frame');
    const over = el('span', 'over');
    frame.append(media, over);
    box.append(frame, tag);
    stage.append(box);
    /** frames over the picture, in shares of the frame: [{ x0, y0, x1, y1, label, kind: '' | 'zone' }]; none clears them */
    function mark(list = []) {
      over.textContent = '';
      for (const m of list) {
        const r = el('i', `spot ${m.kind || ''}`.trim());
        const c = (v) => `${Math.min(100, Math.max(0, v * 100))}%`;
        r.style.left = c(m.x0); r.style.top = c(m.y0); r.style.width = `${Math.max(0, Math.min(1, m.x1) - Math.max(0, m.x0)) * 100}%`; r.style.height = `${Math.max(0, Math.min(1, m.y1) - Math.max(0, m.y0)) * 100}%`;
        if (m.label) r.append(el('b', '', m.label));
        over.append(r);
      }
    }
    const S = { fps: 0, frames: 0, duration: 0, marks: [] };
    const dur = () => S.duration || media.duration || 0;
    const frameOf = (t) => (S.fps ? Math.min(Math.max(0, (S.frames || Math.round(dur() * S.fps)) - 1), Math.floor(t * S.fps + 1e-4)) : 0);
    const at = (t) => { let k = -1; for (let i = 0; i < S.marks.length; i++) if (t >= S.marks[i] - 1e-4) k = i; return k; };
    const word = o.stretch || 'план';
    const time = el('span', 'time');
    const speed = Kit.select([{ value: '0.25', text: '0,25×' }, { value: '0.5', text: '0,5×' }, { value: '1', text: '1×' }], { label: 'Скорость', onChange: (v) => { media.playbackRate = Number(v); if (o.onRate) o.onRate(Number(v)); } });
    speed.value = '1';
    const b = {
      prevMark: Kit.button(`‹‹ ${word}`, { title: `К началу: ${word} (запятая)`, onClick: () => { const i = at(media.currentTime); if (i < 0) return seek(0); seek(media.currentTime - S.marks[i] > 0.3 || i === 0 ? S.marks[i] : S.marks[i - 1]); } }),
      prev: Kit.button('‹ кадр', { title: 'Кадр назад (стрелка влево)', onClick: () => seek((frameOf(media.currentTime) - 1 + 0.5) / S.fps) }),
      play: Kit.button('Пуск', { kind: 'primary', title: 'Пробел', onClick: () => { if (media.paused) return media.play(); media.pause(); } }),
      next: Kit.button('кадр ›', { title: 'Кадр вперёд (стрелка вправо)', onClick: () => seek((frameOf(media.currentTime) + 1 + 0.5) / S.fps) }),
      nextMark: Kit.button(`${word} ››`, { title: `Дальше: ${word} (точка)`, onClick: () => { const i = at(media.currentTime); if (i + 1 < S.marks.length) seek(S.marks[i + 1]); } }),
    };
    const extra = el('span', 'extra');
    const transport = el('div', 'transport mt10');
    // two rows: the steps, then the time with the speed and what a screen adds (extra)
    transport.append(b.prevMark, b.prev, b.play, b.next, b.nextMark, el('span', 'break'), time, el('span', 'spacer'), speed, extra);
    root.append(stage, transport);
    let raf = 0;

    function paint(force) {
      const t = media.currentTime || 0;
      time.textContent = '';
      time.append(el('b', '', tc(t)), ` из ${tc(dur())}${S.fps ? ` · кадр ${frameOf(t) + 1} из ${S.frames || Math.round(dur() * S.fps)}` : ''}${o.timeNote ? o.timeNote(t) : ''}`);
      b.play.textContent = media.paused ? 'Пуск' : 'Пауза';
      if (o.onTime) o.onTime(t, !!force);
    }
    function loop() { paint(false); raf = media.paused ? 0 : requestAnimationFrame(loop); }
    function seek(t) {
      if (!media.getAttribute('src')) return;
      media.pause();
      const c = Math.min(Math.max(0, t), Math.max(0, dur() - 1e-3));
      // the middle of the frame: a time on a frame's edge may show the frame before it
      media.currentTime = S.fps ? (frameOf(c) + 0.5) / S.fps : c;
      if (o.onSeek) o.onSeek(media.currentTime);
      paint(true);
    }
    function set(d) {
      Object.assign(S, { fps: d.fps || 0, frames: d.frames || 0, duration: d.duration || 0, marks: d.marks || [] });
      tag.textContent = d.tag || '';
      b.prev.hidden = b.next.hidden = !S.fps;
      b.prevMark.hidden = b.nextMark.hidden = !S.marks.length;
      media.pause();
      if (d.src) media.src = d.src; else media.removeAttribute('src');
      media.playbackRate = Number(speed.value);
      paint(true);
    }
    media.addEventListener('loadedmetadata', () => { if (o.onReady) o.onReady(); paint(true); });
    media.addEventListener('play', () => { mark(); if (o.onPlay) o.onPlay(); if (!raf) raf = requestAnimationFrame(loop); });
    media.addEventListener('pause', () => { if (o.onPause) o.onPause(); paint(false); });
    media.addEventListener('seeked', () => paint(false));
    media.addEventListener('ended', () => paint(false));
    media.addEventListener('error', () => { if (media.getAttribute('src') && o.onError) o.onError(); });
    document.addEventListener('keydown', (ev) => {
      if (!transport.offsetParent || !media.getAttribute('src') || ev.metaKey || ev.ctrlKey || ev.altKey) return;
      const k = ev.target.tagName;
      if (k === 'INPUT' || k === 'TEXTAREA' || k === 'SELECT') return;
      if (ev.key === ' ' && k !== 'BUTTON') { ev.preventDefault(); b.play.click(); }
      else if (ev.key === 'ArrowLeft') { ev.preventDefault(); (ev.shiftKey ? b.prevMark : b.prev).click(); }
      else if (ev.key === 'ArrowRight') { ev.preventDefault(); (ev.shiftKey ? b.nextMark : b.next).click(); }
      else if (ev.key === ',' || ev.key === 'б') { ev.preventDefault(); b.prevMark.click(); }
      else if (ev.key === '.' || ev.key === 'ю') { ev.preventDefault(); b.nextMark.click(); }
    });
    return Object.assign(root, { media, stage, transport, extra, mark, set, seek, paint, time: () => media.currentTime || 0, frame: () => frameOf(media.currentTime || 0), frameOf, duration: dur, rate: () => Number(speed.value), stop: () => media.pause() });
  },
};
