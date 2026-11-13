#!/usr/bin/env python3
"""Words of a video's speech with times (faster-whisper, the model already on this Mac, no download):
  asr_words.py VIDEO_OR_AUDIO OUT.json [--model small] [--models DIR]
Run with the python of work/pause-asr-venv (faster_whisper installed there)."""
import json, subprocess, sys, tempfile
from pathlib import Path

a = sys.argv[1:]
src, out = a[0], a[1]
model = a[a.index('--model') + 1] if '--model' in a else 'small'
models = a[a.index('--models') + 1] if '--models' in a else '/Users/lucky/Roblox Истории Claude/work/pause-asr-models'
from faster_whisper import WhisperModel  # noqa: E402
with tempfile.TemporaryDirectory() as td:
    wav = Path(td) / 'a.wav'
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', src, '-vn', '-ac', '1', '-ar', '16000', str(wav)], check=True)
    m = WhisperModel(model, device='cpu', compute_type='int8', cpu_threads=4, download_root=models, local_files_only=True)
    # decoded here (wave + numpy): the av build in this venv rejects faster-whisper's open() arguments
    import wave, numpy as np
    with wave.open(str(wav)) as w:
        pcm = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0
    segs, info = m.transcribe(pcm, language='en', word_timestamps=True, vad_filter=False, beam_size=5)
    words = [{'word': w.word.strip(), 'start': round(w.start, 3), 'end': round(w.end, 3), 'p': round(w.probability, 3)} for s in segs for w in (s.words or [])]
Path(out).write_text(json.dumps({'model': model, 'words': words}, ensure_ascii=False))
print(len(words), 'words')
