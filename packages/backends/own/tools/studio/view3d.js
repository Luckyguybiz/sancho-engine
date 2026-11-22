// Трёхмерный вид студии: риг героя и место. Рисует класс World движка (packages/render/src/browser/world.ts, тот же код,
// что рисует кадры ролика); состояние мгновения (поза, лицо, место, предметы) ставит ядро на сервере (evaluate). Здесь
// только камера по кругу, подписи суставов по точкам вращения тела (blocky-player.ts) и раскраска частей.
import * as THREE from 'three';
import { World } from '@sancho/render/browser/world.ts';
import { PLAYER_PIVOT, PLAYER_SIZE } from '@sancho/assets/blocky-player.ts';
import { api, el, add, num } from './app.js';

const W = 1216, H = 684;
let shared = null;
/** один World на страницу: WebGPU-устройство и загруженные места живут между экранами */
async function world() {
  if (shared) return shared;
  if (!navigator.gpu) throw new Error('WebGPU недоступен в этом браузере: трёхмерный вид рисует движок через WebGPU');
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const w = new World(canvas, { width: W, height: H, library: '/lib' });
  await w.init();
  shared = { w, canvas };
  return shared;
}

// ---------------------------------------------------------------- камера по кругу
/** CFrame камеры (как в ядре: строки матрицы, взгляд по -Z) из точки глаза и цели */
function lookAt(eye, target) {
  const f = norm(sub(target, eye)), r = norm([-f[2], 0, f[0]]), u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
  return [eye[0], eye[1], eye[2], r[0], u[0], -f[0], r[1], u[1], -f[1], r[2], u[2], -f[2]];
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const norm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
const pt = (cf, v) => [cf[0] + cf[3] * v[0] + cf[4] * v[1] + cf[5] * v[2], cf[1] + cf[6] * v[0] + cf[7] * v[1] + cf[8] * v[2], cf[2] + cf[9] * v[0] + cf[10] * v[1] + cf[11] * v[2]];

function orbitView(host, state, orbit, overlay) {
  const { w, canvas } = shared;
  const view = el('div', 'view3d');
  const marks = el('div');
  add(view, canvas, marks);
  host.appendChild(view);
  let busy = false, again = false;
  async function draw() {
    if (busy) { again = true; return; }
    busy = true;
    try {
      const o = orbit;
      const eye = [o.target[0] + o.dist * Math.cos(o.pitch) * Math.sin(o.yaw), o.target[1] + o.dist * Math.sin(o.pitch), o.target[2] + o.dist * Math.cos(o.pitch) * Math.cos(o.yaw)];
      const s = { ...state.current, camera: { ...state.current.camera, cf: lookAt(eye, o.target), fovY: o.fov, target: o.target } };
      await w.setState(s);
      overlay?.before?.(w);
      w.present();
      marks.replaceChildren(...(overlay?.marks?.(s, w) ?? []));
    } finally { busy = false; if (again) { again = false; draw(); } }
  }
  let drag = null;
  view.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, yaw: orbit.yaw, pitch: orbit.pitch }; view.setPointerCapture(e.pointerId); view.style.cursor = 'grabbing'; });
  view.addEventListener('pointermove', (e) => { if (!drag) return; orbit.yaw = drag.yaw - (e.clientX - drag.x) * 0.008; orbit.pitch = Math.max(-0.2, Math.min(1.45, drag.pitch + (e.clientY - drag.y) * 0.006)); draw(); });
  view.addEventListener('pointerup', () => { drag = null; view.style.cursor = ''; });
  view.addEventListener('wheel', (e) => { e.preventDefault(); orbit.dist = Math.max(orbit.min ?? 3, Math.min(orbit.max ?? 400, orbit.dist * (e.deltaY > 0 ? 1.1 : 0.9))); draw(); }, { passive: false });
  return { view, draw };
}

