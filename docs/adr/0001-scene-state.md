# ADR 0001 · SceneState: состояние кадра

13 ноября 2026 · предложил sancho-engine-render · статус: принято, тип перенесён в `packages/schema` без изменений (коммит 331b578)

## Зачем

`evaluate(episode, t)` в ядре отдаёт одно состояние кадра, по нему рисуют свой рендер и Studio и считают ворота. Тип живёт в `packages/schema` (`scene-state.ts`, `records.ts`); `packages/assets/src/contract.ts` только реэкспортирует его для рендера и библиотеки.

## Решение

Всё в состоянии это простой JSON: числа, строки, массивы. Координаты как в Roblox (правая система, Y вверх, взгляд объекта вдоль -Z), единица длины студ. Поворот и положение одним `CFrame` из 12 чисел в порядке Roblox `x, y, z, R00, R01, R02, R10, R11, R12, R20, R21, R22` (строки матрицы поворота). Так состояние без пересчёта уходит в Luau через `CFrame.new(table.unpack(cf))` и обратно.

```ts
interface SceneState {
  version: 1;
  t: number;              // секунды от начала эпизода
  frame: number;          // номер кадра при fps
  fps: number;
  shot: string;           // id плана
  zone: string;           // id зоны библиотеки
  camera: { cf: CFrame; fovY: number; near?: number; far?: number };
  actors: ActorState[];
  props: PropState[];
  labels: LabelState[];
  fx: FxState[];
  light: LightState;
}
```

- **camera.** Камера готового вертикального кадра: `cf` с осью взгляда -Z и верхом +Y, `fovY` вертикальный угол готового кадра в градусах. Studio пишет кадр боком (камера повёрнута на 90°, затем `transpose=2` и обрезка 9:16); этот приём остаётся внутри бэкенда Studio. Перевод: верх готового кадра равен правому вектору камеры Studio, правый равен минус верхнему, `tan(fovY/2) = tan(FieldOfView/2) * ширина/высота окна Studio` (`convertCamera` в `packages/assets/src/studio-dump.ts`).
- **actors[].** `id` актёра в эпизоде, `character` и `outfit` из библиотеки, `root` это CFrame HumanoidRootPart, `scale` единый масштаб рига (1, гигант 6, крошка 0,15), `joints` это `Motor6D.Transform` шести суставов R6 (`Root`, `Neck`, `Left/Right Shoulder`, `Left/Right Hip`), отсутствующий сустав значит покой. Положения частей считает одна функция `partCFrames(root, joints, scale)` с C0 и C1 стандартного R6 (`packages/assets/src/r6.ts`): `Part1 = Part0 * C0 * Transform * C1⁻¹`, смещения умножаются на масштаб. Обратная `solveJoints` восстанавливает суставы из выгрузки Studio; тест проверяет точность туда и обратно до 1e-5. `face` это имя эмоции (fear, horror, anger, cry, joy, smirk, confusion, pride, calm) или id картинки лица, `visible`, `opacity`.
- **props[].** Предмет библиотеки (`asset`) или простая деталь (`part`), положение `cf`; предмет в руке задаётся `attachTo { actor, part, grip }`, тогда `cf` не используется и предмет всегда касается кисти (требование 4.6).
- **labels[].** Ценники и надписи: текст, `cf` центра доски, размер в студах, стиль как у SurfaceGui (шрифт Roblox, цвета, рамка, `pixelsPerStud`, `lit`), стороны `Front` и `Back`. Неосвещённая надпись (`lit: false`, LightInfluence 0) рисуется своим цветом мимо экспозиции и тон-маппинга, как в Studio.
- **fx[].** Эффект как параметры: `kind` (fire, smoke, flash, money, sparks, confetti, shockwave), излучатель `cf`, `age` с начала эффекта, `seed`, `params`. Рендер считает частицы детерминированно из `seed` и `age`. Необязательный `instances` несёт запечённые частицы из выгрузки Studio для эталонов.
- **light.** Параметры Lighting: направление солнца, Brightness, Ambient, OutdoorAmbient, ExposureCompensation, EnvironmentDiffuseScale и SpecularScale, ShadowSoftness, ClockTime, небо (6 картинок), Atmosphere, Bloom, список ColorCorrection, `flash` (белая вспышка 0..1) и `lut` (применяет финиш, не рендер).

Библиотека ассетов (в том же файле): `ZoneChunk` (детали зоны: форма, CFrame, размер, цвет, материал, прозрачность, сетка, декали, SurfaceGui), `CharacterAsset` (цвета тела, голова, лица по эмоциям, наряды: рубашка и штаны по развёртке 585x559, футболка, аксессуары с точкой крепления и смещением), `Manifest` (путь, SHA256, размер, вид, исходный id Roblox, способ выгрузки).

## Свести со schema

- Имена полей и порядок CFrame сверить с тем, что выдаёт `evaluate` ядра (сейчас `shots.py` и `ShotRig.luau`).
- Если ядро хранит суставы углами, а не CFrame, добавить преобразование в `core`; рендер принимает CFrame.
- `fx` как параметры: перечень видов и параметров согласовать с каталогом эффектов склада.

## Следствия

- Рендер и ворота не зависят от Studio: состояние полностью описывает кадр.
- Эталоны снимаются парой «состояние плюс снимок Studio того же состояния» (выгрузка `export_scene.py frames --capture`); записи студии старых версий для сравнения не годятся, их камера и ценники другие.
