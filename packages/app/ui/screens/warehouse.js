// The Warehouse screen (docs/APP.md, step 8): what an episode can be made of. Sections by kind, a search across all of
// them, each thing with its picture and the name a plan uses, and the check of the chosen video against the library.
'use strict';
Sancho.screen({
  id: 'warehouse',
  async load(root, arg) {
    root.textContent = '';
    const error = Kit.error();
    const verdict = Kit.verdict('', '');
    verdict.hidden = true;
    const findings = Kit.rows();
    const gallery = Kit.gallery();
    const list = Kit.rows();
    const nothing = Kit.empty('Ничего не найдено.', 'Попробуй другое слово: имя героя, место, эмоцию по-русски или по-английски.');
    nothing.hidden = true;
    let sections = [], kind = remember('warehouse-kind') || 'place';
    const PICTURES = ['place', 'hero', 'outfit', 'face', 'pose'];

    function show() {
      const s = sections.find((x) => x.kind === kind) || sections.find((x) => x.count) || sections[0];
      if (!s) return;
      const pictures = PICTURES.includes(s.kind);
      gallery.hidden = !pictures || !s.count;
      list.hidden = pictures || !s.count;
      nothing.hidden = !!s.count;
      // the name under a picture is what a plan writes: copy it by a click
      const copy = (it) => async () => { try { await navigator.clipboard.writeText(it.id); verdict.set('ok', `Скопировано: ${it.id}`); } catch { verdict.set('', it.id); } };
      if (pictures) gallery.set(s.items.map((it) => ({ image: it.image, title: it.title, note: `${it.id} · ${it.note}`, tall: s.kind !== 'face', tip: 'Нажми, чтобы скопировать имя для плана', onClick: copy(it) })));
      else list.set(s.items.map((it) => ({ state: '', name: it.title, sub: it.id !== it.title ? it.id : '', detail: it.note, onClick: copy(it) })));
    }

    // a picture that cannot be drawn now (the machine is busy with a build: one heavy task at a time) leaves its tile
    // empty instead of a broken image, and the screen says why once
    gallery.addEventListener('error', (e) => {
      if (!e.target || e.target.tagName !== 'IMG') return;
      e.target.remove();
      verdict.set('', 'Часть картинок ещё не нарисована: машина занята сборкой или другой тяжёлой задачей. Они появятся, когда она закончится: открой раздел снова.');
    }, true);

    const tabs = Kit.tabs([
      { id: 'place', title: 'Места' }, { id: 'hero', title: 'Герои' }, { id: 'outfit', title: 'Образы' }, { id: 'face', title: 'Лица' }, { id: 'pose', title: 'Позы' },
      { id: 'action', title: 'Действия' }, { id: 'effect', title: 'Эффекты' }, { id: 'sound', title: 'Звуки' }, { id: 'music', title: 'Музыка' }, { id: 'look', title: 'Виды' },
    ], (id) => { kind = id; remember('warehouse-kind', id); show(); });

    async function refresh(query) {
      const w = await studio(`warehouse/list?q=${encodeURIComponent(query || '')}`);
      sections = w.sections;
      head.setSub(`библиотека ${w.library} · ${plural(w.total, 'вещь', 'вещи', 'вещей')}${query ? ` · найдено ${plural(sections.reduce((n, s) => n + s.count, 0), 'вещь', 'вещи', 'вещей')}` : ''}`);
      for (const s of sections) tabs.count(s.kind, s.count, false);
      // a search opens the first section that has something
      if (query && !(sections.find((x) => x.kind === kind) || {}).count) kind = (sections.find((x) => x.count) || sections[0]).kind;
      tabs.pick(kind);
    }

    const search = Kit.search('Найти: бабушка, кухня, fear, крик', async (text) => { try { showError(error, null); await refresh(text); } catch (e) { showError(error, e); } });
    const check = Kit.button(arg.id ? `Проверить ролик ${arg.id}` : 'Проверить ролик', {
      kind: 'primary', error, title: 'Чего этому ролику не хватает на складе: герои, наряды, лица, позы, предметы',
      onClick: async () => {
        if (!arg.id) { verdict.set('', 'Ролик не выбран: выбери его на экране «Ролики», тогда склад проверит его план.'); return; }
        verdict.set('run', `Проверяю план ролика ${arg.id} кадр за кадром`);
        findings.set([]);
        const r = await studio(`warehouse/check?id=${encodeURIComponent(arg.id)}`);
        if (!r.missing.length) verdict.set('ok', `Ролику ${r.id} всего хватает: ${plural(r.shots, 'план', 'плана', 'планов')}, ${plural(r.frames, 'кадр', 'кадра', 'кадров')} проверено`);
        else verdict.set('bad', `Ролику ${r.id} не хватает: ${plural(r.missing.length, 'вещь', 'вещи', 'вещей')}. Сборка выпуска на этом остановится.`);
        findings.set(r.missing.map((m) => ({ state: 'bad', name: m.what, detail: `планы ${m.shots.join(', ')}` })));
      },
    });
    const head = Kit.head('Склад', 'читаю библиотеку', [check]);
    root.append(head, error, verdict, findings, Kit.field('Поиск', search), tabs, gallery, list, nothing);
    try { await refresh(''); } catch (e) { showError(error, e); head.setSub('библиотека не читается'); }
  },
  leave() { /* nothing runs after the screen is left */ },
});
