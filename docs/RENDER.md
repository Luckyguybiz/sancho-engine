# Свой рендер и библиотека ассетов

Ведёт сессия sancho-engine-render. Пакеты: `packages/assets` (библиотека), `packages/render` (рендер), `packages/backends/own` (бэкенд и сборка ролика). Решения: `docs/adr/0001-scene-state.md`, `docs/adr/0003-render-dependencies.md`.

## Как устроено

1. **Библиотека** (`.cache/library` или `SANCHO_LIBRARY`): зоны, свет места, персонажи, картинки, сетки, шрифты, `manifest.json` с SHA256 каждого файла.
   - Из файла места без Studio: `node packages/assets/src/cli-hub.ts --place hub-v003.rbxl --out LIB --emotions library/cast/emotions.json`. Даёт 14 чанков зон (вся карта, около 29 тыс. деталей), 462 источника света, свет места, 10 персонажей с нарядами и лицами по эмоциям, и список того, что нужно взять из Studio (`needs-hub-v003.json`: картинки, сетки, объединения).
   - Из Studio (одна Studio склада, мост 47813, `wh.py open` через run-heavy): `packages/assets/studio/studio_assets.py`.
     - `meshsizes`: `AssetService:CreateMeshPartAsync` даёт точный `MeshSize` каждой сетки и заставляет Studio скачать её в кэш. Тела кэша лежат во временной папке системы (`$TMPDIR/Roblox/rbx-storage/<2 hex>/<id>`), индекс в `~/Library/Roblox/rbx-storage.db`; сетка из кэша сопоставляется с ассетом по габариту. Сервис ассетов режет частые запросы: пачки по 20 с паузой.
     - `images`: ImageLabel на чёрном и белом фоне, прозрачность из разницы; одежда по одной в размере шаблона, остальное по 8 за пару снимков.
     - `materials`, `ccprobe`: образцы материалов при плоском свете и таблица цветов на неосвещённом SurfaceGui с цветокоррекцией и без.
     - Экспорт glTF через меню не годится для автоматики: окно «Export Configuration» не отдаёт кнопки через доступность macOS.
   - Объединения CSG: тело `MeshData` (`CSGMDL`) обфусцировано, поэтому объединение рисуется своими положительными операндами из `ChildData` (rbxm). Встроенные в файл места разворачиваются при экспорте, остальные из кэша Studio по `InitialSize`. Формат `CSGK` (зашифрованный) пока остаётся ящиком.
   - Импорт: `node packages/assets/src/import-studio.ts --lib LIB --meshsizes FILE --images DIR --materials DIR --unions`.
   - Голова R6 и шрифты берутся из ресурсов Studio на диске.
2. **Состояние кадра** даёт ядро: `evaluate(ctx, t)` (`packages/core`), тип `SceneState` из `packages/schema`.
3. **Рендер**: three.js 0.187 на WebGPU в Chrome без окна (`packages/render/src/browser`). Детали зоны инстансами по форме и материалу, персонажи R6 с одеждой по развёртке, лица, аксессуары, ценники мимо тон-маппинга, солнце с тенями, свет места, ближние лампы зоны, измеренное небо, Bloom, цветокоррекция Roblox. Тот же код годится для живого предпросмотра в приложении.
4. **Ролик**: `node packages/backends/own/tools/render-episode.ts PLAN_ID OUT.mp4` (через `workspace.py run-heavy`). Один сегмент на план, кэш сегментов по хешу состояний плана, кода рендера и манифеста библиотеки: правка одного плана пересчитывает один план. Рабочих столько, сколько позволяет память (`packages/render/src/node/resources.ts`: запас 2,5 ГБ, 0,9 ГБ на рабочего, диск не меньше 8 ГБ). Кодирование: VideoToolbox на Mac, NVENC на Windows, libx264 для чистовика. Число кадров сверяется после каждого сегмента и после склейки.
5. **Кадры плана**: `node packages/backends/own/tools/render-stills.ts PLAN OUT_DIR [--shots 1,5] [--at 2.5] [--states] [--sheet]` рисует средний кадр каждого плана (или заданные моменты) и лист. Скрытые модели плана (`hide_models`, имя или путь от Workspace, как у плеера Studio) рисовальщик не показывает ни в ролике, ни в кадрах. Мип-уровни текстур считаются на процессоре (рамка 2x2 в линейном свете): мип-проход видеокарты давал разный хеш в свежих страницах.

## Проверки

- `npm test`: юнит-тесты (CFrame, R6 туда и обратно, PNG, KTX2, GLB, .rbxl, архив, сервер страницы), эталонные кадры хука против снимков Studio тех же состояний (пороги в `tests/golden/hook-v18.json`), детерминизм (одинаковые байты в той же и в новой странице).
- `node packages/render/src/node/compare.ts ...`: SSIM по кадрам и картинка «Studio слева, свой рендер справа»; `calibrate.ts` подбирает константы света, `fit-sky.ts` снимает небо Studio по высоте взгляда.
- `node packages/render/src/node/compare-videos.ts --studio A.mp4 --own B.mp4 --shots B.shots.json --out DIR`: средний кадр каждого плана из обоих роликов, SSIM по планам и лист «Studio сверху, свой рендер снизу». Каст: `preview-cast.ts` и `cast-sheet.ts` (наряды и девять эмоций).
- Самотест машины: `node packages/render/src/node/selftest.ts --library LIB`.

## Установка

- Mac: `./install.sh [sancho-assets-<хеш>.zip]`.
- Windows: `powershell -ExecutionPolicy Bypass -File install.ps1 [-Archive ...]`.

Скрипты проверяют Node 24, Chrome и ffmpeg (сами системные программы не ставят, а пишут команду установки), ставят зависимости npm, распаковывают и сверяют библиотеку, запускают самотест. Архив библиотеки: `node packages/assets/src/pack.ts pack LIB out/releases` даёт `sancho-assets-<12 hex SHA256 манифеста>.zip`, одинаковый для одной и той же библиотеки.

## Чего пока нет

- Пикселей и сеток каталога из Studio: 175 картинок (одежда, лица, декали), 145 сеток (волосы, аксессуары, MeshPart), 275 объединений. Без них персонажи, кроме Рика, рисуются без одежды и лиц, объединения ящиками.
- Текстур материалов 2022 (кирпич, черепица, трава): на диске их нет, снимаются образцами в Studio.
- Точной формулы цветокоррекции Roblox: ценник светлее и желтее, чем в Studio; снимается опытом `studio_assets.py ccprobe`.
- Частиц ParticleEmitter, Terrain, облаков.
