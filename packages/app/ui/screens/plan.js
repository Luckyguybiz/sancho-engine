// The «План» screen (docs/APP.md, step 4): the plans of a video by shot with the intent the director wrote (who, with
// whom, the scale reference, the wished size), the findings of the gates by shot, and the frame fitted to the intent.
// Every action is an operation of the step (plan.read, plan.check, plan.fit): the window, `sancho op` and an agent do the
// same. Fitting all plans goes plan by plan from here, so the screen says where it is and can be stopped.
'use strict';
Sancho.screen({
  id: 'plan',
  async load(root, arg) {
    root.textContent = '';
    const error = Kit.error();
    const verdict = Kit.verdict('', '');
    verdict.hidden = true;
    const list = Kit.rows();
    const head = Kit.head('План', arg.id || 'ролик не выбран', []);
    if (!arg.id) {
      root.append(head, Kit.empty('Ролик не выбран.', 'Выбери его на экране «Ролики»: здесь его планы, ворота по планам и подгонка кадра под замысел.', [Kit.button('К роликам', { kind: 'primary', onClick: () => go('videos') })]));
      return;
    }
    let state = null, variant = remember(`plan-variant:${arg.id}`) || '', stop = false;
    const SIZE = { macro: 'деталь', close: 'крупный', medium: 'средний', wide: 'общий' };
    const ANGLE = { low: 'снизу', eye: 'на уровне глаз', high: 'сверху' };
    const RIG = { face: 'лицо', close: 'крупно', medium: 'средне', wide: 'общий', low: 'снизу', worm: 'с земли', high: 'сверху', top: 'сверху вниз' };
    const pick = Kit.select([], { label: 'План ролика', onChange: async (v) => { variant = v; remember(`plan-variant:${arg.id}`, v); await refresh(); } });

    function show() {
      const p = state.plan, c = state.check;
      const byPlan = new Map((c ? c.plans : []).map((x) => [x.plan, x]));
      head.setSub(`${p.id} · ${plural(p.shots.length, 'план', 'плана', 'планов')} · кадр подогнан в ${p.fitted}, закреплён постановщиком в ${p.keep}${c ? ` · с ошибками ворот ${c.withErrors}` : ''}`);
      list.set(p.shots.map((s) => {
        const g = byPlan.get(s.plan);
        const intent = [s.with.length ? `с ${s.with.join(', ')}` : '', s.scale_ref ? `ориентир ${s.scale_ref}` : '', s.wish && s.wish.size ? `${SIZE[s.wish.size] || s.wish.size}${s.wish.angle ? `, ${ANGLE[s.wish.angle] || s.wish.angle}` : ''}` : ''].filter(Boolean).join(' · ');
        const errs = g ? g.errors.map((e) => `${e.requirement} ${e.text}${e.count > 1 ? ` (×${e.count})` : ''}`).join('; ') : '';
        return {
          state: g ? (g.errors.length ? 'bad' : 'ok') : '',
          name: `${s.plan} · ${s.hero}`,
          sub: [s.keep ? 'закреплён' : s.fitted ? 'подогнан' : s.rig ? `камера по правилу «${RIG[s.rig] || s.rig}»` : 'кадр рукой', intent].filter(Boolean).join(' · '),
          detail: errs || s.phrase || '',
          right: `${num(s.seconds, 2)} с`,
          onClick: s.keep ? () => verdict.set('', `План ${s.plan}: кадр закреплён постановщиком${s.keep_why ? ` (${s.keep_why})` : ''}, подгонка его не трогает.`) : () => fitOne(s.plan),
        };
      }));
    }

    async function refresh() {
      state = await studio(`plan/state?id=${encodeURIComponent(arg.id)}${variant ? `&variant=${encodeURIComponent(variant)}` : ''}`);
      variant = state.variant;
      pick.set(state.variants.map((v) => ({ value: v.id, text: v.label })), variant);
      pick.hidden = state.variants.length < 2;
      show();
    }

    async function fitOne(plan) {
      verdict.set('run', `Подгоняю кадр плана ${plan} под замысел: от 10 до 30 секунд`);
      const r = (await studio('plan/fit', { method: 'POST', body: { id: variant, shots: plan } })).results[0];
      await refresh();
      if (!r) verdict.set('', `План ${plan}: подгонять нечего.`);
      else if (r.changed) verdict.set('ok', `План ${plan}: кадр подогнан, ошибок ворот было ${r.before ?? '?'}, стало ${r.after}${r.findings.length ? `; осталось: ${r.findings.slice(0, 3).join('; ')}` : ''}`);
      else verdict.set('', `План ${plan}: кадр оставлен (${r.skipped || 'найденный не лучше'})`);
    }

    const check = Kit.button('Проверить ворота', {
      error, title: 'Ворота кадра и мира по всем планам, со слоем движения камеры: от одной до нескольких минут',
      onClick: async () => { verdict.set('run', 'Проверяю все планы воротами кадра и мира'); await studio('plan/check', { method: 'POST', body: { id: variant } }); await refresh(); verdict.set(state.check.withErrors ? 'bad' : 'ok', `Ворота: чистых планов ${state.check.clean}, с ошибками ${state.check.withErrors}`); },
    });
    const halt = Kit.button('Остановить', { kind: 'quiet', onClick: () => { stop = true; } });
    halt.hidden = true;
    const fitAll = Kit.button('Подогнать кадры', {
      kind: 'primary', error, title: 'Кадр каждого плана без закрепления подгоняется под замысел: герой и партнёр лицами над титром, ориентир, предмет фразы, крупность',
      onClick: async () => {
        const todo = state.plan.shots.filter((s) => !s.keep).map((s) => s.plan);
        if (!todo.length) { verdict.set('', 'Все планы закреплены постановщиком: подгонять нечего.'); return; }
        stop = false; halt.hidden = false;
        let changed = 0, k = 0;
        try {
          for (const plan of todo) {
            if (stop) break;
            k++;
            verdict.set('run', `Подгоняю план ${plan}: ${k} из ${todo.length}, кадр изменён в ${changed}`);
            const r = (await studio('plan/fit', { method: 'POST', body: { id: variant, shots: plan } })).results[0];
            if (r && r.changed) changed++;
          }
        } finally { halt.hidden = true; }
        await refresh();
        verdict.set('ok', `${stop ? 'Остановлено' : 'Готово'}: пройдено ${k} из ${todo.length}, кадр изменён в ${changed}. Прежний план лежит в engine/plan-versions.`);
      },
    });
    head.querySelector('.actions').append(pick, check, halt, fitAll);
    const block = (title, ...parts) => { const s = el('section', 'block'); s.append(el('h2', '', title), ...parts); return s; };
    root.append(head, error, verdict, block('Планы', el('p', 'hint', 'Нажми на план, чтобы подогнать его кадр под замысел. Закреплённые постановщиком планы подгонка не трогает.'), list));
    try { await refresh(); } catch (e) { showError(error, e); }
  },
  leave() {},
});
