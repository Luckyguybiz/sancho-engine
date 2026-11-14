# ADR 0004 · Зависимости рендера и библиотеки ассетов

Номер сменён с 0003 на 0004 14 ноября 2026: номер 0003 занят решением о Studio-бэкенде (разбор архитектуры, мелочь).

13 ноября 2026 · sancho-engine-render · статус: принято для вехи M2 и M3, пересматривается при обновлении three.js

| Пакет | Версия | Кто использует | Почему |
|---|---|---|---|
| `three` | 0.187.0 | `render` (страница в Chrome и предпросмотр в приложении) | WebGPU-рендер с узловыми материалами (TSL), тени, MRT, bloom, тон-маппинг, инстансинг. Писать своё поверх WebGPU дольше и рискованнее; three.js даёт тот же код в headless и в обычном браузере (решение 4 архитектуры). Версия зафиксирована точно: эталонные кадры зависят от неё. |
| `draco3d` | 1.5.7 | `assets` (чтение сеток Roblox 6.00 и 7.00) | Сетки Roblox версий 6 и 7 сжаты Draco. Официальный декодер Google на WebAssembly, без нативной сборки, одинаково на macOS и Windows. |
| `typescript` | 7.0.2 (dev) | проверка типов | `npm run typecheck`. Для запуска не нужен: Node 24 снимает типы сам, в браузер код отдаёт `stripTypeScriptTypes` из `node:module`. |
| `@types/node`, `@types/three` | 24.19.2, 0.187.0 (dev) | проверка типов | Типы Node и three.js. |

Чего сознательно нет:

- **Сборщика** (vite, esbuild). Локальный сервер рендера отдаёт браузеру `.ts` с вырезанными типами через `stripTypeScriptTypes` (Node 24) и карту импортов. Поэтому в коде только стираемый синтаксис TypeScript (`erasableSyntaxOnly`): без enum, без параметров-свойств конструктора.
- **Puppeteer и Playwright.** Chrome управляется своим клиентом DevTools Protocol на встроенном в Node WebSocket (`packages/render/src/node/chrome.ts`, 100 строк).
- **Библиотек PNG и SSIM.** PNG читается и пишется на `node:zlib` (`packages/assets/src/png.ts`), SSIM по Wang 2004 в `packages/render/src/image/ssim.ts`.
- **SQLite-драйвера.** Кэш Studio читается встроенным `node:sqlite` только на чтение.

Внешние программы (не npm): Google Chrome (WebGPU, Metal на Mac, Direct3D 12 на Windows) и ffmpeg (кодирование: VideoToolbox, NVENC, запасной libx264). Пути и выбор кодека только в `packages/render/src/node/platform.ts` и `packages/assets/src/platform.ts`.
