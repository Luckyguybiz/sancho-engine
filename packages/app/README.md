# Sancho Engine · окно программы

Здесь интерфейс всего приложения (`docs/APP.md`): `ui/` это страница окна, `src/` это то, что экраны показывают. Оболочка (`packages/desktop`) отдаёт страницу по `sancho://app/` без порта, запросы экранов идут на `/api/app/<экран>/…`.

Вид один на всю программу. Экран собирается из деталей `ui/kit.js` и не пишет своих стилей. Автор вида: сессия sancho-engine-desktop, она принимает каждый экран по снимку.

## Как собрать экран

Экран это два файла, чужие файлы править не нужно: каркас находит их сам.

1. `ui/screens/<шаг>.js`: страница экрана. Имя шага из списка `STEPS` в `ui/frame.js`: `script`, `voice`, `plan`, `warehouse`, `samples`.
2. `src/screens/<шаг>.ts`: запросы экрана. `export async function handle(req, route, ctx)` получает всё, что пришло на `/api/app/<шаг>/<route>`, и зовёт операции своего пакета. Своей логики в экране нет: кнопка зовёт ту же операцию, что команда `sancho` и инструмент агента.

```js
// ui/screens/voice.js
'use strict';
Sancho.screen({
  id: 'voice',
  async load(root, arg) {            // при каждом открытии; arg.id это выбранный ролик
    root.textContent = '';
    const error = Kit.error();
    const list = Kit.rows();
    const record = Kit.button('Записать голос', { kind: 'primary', error, onClick: async () => {
      await studio('voice/record', { method: 'POST', body: { id: arg.id } });   // кнопка выключена, пока идёт
      await refresh();
    } });
    root.append(Kit.head('Голос', arg.id || 'ролик не выбран', [record]), error, list);
    if (!arg.id) { list.replaceWith(Kit.empty('Ролик не выбран.', 'Выбери его на экране «Ролики».', [Kit.button('К роликам', { kind: 'primary', onClick: () => go('videos') })])); return; }
    async function refresh() {
      const v = await studio(`voice/state?id=${encodeURIComponent(arg.id)}`);
      list.set(v.blocks.map((b) => ({ state: b.ok ? 'ok' : 'bad', name: b.name, sub: b.take, detail: b.text, right: `${num(b.seconds)} с` })));
    }
    await refresh();
  },
  leave() { /* остановить звук, таймеры */ },
});
```

```ts
// src/screens/voice.ts
import type { StudioContext } from '../api.ts';
import { json, fail, body } from '../api.ts';

export async function handle(req: Request, route: string, ctx: StudioContext): Promise<Response> {
  const ws = ctx.workspace();
  if (!ws) return fail(409, 'сначала выбери рабочую папку');
  const q = new URL(req.url).searchParams;
  if (route === 'state' && req.method === 'GET') return json(200, await voiceState(ws, q.get('id')!));        // операция пакета media
  if (route === 'record' && req.method === 'POST') { const b = await body<{ id: string }>(req); return json(200, await recordVoice(ws, b.id)); }
  return fail(404, `нет такого запроса: ${route}`);
}
```

## Детали (`ui/kit.js`)

| Деталь | Для чего |
|---|---|
| `Kit.head(title, sub, [кнопки])` | верх экрана: имя, строка под ним, действия справа |
| `Kit.button(text, { kind, onClick, error, title })` | кнопка; `kind: 'primary'` одна на экран, `'quiet'` для второстепенного. Пока идёт `onClick`, кнопка выключена: действие нельзя запустить дважды. Ошибка уходит в `error` |
| `Kit.verdict(state, text)` | строка состояния: `ok`, `bad`, `run` (идёт долгая операция), пусто |
| `Kit.error()` | место ошибки экрана, скрыто, пока пусто |
| `Kit.empty(text, hint, [кнопки])` | пустое состояние: чего нет, что сделать, кнопка |
| `Kit.rows([{ state, name, sub, detail, right, onClick }])` | список с точкой состояния: проверки, стадии долгой операции (`soft` идёт), находки |
| `Kit.table(cols, rows)` | таблица; `cols: [{ title, value: (row) => текст, cls: (row) => 'no' \| 'yes' }]` |
| `Kit.steps([{ name, state, detail }])` | шаги ролика: `ok`, `part`, `bad`, `none` |
| `Kit.tabs([{ id, title }], onPick)` | вкладки, `count(id, n, bad)` ставит счётчик |
| `Kit.field(label, control)`, `Kit.select(options, { onChange })` | подписанное поле, выбор |
| `Kit.search(placeholder, onInput)` | строка поиска, зовёт `onInput` после паузы в наборе |
| `Kit.gallery([{ image, title, note, tall, onClick, missing }])` | картинки с подписями: места, герои, образы, лица, кадры планов; `tall` даёт кадр 9:16, `set(items)` заполняет заново; картинка, которая не пришла, оставляет в плитке слово (`missing`, по умолчанию «картинки пока нет»), событие error всё равно доходит до галереи |
| `Kit.strip({ onSeek })` | лента времени: `build({ duration, cells, ticks })`, `setTime(t, follow)`; ячейка это план, фраза или дубль |
| `Kit.player({ kind, stretch, onTime })` | плеер видео или звука с шагом по кадру и по отрезку: `set({ src, fps, frames, duration, marks, tag })`, `seek(t)` |

Помощники: `el(tag, cls, text)`, `$('id')`, `plural(n, 'план', 'плана', 'планов')`, `tc(секунды)`, `num(x, знаков)`, `shortDate(iso)`, `studio(path, { method, body })`, `go('экран', { id })`, `Sancho.video()`.

Классы для вёрстки: `block` (раздел с чертой сверху), `row`, `actions`, `hint`, `sub`, `list` (список с временем слева), `mt8`…`mt16`.

## Правила

- По-русски, без длинных и средних тире, разделитель « · », без капса. Имена действий одни и те же на кнопке, в сообщении и в журнале.
- Данные только через `textContent` (`el(...)`), `innerHTML` запрещён. Встроенных стилей и обработчиков в разметке нет: политика содержимого окна их не пустит.
- Белая тема, линии вместо плиток и теней. Жёлтый только для «сейчас»: текущий кадр, план, слово. Красный только для ошибки.
- Сначала узкая ширина (390 px), потом широкая: детали это уже умеют.
- Долгая операция: `Kit.verdict('run', …)` и список стадий `Kit.rows`, кнопка выключена до конца. Ошибка говорит, что случилось и что сделать.
- Пустой экран говорит, чего нет и какая кнопка это даёт. Заглушек, которые выглядят как работа, нет: шаг без экрана каркас сам показывает как «ещё не собран».
- Файлы с диска страница получает только через `ctx` и `fileResponse` (`src/files.ts`), путь проверяется `insideFile`.

## Проверка

```bash
node --test packages/app/test/*.test.ts
```

```bash
npm run desktop -- --screenshot /tmp/voice.png --route "voice?id=scripts-2026-11-13/granny-loud" --size 1440x900
```

Тест `ui.test.ts` проверяет, что каждый экран из `ui/screens` назван шагом из списка, что страница проходит политику содержимого и что в текстах нет длинных тире. Снимок для сдачи кладётся в `docs/proof/app-<экран>-<дата>.png` из установленной программы (`packages/desktop/tools/check-install.ts --proof`).