/** экранная точка мира в пикселях вида, или null за камерой */
function screen(w, p) {
  const v = new THREE.Vector3(p[0], p[1], p[2]).project(w.camera);
  if (v.z > 1) return null;
  return [(v.x + 1) / 2 * W, (1 - v.y) / 2 * H];
}

// ---------------------------------------------------------------- риг
const PART_COLORS = { Head: '#f2c14e', Torso: '#5b8def', 'Right Arm': '#e5534b', 'Left Arm': '#46b37b', 'Right Leg': '#b072d6', 'Left Leg': '#3fb8c4' };
const FORE_COLORS = { 'Right Arm': '#a8332d', 'Left Arm': '#2a7a52', 'Right Leg': '#7a4a99', 'Left Leg': '#2a7d86' };
const PART_NAMES = { Head: 'голова (Head)', Torso: 'тело (Torso)', 'Right Arm': 'правая рука (Right Arm)', 'Left Arm': 'левая рука (Left Arm)', 'Right Leg': 'правая нога (Right Leg)', 'Left Leg': 'левая нога (Left Leg)' };
/** суставы: имя в позе библиотеки, сустав рига (Motor6D), где он на теле */
const JOINTS = [
  { key: 'neck', motor: 'Neck', ru: 'шея', at: (p, k) => pt(p.Torso, PLAYER_PIVOT.Head.map((v) => v * k)) },
  { key: 'torso', motor: 'корпус у пояса', ru: 'корпус', at: (p, k) => pt(p.Torso, [0, -PLAYER_SIZE.Torso[1] / 2 * k, 0]) },
  { key: 'rshoulder', motor: 'Right Shoulder', ru: 'правое плечо', at: (p, k) => pt(p.Torso, PLAYER_PIVOT['Right Arm'].map((v) => v * k)) },
  { key: 'lshoulder', motor: 'Left Shoulder', ru: 'левое плечо', at: (p, k) => pt(p.Torso, PLAYER_PIVOT['Left Arm'].map((v) => v * k)) },
  { key: 'relbow', motor: 'сгиб Right Arm', ru: 'правый локоть', at: (p) => p['Right Arm'].slice(0, 3) },
  { key: 'lelbow', motor: 'сгиб Left Arm', ru: 'левый локоть', at: (p) => p['Left Arm'].slice(0, 3) },
  { key: 'rhip', motor: 'Right Hip', ru: 'правое бедро', at: (p, k) => pt(p.Torso, PLAYER_PIVOT['Right Leg'].map((v) => v * k)) },
  { key: 'lhip', motor: 'Left Hip', ru: 'левое бедро', at: (p, k) => pt(p.Torso, PLAYER_PIVOT['Left Leg'].map((v) => v * k)) },
  { key: 'rknee', motor: 'сгиб Right Leg', ru: 'правое колено', at: (p) => p['Right Leg'].slice(0, 3) },
  { key: 'lknee', motor: 'сгиб Left Leg', ru: 'левое колено', at: (p) => p['Left Leg'].slice(0, 3) },
];

