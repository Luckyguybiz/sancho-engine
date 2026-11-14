# @sancho/media · финиш на своём коде

Всё, что после картинки: титры, сборка голоса и паузы, сведение и громкость, грейд, распознавание речи, замеры refkit, лист кадров. Python не нужен; из готовых программ только комплектные ffmpeg и whisper.cpp, и только через `@sancho/platform` (интерфейс `MediaTools`, ADR 0006). Владелец: сессия sancho-engine-media.

| Было (Python) | Здесь |
|---|---|
| `tools/finish/finish.py` | `finish()` в `finish.ts` |
| `finish/captions/make_captions.py` | `captions.ts` (`writeCaptions`, свой растр `font.ts`, `raster.ts`) |
| `finish/audio/master.py`, `deep.py` | `mix.ts` (`master`), `balance.ts`, `loudness.ts`, `limiter.ts`, `music.ts`, `sfx.ts`, `catalog.ts` |
| `finish/voice-pace/pace.py`, `measure.py` | `pace.ts` (`pace`, `pauseStats`, ворота 3.2 `pauseGates`) |
| `pipeline/stages/voice` (`voice.py`, `asm.py`, `b2.py`), `pipeline/tools/voice_prepare.py` | `voice.ts` (`prepareVoice`, `VoiceProvider`, `ElevenLabs`, `StubVoice`, `generateTakes`, `assembleVoice`) |
| `gates/tools/asr_words.py` (faster-whisper) | `asr.ts` (`recognize` через whisper.cpp) |
| `refkit/refkit.py`, `shots/camjumps.py`, `shots.py accept` | `refkit.ts` (`analyzeVideo`, `camJumps`, `accept`, `acceptMarkdown`) |
| `shots/sheet.py` | `sheet.ts` (`contactSheet`, `sampleClip`) |

## finish(): входы и выходы

```ts
import { finish, finishKey, CAPTION_FONT, readCues } from '@sancho/media';

const inp: FinishInput = {
  picture,                     // картинка без титров, грейда и звука (любой размер, приводится к 1080x1920)
  fps: ep.fps,
  frames,                      // длина в целых кадрах: финал имеет ровно столько
  words,                       // слова титров от начала клипа: ep.words с start в [ep.start, ep.end), минус ep.start
  accent: ep.accent,           // регулярное выражение слов с жёлтым акцентом
  voice,                       // wav голоса после пауз (voice-paced.wav)
  voiceStart: ep.start,        // где клип начинается в дорожке голоса, с
  music: null,                 // id каталога или файл каталога; null: numbers-temporex-loop18
  sfxCues,                     // [{ id, t, gain_db?, max_s? }], время в дорожке голоса; readCues(json)
  catalog,                     // <проект>/library/audio/sources-catalog.json
  font: CAPTION_FONT,          // Montserrat Black из пакета (тот же файл, что library/fonts)
  lut,                         // .cube или null; LUT применяется только здесь
  sharpen: 'studio',           // 'studio' для картинки Studio, 'engine' для своего рендера, 'none'
  flashes,                     // секунды клипа: белый кадр 0,85 на смене локации (shots с _flash)
  out: tmp,                    // финал; вызывающий пишет во временное имя и переименовывает после своих проверок
  work: path.join(dir, 'finish-work'),
};
const key = finishKey(inp);    // содержимое всех входов, настройки, исходники пакета, версия ffmpeg
const r = finish(inp);         // FinishResult
```

`FinishResult`: `info` (кадры, размер, длины потоков, по ffprobe после кодирования), `captions` (манифест: блоки с кадрами f0 и f1, `overlayY` 1214), `mix` (громкость и пик по своему измерителю, голос над паузами, уровень музыки, звуки каталога с кадрами), `music` (id), `seconds` (титры, микс, кодирование). В `work` остаются `captions/`, `mix.wav`, `mix.json`, `finish.json`, `grade.cube`.

Финиш сам останавливается с текстом по-русски, если: громкость не попала в пресет или пик выше −1,1 dBTP (3.5), музыка или звук не из каталога, подменены или сгенерированы ИИ (3.3, 3.4), после кодирования не то число кадров (6.1), не тот размер (8.1) или звук не равен картинке (3.7).

## Распознавание и ворота

- `recognize(tools, final)` → `{ model, engine: 'whisper.cpp', words: [{ word, start, end, p }] }`; `words` идут в `captionGates` пакета gates как есть (замена `asr_words.py`).
- `pauseGates(pauseStats(mapWords, voice16k))` → находки 3.2.
- `accept(tools, final, gneef, { loudness })` → коридоры 1.2 рядом с Gneef; `acceptMarkdown` для отчёта.
- `contactSheet(tools, [{ file: final }, { file: gneef }], out, { font: CAPTION_FONT })` и `sampleClip(tools, final, out, 10)` для 7.1.

## Озвучка

`generateTakes(provider, { plan, texts, script, have, save })`: ворота 3.1 по тексту сценария и настройкам, затем остаток символов, затем только блоки, которых нет в кэше (ключ как у `voice.py`). `assembleVoice(plan, texts, takes)` собирает дорожку и карту слов, `pace(x48k, x16k, map)` подрезает паузы. Ключ ElevenLabs только из `KeyStore` платформы.

## Тесты

`packages/media/test/*.test.ts` и `tests/regressions/media-finish.test.ts`; тесты с ffmpeg пропускаются, если его нет на машине.
