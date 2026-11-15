// The frame of the window: the ten steps of a video on the left (docs/APP.md), the address of the open screen after #,
// the video the steps work on, and the registry screens join by Sancho.screen({ id, load, leave }). A step whose screen
// is not built yet says so plainly: nothing here pretends to work.
'use strict';

/** The path of a video, in order. video: the step works on the chosen video; owner: who builds the screen. */
const STEPS = [
  { id: 'videos', title: 'Ролики' },
  { id: 'script', title: 'Сценарий', video: true, owner: 'app' },
  { id: 'voice', title: 'Голос', video: true, owner: 'media' },
  { id: 'plan', title: 'План', video: true, owner: 'app' },
  { id: 'build', title: 'Сборка', video: true },
  { id: 'watch', title: 'Просмотр', video: true },
  { id: 'publish', title: 'Выкладка' },
  { id: 'warehouse', title: 'Склад', owner: 'render' },
  { id: 'samples', title: 'Образцы', owner: 'media' },
  { id: 'system', title: 'Система' },
];
/** the screens of the «Система» step */
const SYSTEM = ['selftest', 'resources', 'workspace', 'keys'];

const loaders = {}; // screen -> what to do when it opens (given the address's parameters)
const leavers = {}; // screen -> what to stop when it closes
let current = null;
let status = null;  // the shell's status: the working folder, the last self-test

const Sancho = {
  /**
   * A screen joins the window. load(root, arg) runs every time the screen opens: root is the screen's own <section>,
   * arg the parameters of the address (arg.id is the chosen video on the steps of a video). leave() stops what runs.
   */
  screen(def) {
    if (!STEPS.some((s) => s.id === def.id)) throw new Error(`экран ${def.id}: такого шага нет в docs/APP.md`);
    const root = section(def.id);
    loaders[def.id] = (arg) => def.load(root, arg);
    if (def.leave) leavers[def.id] = def.leave;
  },
  /** the video the steps work on (a pipeline id), or null */
  video: () => remember('video.id'),
  setVideo(id) { if (id) remember('video.id', id); paintVideo(); },
  go,
};

function section(id) {
  let s = $(id);
  if (!s) { s = el('section', 'view'); s.id = id; s.hidden = true; document.querySelector('main').append(s); }
  // a step of a check finds a part of one screen by it: [data-screen="warehouse"] .tabs button
  s.dataset.screen = id;
  return s;
}

function paintVideo() {
  const id = Sancho.video();
  const box = $('rail-video');
  box.hidden = !id;
  if (id) { box.textContent = ''; box.append(el('span', 'k', 'Ролик'), el('span', 'v', id.split('/').pop())); box.title = id; }
}

function go(id, arg) {
  const qs = arg && Object.keys(arg).length ? '?' + new URLSearchParams(arg).toString() : '';
  if (location.hash === `#${id}${qs}`) route(); else location.hash = `#${id}${qs}`;
}

/** a step whose screen has not joined: say so, and who builds it */
function notBuilt(step) {
  const root = section(step.id);
  root.textContent = '';
  root.append(Kit.head(step.title, ''), Kit.empty(`Экран «${step.title}» ещё не собран.`, 'Этот шаг пока делается вне программы. Экран появится здесь, когда его операции будут готовы.', [Kit.button('К роликам', { kind: 'primary', onClick: () => go('videos') })]));
}

function show(id, arg = {}) {
  if (current && current !== id && leavers[current]) leavers[current]();
  current = id;
  const sys = SYSTEM.includes(id);
  const step = STEPS.find((s) => s.id === (sys ? 'system' : id));
  if (step && step.video) { if (arg.id) Sancho.setVideo(arg.id); else if (Sancho.video()) arg = { ...arg, id: Sancho.video() }; }
  if (!loaders[id] && step && !sys) notBuilt(step);
  for (const v of document.querySelectorAll('.view')) { v.hidden = v.id !== id; v.dataset.screen = v.id; }
  $('system-tabs').hidden = !sys;
  if (sys) remember('system.tab', id);
  for (const b of $('steps').children) b.classList.toggle('on', b.dataset.view === (sys ? 'system' : id));
  for (const b of $('system-tabs').children) b.classList.toggle('on', b.dataset.view === id);
  if (loaders[id]) Promise.resolve().then(() => loaders[id](arg)).catch((e) => console.error(e));
}

function route() {
  if (!status || !status.workspace) return;
  const [name, qs] = location.hash.slice(1).split('?');
  let id = name === 'system' ? remember('system.tab') || 'selftest' : name;
  if (!STEPS.some((s) => s.id === id) && !SYSTEM.includes(id)) id = 'videos';
  show(id, Object.fromEntries(new URLSearchParams(qs || '')));
}

// the menu of steps, in the order of the work
for (const s of STEPS) {
  if (s.id === 'system') $('steps').append(el('span', 'gap'));
  const b = el('button', '', s.title);
  b.type = 'button'; b.dataset.view = s.id;
  b.onclick = () => go(s.id);
  $('steps').append(b);
}
for (const b of $('system-tabs').children) b.onclick = () => go(b.dataset.view);
window.addEventListener('hashchange', route);
paintVideo();

/** the screens other packages' owners added (ui/screens/*.js): each registers itself with Sancho.screen */
async function loadScreens() {
  const r = await studio('screens').catch(() => ({ scripts: [] }));
  for (const f of r.scripts) {
    await new Promise((done) => {
      const s = document.createElement('script');
      s.src = `screens/${f}`;
      s.onload = done;
      s.onerror = () => { console.error(`экран ${f} не загрузился`); done(); };
      document.body.append(s);
    });
  }
}
