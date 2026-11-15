// The «Сценарий» screen (docs/APP.md, step 2): the text by phrases with their key words, the gates of the script with the
// check of originality against the reference videos, the approval of the text. Every action is an operation of the
// step (script.read, script.check, script.approve): the window, `sancho op` and an agent do the same.
'use strict';
Sancho.screen({
  id: 'script',
  async load(root, arg) {
    root.textContent = '';
    const error = Kit.error();
    const verdict = Kit.verdict('', '');
    verdict.hidden = true;
    const findings = Kit.rows();
    const phrases = Kit.rows();
    const head = Kit.head('Сценарий', arg.id || 'ролик не выбран', []);
    if (!arg.id) {
      root.append(head, Kit.empty('Ролик не выбран.', 'Выбери его на экране «Ролики»: здесь его текст по фразам, проверка и утверждение.', [Kit.button('К роликам', { kind: 'primary', onClick: () => go('videos') })]));
      return;
    }
    const id = arg.id;
    let view = null;

    function showLock() {
      if (!view) return;
      if (view.lockError) verdict.set('bad', `Утверждённый текст не читается: ${view.lockError}`);
      else if (!view.locked) verdict.set('', 'Текст не утверждён. Голос записывается только с утверждённого текста: проверь ворота и нажми «Утвердить текст».');
      else if (!view.locked.same) verdict.set('bad', `Текст изменён после утверждения (${view.locked.file}). Проверь его и утверди заново, иначе голос и сценарий разойдутся.`);
      else verdict.set('ok', `Текст утверждён: ${view.locked.file} · sha256 ${view.locked.sha256.slice(0, 12)}`);
    }

    async function refresh() {
      view = await studio(`script/state?id=${encodeURIComponent(id)}`);
      head.setSub(`${view.title} · ${plural(view.phrases.length, 'фраза', 'фразы', 'фраз')} · ${plural(view.words, 'слово', 'слова', 'слов')}`);
      phrases.set(view.phrases.map((p) => ({
        state: '', name: `${p.n}. ${p.text}`,
        sub: [p.key ? `ключ: ${p.key}` : '', p.zone ? `место: ${p.zone}` : '', p.actors.length ? p.actors.join(', ') : ''].filter(Boolean).join(' · '),
        right: plural(p.words, 'слово', 'слова', 'слов'),
      })));
      showLock();
    }

    function showCheck(c) {
      const head = c.pass ? `Ворота сценария пройдены${c.notes ? `, заметок ${c.notes}` : ''}` : `Ворота сценария: ошибок ${c.errors}${c.notes ? `, заметок ${c.notes}` : ''}`;
      findings.set([
        { state: c.pass ? 'ok' : 'bad', name: head, detail: c.refs ? `оригинальность сверена с ${plural(c.refs, 'образцом', 'образцами', 'образцами')}` : 'образцов для сверки оригинальности нет' },
        ...c.findings.map((f) => ({ state: f.severity === 'error' ? 'bad' : 'soft', name: f.requirement, sub: f.severity === 'error' ? 'ошибка' : 'заметка', detail: f.text })),
      ]);
    }

    const check = Kit.button('Проверить', {
      error, title: 'Ворота сценария: длина, слова, действия и предметы из каталога, оригинальность против образцов',
      onClick: async () => { verdict.set('run', 'Проверяю текст воротами сценария'); showCheck(await studio('script/check', { method: 'POST', body: { id } })); showLock(); },
    });
    const approve = Kit.button('Утвердить текст', {
      kind: 'primary', error, title: 'Записать script-locked-vN.md с суммой: только с этого текста пишется голос',
      onClick: async () => {
        verdict.set('run', 'Проверяю и утверждаю текст');
        const r = await studio('script/approve', { method: 'POST', body: { id } });
        await refresh();
        if (r.already) verdict.set('ok', `Текст уже утверждён: ${r.file}`);
        else verdict.set('ok', `Текст утверждён: ${r.file} · ${plural(r.phrases, 'фраза', 'фразы', 'фраз')} · sha256 ${r.sha256.slice(0, 12)}`);
      },
    });
    head.querySelector('.actions').append(check, approve);
    const block = (title, ...parts) => { const s = el('section', 'block'); s.append(el('h2', '', title), ...parts); return s; };
    root.append(head, error, verdict, block('Проверка', findings), block('Фразы', phrases));
    findings.set([{ state: '', name: 'Ворота ещё не запускались', detail: 'Нажми «Проверить»: проверка занимает несколько секунд.' }]);
    try { await refresh(); } catch (e) { showError(error, e); }
  },
  leave() {},
});
