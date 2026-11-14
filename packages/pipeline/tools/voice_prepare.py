#!/usr/bin/env python3
"""Prepare a voice episode for tools/pipeline/stages/voice/voice.py from an approved script-locked-v*.md:

  python3 voice_prepare.py LOCKED.md OUT_DIR --plan-from VOICE_PLAN.json [--tags TAGS.json]

The locked file must match its .sha256. Its numbered lines become the table voice.py reads (story/script-locked-v1.md,
speaker N), with delivery tags inserted in square brackets only (TAGS.json: {"34": {"before": "help.", "tag": "[whispers]"}});
the words themselves never change. Blocks are cut by meaning: whole sentences, about 14 to 28 words, at most 6 lines.
Voice id, model, settings and the narrator tag come from VOICE_PLAN.json (the voice Nikita heard on the probes).
"""
import hashlib, json, re, sys
from pathlib import Path

a = sys.argv[1:]
locked, out = Path(a[0]), Path(a[1])
src_plan = json.loads(Path(a[a.index('--plan-from') + 1]).read_text())
tags = json.loads(Path(a[a.index('--tags') + 1]).read_text()) if '--tags' in a else {}

body = locked.read_bytes()
sha = hashlib.sha256(body).hexdigest()
want = locked.with_suffix('.sha256').read_text().split()[0]
if sha != want:
    sys.exit(f'{locked.name}: sha256 {sha[:12]} != {want[:12]}')
lines = {}
for l in body.decode('utf8').splitlines():
    m = re.match(r'^(\d+)\.\s+(.+)$', l.strip())
    if m:
        lines[int(m.group(1))] = m.group(2).strip()
ids = sorted(lines)
assert ids == list(range(1, len(ids) + 1)), 'lines must be numbered 1..n'

voiced = dict(lines)
for k, t in tags.items():
    n = int(k)
    words = voiced[n].split(' ')
    i = words.index(t['before'])  # the exact word the tag precedes
    assert re.fullmatch(r'\[[a-z ]+\]', t['tag']) and ' ' not in t['tag'], 'one-word tags in square brackets only'
    words.insert(i, t['tag'])
    voiced[n] = ' '.join(words)
strip = lambda s: re.sub(r'\s*\[[^\]]*\]\s*', ' ', s).strip()
assert all(strip(voiced[i]) == lines[i] for i in ids), 'a tag changed the text'

# blocks by meaning: whole sentences, 14 to 28 words, at most 6 lines
blocks, run, words = {}, [], 0
letters = [chr(c) for c in range(65, 91)] + [f'Z{c}' for c in range(1, 20)]
for i in ids:
    run.append(i)
    words += len(lines[i].split())
    end = lines[i].rstrip('"').endswith(('.', '!', '?'))
    if (end and words >= 14) or len(run) == 6 or words >= 28:
        blocks[letters[len(blocks)]] = {'lines': run, 'tag': src_plan['narrator_tag']}
        run, words = [], 0
if run:
    blocks[letters[len(blocks)]] = {'lines': run, 'tag': src_plan['narrator_tag']}

(out / 'story').mkdir(parents=True, exist_ok=True)
(out / 'audio').mkdir(parents=True, exist_ok=True)
table = [f'# voice lines from {locked.name} (sha256 {sha}), delivery tags in square brackets only', '',
         '| # | Кто | Текст EN |', '|---|---|---|'] + [f'| {i} | N | {voiced[i]} |' for i in ids]
(out / 'story' / 'script-locked-v1.md').write_text('\n'.join(table) + '\n')
plan = {k: src_plan[k] for k in ('voice_id', 'model', 'settings', 'narrator', 'narrator_tag')}
plan.update({'blocks': blocks, 'speakers': {}, 'pauses': {}, 'tail': 0.8, 'en_text': 'story/script-locked-v1.md', 'es_text': None,
             'source': {'locked': str(locked), 'sha256': sha, 'tags': tags}})
(out / 'audio' / 'voice-plan.json').write_text(json.dumps(plan, ensure_ascii=False, indent=1))
chars = sum(len(b['tag'] + ' '.join(voiced[i] for i in b['lines'])) for b in blocks.values())
print(json.dumps({'lines': len(ids), 'blocks': len(blocks), 'chars_one_take': chars, 'sha256': sha[:12]}))
