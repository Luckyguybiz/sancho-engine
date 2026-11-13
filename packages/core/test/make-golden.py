#!/usr/bin/env python3
"""Golden fixtures for packages/core: the old engine (tools/shots/shots.py) resolves real SHOTS plans; the TypeScript port
must give the same shots, notes and errors. Run when shots.py or rules.json change:
  python3 packages/core/test/make-golden.py "/Users/lucky/Roblox Истории Claude"
"""
import copy, json, sys
from pathlib import Path

ROOT = Path(sys.argv[1] if len(sys.argv) > 1 else '/Users/lucky/Roblox Истории Claude')
SHOTS = ROOT / 'orchestration/sancho-engine/tools/shots'
sys.path.insert(0, str(SHOTS))
import shots as S  # noqa: E402

OUT = Path(__file__).resolve().parent / 'fixtures'
OUT.mkdir(exist_ok=True)
rules = json.loads((SHOTS / 'rules.json').read_text())
plans = sorted((ROOT / 'production').glob('*/shots/*.json'))
done = []
for p in plans + sorted((ROOT / 'production').glob('*/shots/build/*-v[0-9]*.json')):
    try:
        raw = json.loads(p.read_text())
    except Exception:
        continue
    if not isinstance(raw, dict) or 'shots' not in raw or 'voice_map' not in raw:
        continue
    base = p.parent.parent if p.parent.name == 'build' else p.parent
    vm_path = (base / raw['voice_map']).resolve()
    vm = json.loads(vm_path.read_text())
    words = [w for line in vm['lines'] for w in line['words']]
    tmp = OUT / '_tmp.json'
    d = copy.deepcopy(raw)
    d['voice_map'] = str(vm_path)
    tmp.write_text(json.dumps(d))
    try:
        ep = S.load(tmp)
        shots, errs = S.resolve(ep)
    except BaseException as e:
        print('skip', p, e)
        continue
    finally:
        tmp.unlink(missing_ok=True)
    name = f"{base.parent.name}--{p.stem}"
    fx = {'source': str(p.relative_to(ROOT)), 'plan': raw, 'words': [{'word': w['word'], 'start': w['start'], 'end': w['end']} for w in words],
          'rules': rules, 'expect': {'notes': ep['_notes'], 'errors': errs,
                                     'shots': [{k: v for k, v in s.items()} for s in shots]}}
    (OUT / f'{name}.json').write_text(json.dumps(fx, ensure_ascii=False, default=str))
    done.append(name)
print(len(done), 'fixtures:', ', '.join(done))
