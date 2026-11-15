# Программа Sancho Engine · оболочка, установщики, проверка

Ведёт сессия sancho-engine-desktop. Пакеты: `packages/desktop` (оболочка), `packages/platform` (всё, что отличается между macOS и Windows). Решение: `docs/adr/0005-desktop-shell.md`.

## Что внутри установленной программы

- Electron 45.3.2: свой Chromium 156 (рендер three.js на WebGPU в скрытых окнах, Metal на Mac, Direct3D 12 на Windows) и свой Node 24.22 (ядро, конвейер, ворота).
- `Resources/app`: исходники пакетов (`packages/*/src`), интерфейс, three и draco3d, штамп сборки `build.json` (версия, коммит, Electron, цель, время).
- `Resources/vendor`: ffmpeg и ffprobe 9.0.2, whisper.cpp b5454 (`whisper-cli`), модель `ggml-small-q5_1.bin`, образец речи для самотеста, на Windows ещё среда Visual C++ для whisper.cpp; `vendor.json` с SHA256 каждого файла; `licenses/` с лицензиями.
- Ничего системного: ни Chrome, ни Node, ни Python, ни ffmpeg с машины программа не берёт (`packages/platform/src/programs.ts`, тест `tests/regressions/no-system-programs.test.ts`).

Настройки и журналы: macOS `~/Library/Application Support/Sancho Engine`, Windows `%APPDATA%\Sancho Engine` (`settings.json`, `logs/selftest-*.json` и `.txt`, `chromium/` с кэшем шейдеров). Рабочая папка выбирается при первом запуске: `projects`, `episodes`, `library`, `cache`, `exports`.

## Окно программы

Интерфейс всего приложения лежит в `packages/app` (`docs/APP.md`): `ui/` это страница, `src/` это то, что экраны показывают; оболочка отдаёт страницу по `sancho://app/` и запросы экранов по `/api/app/…`. Слева десять шагов ролика: Ролики, Сценарий, Голос, План, Сборка, Просмотр, Выкладка, Склад, Образцы, Система. Шаг, экран которого ещё не собран, так и говорит. Как собрать экран из общих деталей: `packages/app/README.md`.

Снимок окна без рук (для проверки вида и для `docs/proof`):

`npm run desktop -- --screenshot ФАЙЛ.png --route "watch?id=<ролик>" [--size 1440x900] [--screenshot-wait мс] [--script "player.seek(10.4)"] [--workspace ПАПКА] [--publishing ПАПКА]`

`--route` это адрес экрана после `#`, `--size 390x844` проверяет узкую ширину, `--publishing` задаёт папку файлов выкладки на этот запуск.

## Разработка (из дерева)

```bash
node packages/desktop/tools/setup.ts
```
Ставит закреплённые Electron и electron-builder в общий `.cache/desktop-build` и комплект программ этой системы в `.cache/vendor/<цель>` (на Mac whisper.cpp собирается из исходников: запускать через `workspace.py run-heavy`).

```bash
npm run desktop
```
Окно программы. Самотест без окна: `npm run desktop -- --selftest [--workspace ПАПКА] [--config-dir ПАПКА]`, отчёт печатается и пишется в `logs`. В дереве самотест ещё сравнивает кадры хука со снимками Studio (`tests/golden/hook-v18.json`), если данные `.cache` на месте. `npm test` запускает оболочку в этом режиме (`packages/desktop/test/shell.test.ts`); пропуск только без дисплея или без установленной оболочки, с причиной; при `SANCHO_ACCEPTANCE=1` это провал.

Эталон встроенной сцены для новой цели и после намеренной правки облика рендера (SSIM к своему эталону ниже 0,98): `npm run desktop -- --selftest --write-reference`, файл `packages/desktop/selftest/scene-<цель>.png` коммитится. Эталон снят с рендера main d27ee41 (после правки неона 2b9c526).

## Установщики

```bash
node packages/desktop/tools/vendor.ts fetch --target win-x64
node packages/desktop/tools/dist.ts --target mac-arm64
node packages/desktop/tools/dist.ts --target win-x64
```
Результат в `.cache/desktop-dist/<цель>/out/`: `Sancho-Engine-<версия>-mac-arm64.dmg` и `Sancho-Engine-Setup-<версия>-win-x64.exe`. Собирается только закоммиченный код (`--dirty` для пробы, штамп тогда с пометкой). Подписи нет (ADR 0005).

## Установка на Mac

1. Открыть `.dmg`, перетащить «Sancho Engine» в «Программы» (или любую папку).
2. Первый запуск: правый клик по программе, «Открыть», подтвердить (установщик без подписи Apple).
3. Выбрать рабочую папку. Самотест запустится сам; все обязательные строки должны быть зелёными.
4. «Рабочая папка» → «Поставить из архива sancho-assets-…zip» (архив библиотеки с Диска), при необходимости «Импортировать из папки production».

