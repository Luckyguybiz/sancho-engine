# 0003 · Studio-бэкенд на запечённых кадрах

13 ноября 2026, sancho-engine-app. Статус: принято для M1.

## Решение

Roblox Studio больше не считает постановку. Ядро (`@sancho/core` evaluate) считает каждый кадр, `@sancho/backend-studio` пакует его в массивы (`bake`), а проигрыватель `src/player.luau` в Studio только ставит то, что дали: CFrame шести частей тела (аксессуары следуют за своей частью так же, как в StagingRig), камеру (портретный кадр, поворот на 90° для альбомной записи studio-rec), лица по именам эмоций (текстуры из `ServerStorage.WH.Data`), ценники (SurfaceGui, текст и размер), предметы и детали эффектов. Свет и грейд ставятся один раз при запуске, как в старом драйвере.

Запись идёт прежним studio-rec, кадр n это время n / fps, поэтому запечённая запись кадр в кадр совпадает по времени со старой.

## Как пользоваться

```bash
node packages/cli/src/sancho.ts bake price-argon-009/probe-15s out/bake/probe.json
python3 packages/backends/studio/tools/push_bake.py setup ПЛАН.json        # одеть актёров (shots.py setup)
python3 packages/backends/studio/tools/push_bake.py push out/bake/probe.json out/bake/driver.luau
STUDIO_REC_STATE=~/.cache/studio-app/state.json python3 .../studio-rec/studio_rec.py rec out/bake/driver.luau out/bake/probe.mp4
```

`sancho build ID` делает всё это сам и затем финиш. Работает только со своей второй Studio (`~/.cache/studio-app/state.json`, копия хаба): инструменты отказываются слать команды в другое окно.

## Почему так

- Постановка считается в одном месте: тот же `evaluate` даст кадр своему рендеру, Studio и воротам.
- Studio остаётся эталоном похожести и запасным путём, пока свой рендер не принят.
- Объём данных: 441 кадр пробы это 1,5 МБ, загрузка в Studio кусками по 12 кадров (ответ StudioMCP ограничен примерно 100 000 знаков), около минуты.

## Проверка

`tools/compare_videos.py`: запись старым путём (`shots.py` драйвер) и запечёнными кадрами в одной и той же Studio на одном и том же снимке плана, число кадров и SSIM по каждому кадру.
