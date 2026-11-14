#!/usr/bin/env bash
# Sancho Engine · установка на macOS (и Linux): проверяет Node 24, Google Chrome и ffmpeg, ставит зависимости npm,
# распаковывает библиотеку ассетов из архива sancho-assets-<хеш>.zip и запускает самотест рендера.
# Системные программы скрипт не ставит сам: если чего-то нет, он пишет, какой командой поставить.
#
#   ./install.sh [путь к sancho-assets-<хеш>.zip]
#   SANCHO_LIBRARY=/путь/к/библиотеке ./install.sh
set -euo pipefail
cd "$(dirname "$0")"

fail() { echo "Установка остановлена: $1" >&2; exit 1; }

# Node 24 и новее
command -v node >/dev/null 2>&1 || fail "нет Node. Поставь Node 24: brew install node (или https://nodejs.org)"
major=$(node -p 'process.versions.node.split(".")[0]')
[ "$major" -ge 24 ] || fail "Node $(node -v), нужен 24 или новее: brew upgrade node"

# Google Chrome (WebGPU)
if [ -z "${SANCHO_CHROME:-}" ]; then
  if [ "$(uname)" = "Darwin" ]; then
    [ -x "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" ] || fail "нет Google Chrome в /Applications. Поставь его или укажи путь в SANCHO_CHROME"
  else
    command -v google-chrome >/dev/null 2>&1 || command -v chromium >/dev/null 2>&1 || fail "нет Chrome. Поставь google-chrome или укажи SANCHO_CHROME"
  fi
fi

# ffmpeg и ffprobe
command -v ffmpeg >/dev/null 2>&1 || fail "нет ffmpeg: brew install ffmpeg"
command -v ffprobe >/dev/null 2>&1 || fail "нет ffprobe (идёт вместе с ffmpeg): brew install ffmpeg"

# зависимости npm (three, draco3d, typescript для проверки типов)
if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi

# библиотека ассетов: .cache/libraries/<хеш> по замку кода (packages/assets/library.lock.json) или SANCHO_LIBRARY
ARCHIVE="${1:-}"
if [ -z "$ARCHIVE" ]; then
  ARCHIVE=$(ls -t sancho-assets-*.zip ../sancho-assets-*.zip out/releases/sancho-assets-*.zip 2>/dev/null | head -1 || true)
fi
if [ -n "$ARCHIVE" ] && [ -n "${SANCHO_LIBRARY:-}" ]; then
  LIB="$SANCHO_LIBRARY"
  echo "Библиотека ассетов: $ARCHIVE -> $LIB"
  node --no-warnings packages/assets/src/pack.ts unpack "$ARCHIVE" "$LIB" || fail "архив ассетов не сошёлся с манифестом"
elif [ -n "$ARCHIVE" ]; then
  LIB=$(node --no-warnings packages/assets/src/pack.ts install "$ARCHIVE") || fail "архив ассетов не сошёлся с манифестом"
  echo "Библиотека ассетов: $ARCHIVE -> $LIB"
else
  LIB="${SANCHO_LIBRARY:-.cache/libraries/$(node -p "require('./packages/assets/library.lock.json').library")}"
  [ -f "$LIB/manifest.json" ] || echo "Архив ассетов не найден: рендер проверится на встроенной сцене, ролики без библиотеки не собрать."
fi

# самотест: WebGPU без окна, тестовая сцена, детерминизм, кодирование, эталонный кадр
SANCHO_LIBRARY="$LIB" node --no-warnings packages/render/src/node/selftest.ts --library "$LIB" || fail "самотест не прошёл (строки с НЕТ выше)"
echo "Готово: Sancho Engine установлен, рендер проверен."
