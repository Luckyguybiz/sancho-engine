#!/usr/bin/env python3
"""Studio side of the bake backend, for the app's own Studio (second instance, ~/.cache/studio-app/state.json).

  push_bake.py setup  PLAN.json                 dress the plan's actors (shots.py setup, the same dressing as the old path)
  push_bake.py old    PLAN.json OUT.luau         the old engine's driver for the same plan (for the reference recording)
  push_bake.py push   BAKED.json OUT.luau        install player.luau, init it, upload the baked frames, write the driver
Then record each driver with studio-rec:  STUDIO_REC_STATE=... studio_rec.py rec DRIVER.luau OUT.mp4
"""
import hashlib, json, os, sys, time
from pathlib import Path

os.environ.setdefault('STUDIO_REC_STATE', str(Path.home() / '.cache/studio-app/state.json'))
ROOT = Path(os.environ.get('SANCHO_PROJECT_ROOT', '/Users/lucky/Roblox Истории Claude'))
TOOLS = ROOT / 'orchestration/sancho-engine/tools'
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS / 'shots'))
sys.path.insert(0, str(TOOLS / 'studio-rec'))
import shots as S  # noqa: E402
import sbg  # noqa: E402


def lua(code, timeout=600):
    st = sbg.B.state()
    if 'sancho-render' not in (st.get('place_name') or ''):
        raise SystemExit(f'the app Studio state points to {st.get("place_name")}: refusing (only the sancho-render copy)')
    return sbg.B.lua(code, timeout)


def module(name, src):
    return f'''local o = game.ServerStorage:FindFirstChild("{name}") if o then o:Destroy() end
local m = Instance.new("ModuleScript") m.Name = "{name}" m.Source = {S.long_string(src)} m.Parent = game.ServerStorage
'''


def cmd_setup(plan):
    print(lua(S.setup_code(S.load(plan))))


def cmd_old(plan, out):
    Path(out).write_text(S.driver(S.load(plan)))
    print('old driver ->', out, hashlib.sha256(Path(plan).read_bytes()).hexdigest()[:12])


def cmd_push(baked, out, chunk=12):
    d = json.loads(Path(baked).read_text())
    hdr, frames = d['header'], d['frames']
    t = time.time()
    code = (module('SanchoBakeRig', (TOOLS / 'staging-lib/StagingRig.luau').read_text())
            + module('SanchoBakeLook', (ROOT / 'library/scene/SanchoLook.luau').read_text())
            + module('SanchoBakePlayer', (HERE.parent / 'src/player.luau').read_text())
            + f'''local P = require(game.ServerStorage.SanchoBakePlayer)
shared.SanchoBake = P
P.reset()
return P.init(game:GetService("HttpService"):JSONDecode({S.long_string(json.dumps(hdr))}), require(game.ServerStorage.SanchoBakeRig), require(game.ServerStorage.SanchoBakeLook))
''')
    print(lua(code))
    for k in range(0, len(frames), chunk):
        n = lua(f'return shared.SanchoBake.load({S.long_string(json.dumps(frames[k:k + chunk]))})')
    print(f'{n.strip()} frames in Studio, {time.time() - t:.1f} s')
    Path(out).write_text(f'shared.StudioRec = {{frame = function(t) return shared.SanchoBake.frame(t) end, duration = {hdr["duration"]}}}\n'
                         f'return "bake driver ready " .. shared.SanchoBake.count()\n')
    print('bake driver ->', out)


if __name__ == '__main__':
    a = sys.argv[1:]
    {'setup': lambda: cmd_setup(a[1]), 'old': lambda: cmd_old(a[1], a[2]), 'push': lambda: cmd_push(a[1], a[2])}.get(a[0] if a else '', lambda: print(__doc__))()