export async function rigScreen(main, hero, q) {
  const s = await api('/api/series');
  const pose = q.get('pose') || 'stand_neutral', face = q.get('face') || 'calm', pose2 = q.get('pose2') || '', face2 = q.get('face2') || '';
  const v = await api(`/api/rig?hero=${encodeURIComponent(hero)}&pose=${encodeURIComponent(pose)}&face=${encodeURIComponent(face)}${pose2 ? `&pose2=${encodeURIComponent(pose2)}&face2=${encodeURIComponent(face2)}` : ''}`);
  await world();
  const box = el('div');
  add(box, el('h1', null, `Риг · ${v.hero}`), el('p', 'sub', `Скин ${v.role}: шесть коробок игрока на суставах рига R6, руки и ноги с локтями и коленями (ADR 0012). Позы и лица из библиотеки мира, позу ставит ядро движка, рисует World движка. Вращение мышью, колесо приближает.`));
  const row = el('div', 'row');
  const left = el('div');
  const side = el('div', 'col side');
  add(row, left, side); add(box, row);
  main.replaceChildren(box);
  const showParts = q.get('parts') === '1', showJoints = q.get('joints') !== '0';
  const role = v.role;
  // раскраска частей: материалы частей героя заменяются ровным цветом, второй слой скина прячется
  const saved = new Map();
  const before = (w) => {
    w.scene.traverse((o) => {
      if (!o.isMesh || !o.name.startsWith(role + '.')) return;
      const rest = o.name.slice(role.length + 1), base = rest.replace(/\.(fore|over).*$/, '');
      if (!showParts) { if (saved.has(o)) { o.material = saved.get(o).m; o.visible = saved.get(o).v; saved.delete(o); } return; }
      if (!saved.has(o)) saved.set(o, { m: o.material, v: o.visible });
      if (/\.over$/.test(rest)) { o.visible = false; return; }
      const fore = /\.fore/.test(rest), color = fore ? FORE_COLORS[base] : PART_COLORS[base];
      if (!color) return;
      o.material = new THREE.MeshStandardNodeMaterial({ color, roughness: 0.9, metalness: 0 });
    });
  };
  // подписи суставов столбцами по сторонам тела, с выноской от точки: строки не налезают друг на друга
  const marks = (st, w) => {
    if (!showJoints) return [];
    const out = [], svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', W); svg.setAttribute('height', H); svg.style.position = 'absolute'; svg.style.left = '0'; svg.style.top = '0'; svg.style.pointerEvents = 'none';
    out.push(svg);
    const many = st.actors.length > 1;
    for (const [k, a] of st.actors.entries()) {
      if (!a.visible || !a.parts) continue;
      const pts = JOINTS.map((j) => ({ j, p: screen(w, j.at(a.parts, a.scale)) })).filter((x) => x.p);
      if (!pts.length) continue;
      const minX = Math.min(...pts.map((x) => x.p[0])) - 50, maxX = Math.max(...pts.map((x) => x.p[0])) + 50;
      // правая сторона героя, стоящего к нам лицом, на экране слева; двое рядом: первый подписан слева, второй справа
      const sides = { left: [], right: [] };
      for (const x of pts) sides[(many ? k === 0 : x.j.key.startsWith('r') || x.j.key === 'neck') ? 'left' : 'right'].push(x);
      for (const [side, list] of Object.entries(sides)) {
        list.sort((p, q) => p.p[1] - q.p[1]);
        let last = -1e9;
        for (const x of list) {
          const y = Math.max(x.p[1], last + 26); last = y;
          // столбец не уходит за край вида: подписи шириной до 290 точек
          const colX = side === 'left' ? Math.max(minX, 290) : Math.min(maxX, W - 290);
          const dot = el('div', 'dot'); dot.style.left = x.p[0] + 'px'; dot.style.top = x.p[1] + 'px';
          const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
          line.setAttribute('points', `${x.p[0]},${x.p[1]} ${colX + (side === 'left' ? 14 : -14)},${y} ${colX},${y}`);
          line.setAttribute('fill', 'none'); line.setAttribute('stroke', 'rgba(255,255,255,0.85)'); line.setAttribute('stroke-width', '1.5');
          svg.appendChild(line);
          const lbl = el('div', 'lbl', `${x.j.ru} · ${x.j.key}${x.j.motor.startsWith('сгиб') || x.j.motor.startsWith('корпус') ? '' : ' · ' + x.j.motor}`);
          lbl.style.top = y + 'px';
          if (side === 'left') { lbl.style.right = (W - colX) + 'px'; lbl.style.transform = 'translate(0, -50%)'; } else { lbl.style.left = colX + 'px'; lbl.style.transform = 'translate(0, -50%)'; }
          out.push(dot, lbl);
        }
      }
    }
    return out;
  };
  const two = v.shown.length > 1;
  const orbit = { yaw: Number(q.get('yaw') ?? (two ? 0.18 : 0.42)), pitch: Number(q.get('pitch') ?? 0.1), dist: Number(q.get('dist') ?? (two ? 12 : 10)), fov: 40, target: [0, 2.7, 0], min: 4, max: 40 };
  const { view, draw } = orbitView(left, { current: v.state }, orbit, { before, marks });
  add(view, el('div', 'note', `${v.hero} · ${v.shown.map((x) => `поза ${x.pose}, лицо ${x.face}`).join(' | ')}${showParts ? ' · части цветом' : ''}`));
  await draw();

  // управление: герой, поза, лицо, вторая поза, отображение
  const cur = { pose: v.shown[0].pose, face: v.shown[0].face, pose2: v.shown[1]?.pose ?? '', face2: v.shown[1]?.face ?? '', parts: showParts ? '1' : '0', joints: showJoints ? '1' : '0' };
  const go = (o) => { const p = new URLSearchParams(Object.entries({ ...cur, ...o }).filter(([k, x]) => k !== 'hero' && x !== '')); location.hash = `#/rig/${encodeURIComponent(o.hero ?? v.hero)}?${p}`; };
  const sel = (items, value, key, label = (x) => x, empty) => {
    const e = el('select'); e.style.maxWidth = '300px';
    if (empty) { const o = el('option', null, empty); o.value = ''; e.appendChild(o); }
    for (const it of items) { const id = typeof it === 'string' ? it : it.id; const o = el('option', null, label(it)); o.value = id; o.selected = id === value; e.appendChild(o); }
    e.addEventListener('change', () => go({ [key]: e.value }));
    return e;
  };
  const poseLabel = (p) => `${p.id}${p.use ? ' · ' + p.use : ''}`;
  const chk = (label, on, key) => { const l = el('label', 'chk'); const c = el('input'); c.type = 'checkbox'; c.checked = on; c.addEventListener('change', () => go({ [key]: c.checked ? '1' : '0' })); add(l, c, el('span', null, label)); return l; };
  const ctl = el('div', 'kv'); ctl.style.gap = '5px 10px'; ctl.style.alignItems = 'center';
  add(ctl, el('span', null, 'герой'), sel(s.heroes.map((h) => h.name), v.hero, 'hero'),
    el('span', null, 'поза'), sel(v.poses, cur.pose, 'pose', poseLabel), el('span', null, 'лицо'), sel(v.faces, cur.face, 'face'),
    el('span', null, 'вторая поза'), sel(v.poses, cur.pose2, 'pose2', poseLabel, 'нет'), el('span', null, 'её лицо'), sel(v.faces, cur.face2, 'face2', undefined, 'как у первой'));
  const toggles = el('div', 'row'); add(toggles, chk('части цветом', showParts, 'parts'), chk('суставы', showJoints, 'joints'));
  add(side, ctl, toggles);
  for (const x of v.shown) add(side, el('div', 'muted', `${x.pose}: ${x.data.use ?? ''} · ${x.source}`));
  const t = el('table'), tb = el('tbody');
  const thr = el('tr'); for (const c of ['Сустав', 'Ключ позы', ...v.shown.map((x) => x.pose)]) add(thr, el('th', null, c));
  add(t, add(el('thead'), thr));
  const cell = (val) => (Array.isArray(val) ? el('td', 'mono', val.map((x) => num(x, 0)).join('  ')) : typeof val === 'number' ? el('td', 'mono', `сгиб ${num(val, 0)}`) : el('td', 'mono faint', '0'));
  for (const j of JOINTS) {
    const tr = el('tr');
    add(tr, el('td', null, j.ru), el('td', 'mono', j.key), ...v.shown.map((x) => cell(x.data[j.key])));
    add(tb, tr);
  }
  add(t, tb); add(side, t);
  for (const x of v.shown) if (x.data.drop !== undefined) add(side, el('div', 'muted', `${x.pose}: drop ${num(x.data.drop, 2)}, тело опущено (яма, стул, колени).`));
  add(side, el('div', 'faint', 'Углы в градусах по осям x y z, как их пишет поза библиотеки; на виде рядом с ключом стоит имя сустава рига (Motor6D). Локоть и колено это сгиб в середине руки и ноги. 0: сустав в позе не задан.'));
  if (showParts) {
    const leg = el('div', 'legend');
    for (const [p, c] of Object.entries(PART_COLORS)) { const sp = el('span'); const sw = el('span', 'swatch'); sw.style.background = c; add(sp, sw, el('span', null, PART_NAMES[p])); add(leg, sp); }
    add(side, el('h2', null, 'Части'), leg, el('div', 'faint', 'Тёмный оттенок: ниже локтя и колена.'));
  }
}

