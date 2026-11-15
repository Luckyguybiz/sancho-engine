// «Образцы»: the reference video of the format, its numbers by length, the corridors ours are judged by, what it was
// measured with, and «Пересчитать». The table comes from @sancho/media (/api/app/samples/state); the page decides nothing.
'use strict';
Sancho.screen({
  id: 'samples',
  timer: 0,
  async load(root) {
    const self = this;
    self.leave();
    root.textContent = '';
    const error = Kit.error();
    const verdict = Kit.verdict('', '');
    const body = el('div');
    const measure = Kit.button('Пересчитать', { kind: 'primary', error, title: 'Измерить образец заново нынешним измерителем: несколько проходов по ролику, около получаса', onClick: async () => {
      await studio('samples/measure', { method: 'POST', body: {} });
      await refresh();
    } });
    const head = Kit.head('Образцы', '', [measure]);
    root.append(head, error, verdict, body);
    const fmt = (v, key) => (v === null || v === undefined ? '' : /share/.test(key) ? `${num(v * 100, 0)}%` : /cuts_10s|shots/.test(key) ? String(v) : num(v, 2));

    async function refresh() {
      const s = await studio('samples/state');
      head.setSub(`${s.reference.id}${s.reference.dur ? ` · ${num(s.reference.dur, 1)} с` : ''}${s.reference.file ? '' : ' · ролика нет в библиотеке'}`);
      measure.disabled = !!s.running;
      if (s.running) verdict.set('run', s.running.wait ? `Пересчёт ждёт: ${s.running.wait}` : s.running.total ? `Пересчёт: отрезок ${s.running.n} из ${s.running.total} готов (${s.running.label})` : `Пересчёт: ${s.running.label}`);
      else if (s.last && s.last.error) verdict.set('bad', `Пересчёт не прошёл: ${s.last.error}`);
      else if (!s.measured) verdict.set('', 'Таблица ещё не измерена. Нажми «Пересчитать».');
      else if (!s.fresh) verdict.set('bad', `Измеритель изменился после замера (${s.measurer.sha256} в таблице, ${s.measurerNow} сейчас): числа устарели, пересчитай.`);
      else verdict.set('ok', 'Таблица измерена нынешним измерителем.');
      if (self.timer) { clearTimeout(self.timer); self.timer = 0; }
      if (s.running) self.timer = setTimeout(() => { refresh().catch(() => {}); }, 3000);

      body.textContent = '';
      if (s.measured) {
        const t = el('section', 'block');
        const cols = [{ title: 'Замер', value: (r) => r.name }]
          .concat(s.spans.map((sp, i) => ({ title: i === 0 ? `${sp.title} ${num(sp.dur, 1)} с` : sp.title, value: (r) => fmt(r.values[i], r.key) })))
          .concat([{ title: 'Коридор для начала', value: (r) => r.corridor }]);
        t.append(el('h2', '', 'Числа образца по длине отрезка от начала'), Kit.table(cols, s.rows), el('p', 'hint mt8', 'Наш ролик судится против образца той же длины от начала: коридор считается от числа образца на этой длине.'));
        body.append(t);
        if (s.others.length) {
          const o = el('section', 'block');
          const oc = [{ title: 'Замер', value: (r) => r.name }];
          s.others.forEach((v) => v.spans.forEach((sp, k) => oc.push({ title: `${v.id} · ${num(sp.dur, 1)} с`, value: (r) => fmt(v.spans[k].numbers[r.key], r.key) })));
          o.append(el('h2', '', 'Другие ролики того же стиля'), Kit.table(oc, s.rows), el('p', 'hint mt8', 'Для сравнения: по ним ролик не судится.'));
          body.append(o);
        }
      } else {
        body.append(Kit.empty('Чисел образца пока нет.', 'Пересчёт измеряет ролик-образец из библиотеки нынешним измерителем и пишет таблицу, по которой судят приёмка и ворота.', []));
      }
      const m = el('section', 'block');
      const p = s.measurer.params || {};
      const pair = (a) => (Array.isArray(a) ? `${num(a[0] * 100, 0)}-${num(a[1] * 100, 0)}% высоты кадра` : 'не записано');
      m.append(el('h2', '', 'Чем измерено'), Kit.rows([
        { state: s.measured ? (s.fresh ? 'ok' : 'bad') : '', name: 'Измеритель', sub: (s.measurer.files || []).map((f) => f.split('/').pop()).join(', '), detail: s.measured ? `хеш исходников ${s.measurer.sha256}${s.fresh ? '' : `, сейчас ${s.measurerNow}`}` : `ещё не мерил; хеш сейчас ${s.measurerNow}`, right: s.measurer.measured_at ? shortDate(s.measurer.measured_at) : '' },
        { state: s.reference.file ? '' : 'bad', name: 'Образец', sub: s.reference.id, detail: `${s.reference.file_sha256 ? `sha256 ${s.reference.file_sha256.slice(0, 12)} · ${num(s.reference.dur, 1)} с` : 'не измерен'} · ${s.reference.file ? `ролик в библиотеке: ${s.reference.file}` : 'ролика нет в библиотеке'}`, right: s.reference.file ? 'есть' : 'нет' },
        { state: '', name: 'Кодек', sub: 'ffmpeg', detail: s.measurer.ffmpeg || 'не записан' },
        { state: '', name: 'Сетка замера', detail: Array.isArray(p.grid) ? `${p.grid[0]} на ${p.grid[1]} точек, камера за ${num(p.camera_window_s || 0, 2)} с` : 'не записана' },
        { state: '', name: 'Зона героев', detail: pair(p.scene_zone) },
        { state: '', name: 'Полоса титров закрыта', detail: pair(p.caption_band) },
        { state: '', name: 'Порог «герой стоит»', detail: p.still_thr !== undefined ? `${num(p.still_thr, 2)}% яркости после вычета камеры` : 'не записан' },
      ]));
      body.append(m);
    }
    await refresh();
  },
  leave() { if (this.timer) { clearTimeout(this.timer); this.timer = 0; } },
});
