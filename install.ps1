# Sancho Engine · установка на Windows: проверяет Node 24, Google Chrome и ffmpeg, ставит зависимости npm,
# распаковывает библиотеку ассетов из архива sancho-assets-<хеш>.zip и запускает самотест рендера (WebGPU через Direct3D 12).
# Системные программы скрипт не ставит сам: если чего-то нет, он пишет, какой командой поставить.
#
#   powershell -ExecutionPolicy Bypass -File install.ps1 [-Archive путь\sancho-assets-<хеш>.zip] [-Library путь]
param([string]$Archive = '', [string]$Library = '')
$ErrorActionPreference = 'Stop'
Set-Location -Path $PSScriptRoot
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Fail([string]$msg) { Write-Host "Установка остановлена: $msg" -ForegroundColor Red; exit 1 }

# Node 24 и новее
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { Fail 'нет Node. Поставь Node 24: winget install OpenJS.NodeJS' }
$major = [int](& node -p "process.versions.node.split('.')[0]")
if ($major -lt 24) { Fail "Node $(& node -v), нужен 24 или новее: winget upgrade OpenJS.NodeJS" }

# Google Chrome (WebGPU)
if (-not $env:SANCHO_CHROME) {
  $chrome = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe", "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe") | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
  if (-not $chrome) { Fail 'нет Google Chrome. Поставь: winget install Google.Chrome (или укажи путь в SANCHO_CHROME)' }
}

# ffmpeg и ffprobe (NVENC на видеокарте NVIDIA)
if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) { Fail 'нет ffmpeg: winget install Gyan.FFmpeg (затем открой новое окно PowerShell)' }
if (-not (Get-Command ffprobe -ErrorAction SilentlyContinue)) { Fail 'нет ffprobe (идёт вместе с ffmpeg): winget install Gyan.FFmpeg' }

# зависимости npm
if (Test-Path package-lock.json) { & npm ci --no-audit --no-fund } else { & npm install --no-audit --no-fund }
if ($LASTEXITCODE -ne 0) { Fail 'npm не поставил зависимости' }

# библиотека ассетов: .cache\libraries\<хеш> по замку кода (packages\assets\library.lock.json) или SANCHO_LIBRARY
if (-not $Library -and $env:SANCHO_LIBRARY) { $Library = $env:SANCHO_LIBRARY }
if (-not $Archive) {
  $found = Get-ChildItem -Path $PSScriptRoot, (Split-Path $PSScriptRoot -Parent), (Join-Path $PSScriptRoot 'out\releases') -Filter 'sancho-assets-*.zip' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if ($found) { $Archive = $found.FullName }
}
if ($Archive -and $Library) {
  Write-Host "Библиотека ассетов: $Archive -> $Library"
  & node --no-warnings packages/assets/src/pack.ts unpack $Archive $Library
  if ($LASTEXITCODE -ne 0) { Fail 'архив ассетов не сошёлся с манифестом' }
} elseif ($Archive) {
  $Library = (& node --no-warnings packages/assets/src/pack.ts install $Archive | Select-Object -Last 1)
  if ($LASTEXITCODE -ne 0) { Fail 'архив ассетов не сошёлся с манифестом' }
  Write-Host "Библиотека ассетов: $Archive -> $Library"
} else {
  $lock = (Get-Content (Join-Path $PSScriptRoot 'packages\assets\library.lock.json') -Raw | ConvertFrom-Json).library
  if (-not $Library) { $Library = Join-Path $PSScriptRoot ".cache\libraries\$lock" }
  if (-not (Test-Path (Join-Path $Library 'manifest.json'))) { Write-Host 'Архив ассетов не найден: рендер проверится на встроенной сцене, ролики без библиотеки не собрать.' }
}

# самотест: WebGPU без окна, тестовая сцена, детерминизм, кодирование, эталонный кадр
$env:SANCHO_LIBRARY = $Library
& node --no-warnings packages/render/src/node/selftest.ts --library $Library
if ($LASTEXITCODE -ne 0) { Fail 'самотест не прошёл (строки с НЕТ выше)' }
Write-Host 'Готово: Sancho Engine установлен, рендер проверен.' -ForegroundColor Green
