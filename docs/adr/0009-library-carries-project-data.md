# ADR 0009 · Библиотека ассетов несёт данные проекта для сборки

14 ноября 2026, сессия sancho-engine-render по просьбе sancho-engine-app (загрузчик эпизода читает данные через `dataFile()`: сначала библиотека, в дереве исходников запасной путь в папку проекта).

## Решение

Установленная программа собирает эпизод из одной библиотеки ассетов, без файлов проекта. Библиотека несёт:

- `poses/poses.json` (позы склада, `orchestration/sancho-engine/tools/staging-lib/poses/poses.json`) и `poses/engine-poses.json` (позы движка, `staging-lib/poses.json`);
- `cast/emotions.json`, `cast/characters.json` (из `library/cast`);
- `warehouse/faces-extra.json` (из `orchestration/sancho-engine/tools/warehouse/faces-extra.json`);
- `audio/sources-catalog.json` и файлы звуков и музыки, которые он называет, под теми же путями относительно `library/audio`; `catalog/warehouse.json` был и раньше.

Кладёт их `packages/assets/src/project-data.ts` (`addProjectData`, команда `--lib DIR --project DIR`), затем манифест и `pack.ts lock`. В записи манифеста виды `data` и `audio` (`ManifestEntry.kind` в `packages/schema`).

## Правила

- Путей этой машины в библиотеке нет: путь каталога звуков внутри `library/audio` становится путём относительно каталога (файл копируется рядом), любой другой абсолютный путь (происхождение, заметки в другой папке) убирается. Звук сверяется по sha256 своей записи, расхождение останавливает сборку.
- `libraryGaps` (самотест, архив, тест каталога) считает пробелом пропавший файл данных, звук каталога, которого нет в библиотеке, и путь этой машины в каталоге.
- Первая библиотека с данными: `f7c7d9771e4d` (из `b322c4a37514`, 61 файл данных, 89,5 МБ звуков, 80 путей этой машины убрано). Новая библиотека меняет ключ сегментов один раз.
