# Выгрузка из Studio · инструменты на стороне Studio

Копия пробы sancho-engine-app от 13 ноября (`orchestration/sancho-engine/app/render`), отправная точка вехи M2.

- `export_scene.py` · в своей копии хаба (второй экземпляр Studio, мост 47813) ставит актёров, запускает драйвер плана и на заданных секундах снимает камеру, свет и все видимые детали в `frame-T.json`; флаг `--capture` снимает картинку Studio того же состояния (эталон). Нужны `sancho_core` и `studio-rec/sbg` из проекта Sancho.
- `capture_images.py` · картинки каталога, которые Studio не отдаёт скрипту: ImageLabel на чёрном и белом фоне, прозрачность из разницы.
- Чтение двоичного `.rbxl` без Studio: `packages/assets/src/rbxl.ts` (библиотека) и `packages/backends/studio/tools/rbxl.py` (замеры app). Своей копии на Python здесь больше нет: две копии разошлись (особые повороты CFrame, аудит 15.11).

Из выгрузки библиотеку собирает `packages/assets/src/build-from-dump.ts` (`npm run assets:hook`).