## Проверка на Windows (Никита или Codex)

Короткий лист для ПК Никиты: `docs/WINDOWS-CHECKLIST.md` (его кладём на Диск рядом с установщиком).

Нужно: Windows 10 22H2 или 11, x64, видеокарта с драйвером (на ПК Никиты RTX 3060 Ti, 80 ГБ памяти), не меньше 8 ГБ на диске рабочей папки. Ничего ставить заранее не нужно.

1. Скачать с Диска `Sancho-Engine-Setup-<версия>-win-x64.exe` и сверить SHA256 со строкой в `LATEST.txt`:
   `Get-FileHash .\Sancho-Engine-Setup-*.exe -Algorithm SHA256`
2. Запустить установщик. SmartScreen покажет «Неизвестный издатель»: «Подробнее» → «Выполнить в любом случае». Установка для текущего пользователя, права администратора не нужны; папку можно выбрать.
3. Запустить «Sancho Engine» с рабочего стола. Значок пока стандартный, Electron (сборка на Mac не правит ресурсы `.exe`).
4. Выбрать рабочую папку на большом диске (например `D:\Sancho Engine`).
5. Дождаться самотеста. Ожидается:
   - «WebGPU в скрытом окне»: NVIDIA, бэкенд `d3d12`;
   - «Эталонный кадр встроенной сцены»: SSIM не ниже 0,85 к эталону Mac (своего эталона Windows пока нет), детерминизм есть;
   - «Кодирование»: `h264_nvenc: 60 кадров · libx264: 60 кадров`;
   - «Распознавание короткой фразы»: текст про «fellow Americans»;
   - «Профиль машины»: класс `gpu-workstation`, видеокарта 8 ГБ, около 80 ГБ памяти.
6. Прислать файл отчёта: кнопка «Открыть отчёт» или `%APPDATA%\Sancho Engine\logs\selftest-*.txt` (и `.json`). Если строка красная, отчёт всё равно нужен целиком.
7. Записать эталон встроенной сцены для Windows (тогда порог станет 0,98): из командной строки
   `"%LOCALAPPDATA%\Programs\Sancho Engine\Sancho Engine.exe" --selftest --write-reference`
   и прислать `scene-win-x64.png` из `resources\app\packages\desktop\selftest\` установленной программы.

Удаление: «Параметры» → «Приложения» → Sancho Engine. Настройки и рабочая папка при этом не удаляются.

## Сравнение кадров программы и Chrome

`node packages/desktop/tools/compare-hosts.ts [--app "/путь/Sancho Engine.app"]` рисует состояния хука (тот же эталон, что `tests/render-golden.test.ts`) и встроенную сцену через внешний Chrome и через скрытые окна программы, сравнивает побайтно, SSIM между хостами и SSIM каждого к снимку Studio. Отчёт `report.md` и картинки «Chrome слева, окно справа».

## Проверка чистой установки на Mac

`node packages/desktop/tools/check-install.ts --dmg <файл>`: ставит программу из образа в новую папку с пробелом в пути, запускает её самотест с системным PATH и без переменных SANCHO_*, снимает дерево процессов (ps), открытые файлы (lsof) и журнал запусков platform (`SANCHO_PROGRAM_LOG`). Провал, если хоть что-то запущено или открыто из дерева исходников, Homebrew, /usr/local, Python или Google Chrome. Отчёт `<образ>.install-check.txt` рядом с образом.

Снимки экранов из установленной программы: `… check-install.ts --dmg <файл> --workspace ПАПКА --proof docs/proof --video <ролик> [--publishing ПАПКА] [--more plan,voice]`. Программа из образа открывает каждый экран в том же голом окружении и сохраняет `docs/proof/app-<экран>-<дата>.png`; запрещённый путь или пустой снимок это провал.

Сборка ролика из установленной программы: `... check-install.ts --dmg <файл> --workspace ПАПКА --build ID [--shots A-B] [--draft]`. Рабочая папка готовится заранее так же, как это делает человек: эпизод импортирован из папки производства, библиотека ассетов установлена, данных проекта вручную не подложено. После самотеста программа собирает ролик тем же вызовом, что и кнопка «Собрать», под тем же наблюдением; отчёт `<образ>.build-check.txt` (шаги, файл и его потоки, ворота, процессы, запуски программ, открытые файлы). Запускать через `run-heavy`.

## Что добавить в выпуск на Диск

`scripts/release.mjs` кладёт архив кода. Для программы рядом нужны:

- `Sancho-Engine-Setup-<версия>-win-x64.exe` (Windows);
- `Sancho-Engine-<версия>-mac-arm64.dmg` (Mac);
- `sancho-assets-<хеш>.zip` библиотеки, с которой сделан код (`packages/assets/library.lock.json`);
- `docs/WINDOWS-CHECKLIST.md` как лист проверки на Windows и этот файл как общая инструкция.