// ---------------------------------------------------------------- место
export async function worldScreen(main, place, q, episode) {
  const s = await api('/api/series');
  const v = await api(`/api/world?id=${encodeURIComponent(episode)}&place=${encodeURIComponent(place)}`);
  const box = el('div');
  add(box, el('h1', null, `Мир · ${v.id}`), el('p', 'sub', `${v.note} · ${v.file}${v.zone ? ` · ${v.zone.parts} частей в библиотеке` : ' · места нет в библиотеке'}`));
  const tabs = el('div', 'row');
  for (const p of s.places) { const a = el('a', 'btn' + (p.id === v.id ? ' on' : ''), p.id); a.href = `#/world/${p.id}`; add(tabs, a); }
  add(box, tabs);
  const row = el('div', 'row'); row.style.marginTop = '10px';
  const left = el('div'), side = el('div', 'col side');
  add(row, left, side); add(box, row);
  main.replaceChildren(box);
  if (v.first && v.zone) {
    await world();
    add(left, el('div', 'muted', `Трёхмерный вид: место в начале плана ${v.first.n} акта ${v.first.act} эпизода ${episode} (актёры ${v.first.actors.join(', ')}, ${v.first.props} предметов плана). Рисует World движка; вращение мышью, колесо приближает.${v.first.wear ? ' Надетые вещи (клыки, плащ) в этом виде не показаны: их надевает render-blocky.' : ''}`));
    const c = v.zone.center, b = v.zone.bounds;
    const span = Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2]);
    const tgt = q.get('target') ? q.get('target').split(',').map(Number) : [c[0], 4, c[2]];
    const orbit = { yaw: Number(q.get('yaw') ?? 0.7), pitch: Number(q.get('pitch') ?? 0.42), dist: Number(q.get('dist') ?? span * 0.42), fov: 50, target: tgt, min: 5, max: span * 1.5 };
    const { draw } = orbitView(left, { current: v.first.state }, orbit, null);
    await draw();
  } else add(left, el('div', 'empty', v.zone ? `В эпизоде ${episode} нет плана в этом месте: трёхмерный вид строится по плану.` : 'Места нет в библиотеке мира: соберите её.'));
  add(side, el('h2', null, 'Листы обхода'));
  if (!v.tours.length) add(side, el('div', 'empty', 'Листа обхода нет (make-tour.mjs эпизода).'));
  for (const t of v.tours) { const img = el('img'); img.src = t; img.style.width = '100%'; img.style.border = '1px solid var(--line)'; img.alt = 'лист обхода'; add(side, img, el('div', 'faint', t.replace(/^\/proj\//, ''))); }
  add(side, el('h2', null, `Предметы места · ${v.own.length}`), el('div', 'mono muted', v.own.join(', ') || 'нет своих предметов'));
  add(side, el('h2', null, `Предметы в планах эпизода · ${v.used.length}`));
  add(side, el('div', 'mono muted', v.used.slice(0, 40).map((u) => `${u.kind} ${u.shots}`).join(' · ') || 'планов в этом месте нет'));
  add(side, el('div', 'faint', `Описание места: ${v.buildSteps} шагов постройки, ${v.lights} источников света.`));
  const imgs = [...side.querySelectorAll('img')];
  await Promise.all(imgs.map((img) => (img.complete ? null : new Promise((r) => { img.onload = r; img.onerror = r; }))));
}
