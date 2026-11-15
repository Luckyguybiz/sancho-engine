// «Голос»: the voice of the chosen video by blocks, the track by phrases, the word check, the spend, the approval. Every
// button calls an operation of the voice step (/api/app/voice/<route>, @sancho/media); the page decides nothing.
'use strict';
Sancho.screen({
  id: 'voice',
  timer: 0,
  player: null,
  async load(root, arg) {
    const self = this;
    self.leave();
    root.textContent = '';
    if (!arg.id) { root.append(Kit.head('Голос', 'ролик не выбран'), Kit.empty('Ролик не выбран.', 'Выбери его на экране «Ролики».', [Kit.button('К роликам', { kind: 'primary', onClick: () => go('videos') })])); return; }
    const q = `id=${encodeURIComponent(arg.id)}`;
    const error = Kit.error();
    const verdict = Kit.verdict('', '');
    const body = el('div');
    const head = Kit.head('Голос', arg.id, []);
    root.append(head, error, verdict, body);
    const STEP = { none: 'не записан', part: 'записан не весь', recorded: 'записан, темп не выровнен', paced: 'темп выровнен, слова не сверены', checked: 'сверен, ждёт утверждения', approved: 'утверждён', orphan: 'дорожка есть, сырых дублей нет' };
    const OPS = { record: 'Записать', pace: 'Выровнять темп', check: 'Сверить слова', approve: 'Утвердить' };
    const NEXT = { none: 'record', part: 'record', recorded: 'pace', paced: 'check', checked: 'approve' };
    let picked = null, busy = '', shown = '';

    // a long operation: the line says what runs, the state is read again every two seconds (blocks fill as they come)
    async function run(route, text, extra) {
      busy = text;
      verdict.set('run', `${text}…`);
      self.timer = setInterval(() => { refresh(true).catch(() => {}); }, 2000);
      try { return await studio(`voice/${route}`, { method: 'POST', body: { id: arg.id, ...(extra || {}) } }); }
      finally { clearInterval(self.timer); self.timer = 0; busy = ''; await refresh(false); }
    }
    const op = (route, kind, text, extra) => Kit.button(text || OPS[route], { kind, error, onClick: () => run(route, text || OPS[route], extra) });

    function numbers(s) {
      const rows = [
        { name: 'Утверждённый текст', value: `${s.locked.file} · ${plural(s.blocks.length, 'блок', 'блока', 'блоков')} · с тегами подачи ${plural(s.chars.all, 'символ', 'символа', 'символов')}` },
        { name: 'Голос', value: `${s.voice.model} · stability ${num(s.voice.stability, 2)} · similarity ${num(s.voice.similarity, 2)} · скорость ${num(s.voice.speed, 1)}` },
        { name: 'Расход', value: `отправлено ${s.spend.total} из ${s.spend.budget} символов · запросов ${s.spend.requests}, из них повторов ${s.spend.retakes}` },
        { name: 'Ключ ElevenLabs', value: s.key === null ? 'хранит оболочка, экран его не видит' : s.key ? 'есть в хранилище системы' : 'нет в хранилище: добавь его на экране «Система»', bad: s.key === false },
      ];
      if (s.track) rows.splice(2, 0,
        { name: 'Дорожка', value: `${num(s.track.pacedS, 2)} с после темпа (до него ${num(s.track.assembledS, 2)} с) · ${num(s.track.wpm, 0)} слов в минуту${s.track.fresh ? '' : ' · старше дублей'}`, bad: !s.track.fresh },
        { name: 'Паузы', value: `тишины ${num(s.track.silenceShare * 100, 1)}% · самая долгая ${s.track.silenceMaxMs} мс · разрезов между фразами перенесено в тишину: ${s.track.movedCuts.length}` });
      if (s.check) rows.push({ name: 'Сверка слов', value: `слов ${s.check.words}, услышано ${s.check.heard} · расхождение ${num(s.check.wer * 100, 2)}%${s.check.fresh ? '' : ' · сверялась прежняя дорожка'}`, bad: !s.check.fresh });
      if (s.ear) {
        rows.push({ name: 'Громкость блоков', value: s.ear.loudOff.length ? `громче или тише соседей больше 2 дБ: ${s.ear.loudOff.map((b) => `${b.name} (${num(b.step, 1)} дБ)`).join(', ')}` : `ровная: от ${num(Math.min(...s.ear.blocks.map((b) => b.db)), 1)} до ${num(Math.max(...s.ear.blocks.map((b) => b.db)), 1)} дБ, соседи не расходятся больше 2 дБ`, bad: s.ear.loudOff.length > 0 });
        rows.push({ name: 'Стыки фраз', value: s.ear.joins.length ? s.ear.joins.map((j) => `после фразы ${j.after}: ${j.kind}`).join(', ') : 'обрывов слов и щелчков нет', bad: s.ear.joins.length > 0 });
        rows.push({ name: 'Самые долгие паузы', value: s.ear.longest.map((p) => `${p.ms} мс после «${p.after}» (${tc(p.t)})`).join(' · ') });
      }
      if (s.approved) rows.push({ name: 'Утверждён', value: `${s.approved.by} · ${shortDate(s.approved.at)}${s.approved.basis ? ` · ${s.approved.basis}` : ''}` });
      return Kit.table([{ title: 'Что', value: (r) => r.name }, { title: 'Сейчас', value: (r) => r.value, cls: (r) => (r.bad ? 'no' : '') }], rows);
    }

    function findings(s) {
      const items = [];
      for (const f of s.findings) items.push({ state: f.severity === 'error' ? 'bad' : 'soft', name: `Ворота ${f.requirement}`, sub: 'текст и голос', detail: f.text });
      for (const f of (s.track ? s.track.gates : [])) items.push({ state: f.severity === 'error' ? 'bad' : 'soft', name: `Ворота ${f.requirement}`, sub: 'паузы', detail: f.text, right: f.t !== undefined ? tc(f.t) : '', onClick: f.t !== undefined ? () => self.player && self.player.seek(f.t) : undefined });
      if (s.check) {
        for (const m of s.check.mismatches) items.push({ state: 'bad', name: `Фраза ${m.line}`, sub: `блок ${m.block}`, detail: m.text, right: tc(m.t), onClick: () => self.player && self.player.seek(Math.max(0, m.t - 0.5)) });
        for (const m of s.check.word_times_off) items.push({ state: 'soft', name: `Фраза ${m.line}`, sub: `блок ${m.block}`, detail: `«${m.word}» в карте ${m.map_minus_heard_s > 0 ? 'позже' : 'раньше'} услышанного на ${num(Math.abs(m.map_minus_heard_s), 2)} с: послушай это место`, right: tc(m.t), onClick: () => self.player && self.player.seek(Math.max(0, m.t - 0.5)) });
      }
      return items;
    }

    function track(s, box) {
      if (!s.track) return;
      const strip = Kit.strip({ onSeek: (t) => self.player.seek(t) });
      self.player = Kit.player({ kind: 'audio', stretch: 'фраза', onTime: (t, force) => strip.setTime(t, force || !self.player.media.paused) });
      const sec = el('section', 'block');
      sec.append(el('h2', '', 'Дорожка по фразам'), self.player, strip);
      box.append(sec);
      const bad = new Map();
      for (const m of (s.check ? s.check.mismatches : [])) bad.set(m.line, (bad.get(m.line) || []).concat({ text: 'слово', kind: 'e', tip: m.text }));
      for (const c of s.track.movedCuts) bad.set(c.after, (bad.get(c.after) || []).concat({ text: 'разрез', kind: 'm', tip: 'времена сервиса ставили разрез внутрь слова, он перенесён в тишину' }));
      self.player.set({ src: `/api/app/voice/sound?${q}&v=${encodeURIComponent(String(s.track.pacedS))}`, duration: s.track.pacedS, marks: s.lines.map((l) => l.start) });
      strip.build({ duration: s.track.pacedS, cells: s.lines.map((l, i) => ({ t0: l.start, t1: i + 1 < s.lines.length ? s.lines[i + 1].start : s.track.pacedS, title: `${l.id} · ${l.block}`, text: l.text, tip: l.text, marks: bad.get(l.id) || [] })) });
    }

    function blocks(s, list, bar) {
      list.set(s.blocks.map((b) => ({
        state: b.recorded ? (picked === b.name ? 'soft' : 'ok') : '',
        name: `Блок ${b.name}`, sub: `фразы ${b.lines[0]}${b.lines.length > 1 ? `-${b.lines[b.lines.length - 1]}` : ''}${b.attempts > 1 ? ` · дублей ${b.attempts}` : ''}`,
        detail: b.text.replace(/^\[[^\]]*\]\s*/, ''), right: b.recorded ? `${num(b.seconds, 2)} с` : `${b.chars} симв.`,
        onClick: b.recorded && !busy ? () => { picked = picked === b.name ? null : b.name; blocks(s, list, bar); } : undefined,
      })));
      bar.textContent = '';
      const b = s.blocks.find((x) => x.name === picked);
      if (b) bar.append(op('retake', 'quiet', `Повторить блок ${b.name} · ${plural(b.chars, 'символ', 'символа', 'символов')}`, { block: b.name }), el('span', 'hint', 'Прежний дубль останется рядом. После повтора выровняй темп и сверь слова заново.'));
      else bar.append(el('span', 'hint', s.blocks.some((x) => x.recorded) ? 'Нажми на блок, чтобы записать его заново.' : 'Блоки появятся после записи.'));
    }

    let blockList = null, blockBar = null;
    async function refresh(light) {
      const s = await studio(`voice/state?${q}`);
      head.setSub(`${arg.id} · ${STEP[s.step]}`);
      const errors = s.findings.concat(s.track ? s.track.gates : []).filter((f) => f.severity === 'error').length;
      const running = busy || s.running;
      if (running) verdict.set('run', `${running}… записано блоков ${s.blocks.filter((b) => b.recorded).length} из ${s.blocks.length}`);
      else if (s.step === 'approved') verdict.set('ok', `Голос утверждён: ${num(s.track.pacedS, 2)} с. Дальше план.`);
      else if (s.step === 'orphan') verdict.set('bad', `Дорожка есть, а сырых дублей в папке нет: повторная запись потратит ${s.chars.todo} символов. Если дубли где-то лежат, верни их в audio/voice/raw.`);
      else if (errors) verdict.set('bad', `Ворота с ошибкой: ${errors}. Смотри находки ниже.`);
      else verdict.set('', `Дальше: ${s.next}.`);
      if (light && blockList && shown === s.step) { blocks(s, blockList, blockBar); return; }
      // the whole screen again: the step changed or an operation ended
      shown = s.step;
      if (self.player) self.player.stop();
      self.player = null;
      const actions = head.querySelector('.actions');
      actions.textContent = '';
      const next = NEXT[s.step];
      if (!running) {
        if (s.step === 'orphan') actions.append(op('record', 'quiet', `Записать заново · ${plural(s.chars.todo, 'символ', 'символа', 'символов')}`));
        else if (next === 'approve') actions.append(op('approve', 'primary', 'Утвердить', { by: 'координатор' }));
        else if (next) actions.append(op(next, 'primary'));
        if (s.track && next !== 'pace') actions.append(op('pace', 'quiet'));
        if (s.track && s.track.fresh && next !== 'check') actions.append(op('check', 'quiet'));
      }
      body.textContent = '';
      track(s, body);
      const f = findings(s);
      const fs = el('section', 'block');
      fs.append(el('h2', '', 'Находки'), f.length ? Kit.rows(f) : el('p', 'hint', s.check && s.check.fresh ? 'Ворота и сверка слов без находок.' : 'Ворота текста без находок. Слова сверяются после темпа.'));
      const ns = el('section', 'block');
      ns.append(el('h2', '', 'Числа'), numbers(s));
      const bs = el('section', 'block');
      blockList = Kit.rows(); blockBar = el('div', 'actions mt12');
      bs.append(el('h2', '', 'Блоки'), blockList, blockBar);
      blocks(s, blockList, blockBar);
      body.append(fs, ns, bs);
      if (s.journal.length) {
        const js = el('section', 'block');
        js.append(el('h2', '', 'Журнал шага'), Kit.rows(s.journal.map((j) => ({ state: '', name: j.op, sub: j.by, detail: j.result || '', right: shortDate(j.at) }))));
        body.append(js);
      }
    }
    await refresh(false);
  },
  leave() {
    if (this.timer) { clearInterval(this.timer); this.timer = 0; }
    if (this.player) { this.player.stop(); this.player = null; }
  },
});
