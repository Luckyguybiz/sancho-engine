#!/usr/bin/env python3
"""Transcripts of the reference videos for gate 2.5 (our own story): every research/refs-video/*.mp4 through
faster-whisper (asr_words.py, the small model already on this Mac), written to OUT_DIR/<id>.json as
{id, title, text, words}. A video already transcribed is skipped. Run through the heavy queue with the python of
work/pause-asr-venv:

  python3 workspace.py run-heavy -- VENV/bin/python ref_transcripts.py REFS_DIR OUT_DIR
"""
import json, subprocess, sys
from pathlib import Path

refs, out = Path(sys.argv[1]), Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
asr = Path(__file__).with_name('asr_words.py')
done = 0
for v in sorted(refs.glob('*.mp4')):
    dst = out / f'{v.stem}.json'
    if dst.exists():
        continue
    info = v.with_suffix('.info.json')
    title = json.loads(info.read_text()).get('title') if info.exists() else None
    tmp = out / f'{v.stem}.words.json'
    subprocess.run([sys.executable, str(asr), str(v), str(tmp)], check=True)
    words = json.loads(tmp.read_text())['words']
    tmp.unlink()
    dst.write_text(json.dumps({'id': v.stem, 'title': title, 'text': ' '.join(w['word'] for w in words), 'words': words}, ensure_ascii=False))
    done += 1
    print(v.stem, len(words), 'words', flush=True)
print('transcribed', done)
