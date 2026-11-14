#!/usr/bin/env python3
"""studio_assets.py: pixels and triangles of hub assets from the warehouse Studio (second instance, bridge 47813).

Studio does not hand catalog meshes and images to scripts (CreateEditable*Async: no permission), so:
  meshes   File > Export as glTF of clones of every needed mesh, MeshPart and union (one per asset), placed at the origin
           and named SX_<n>; the menu and the save sheet are driven through macOS Accessibility of that Studio process
           only (no keystrokes into the active window, the window stays in the background).
  images   ImageLabel 1:1 over the viewport on black and on white, CaptureService; alpha from the difference.

  studio_assets.py ui                                   print the windows and sheets of the warehouse Studio (to adapt)
  studio_assets.py gltf NEEDS.json OUTDIR [--only N]    -> OUTDIR/hub-export.glb and OUTDIR/hub-export-map.json
  studio_assets.py images NEEDS.json OUTDIR [--only N]  -> OUTDIR/<id>.png (skips the ones already there)
  studio_assets.py meshsizes NEEDS.json OUT.json         MeshSize of every needed mesh id (AssetService:CreateMeshPartAsync);
                                                        it also makes Studio download the mesh into its cache, where import-studio.ts finds it
  studio_assets.py materials OUTDIR [--studs 8] [--px 1024] [NAME ...]   flat-lit top views of material samples -> OUTDIR/<Material>.png
  studio_assets.py close                               close the warehouse Studio and make sure the process is gone (E20)
  studio_assets.py ccprobe OUTDIR                       unlit colour grid with the place grade on and off -> OUTDIR/cc-on.png, cc-off.png
  studio_assets.py matprobe OUTDIR [MATERIAL]            how a material's texture is anchored: top and front views of one part
                                                        moved, resized and turned (Brick by default) -> OUTDIR/<case>.png
  studio_assets.py separate LIST.json OUT.json          operands of CSG unions the library draws as boxes: a clone of each union
                                                        (by full name and position, or size for props) is separated with
                                                        Plugin:Separate and Plugin:Negate into its CSG tree (union, negate,
                                                        intersect, parts); operands in the union's frame
Run only while no engine recording is going (pgrep -f "studio_rec.py rec") and after `wh.py open`.
"""
import json, os, re, subprocess, sys, time
from pathlib import Path

W = Path('/Users/lucky/Roblox Истории Claude/orchestration/sancho-engine/tools/warehouse')
sys.path.insert(0, str(W))
import wh  # noqa: E402  (bridge 47813, state ~/.cache/studio-wh/state.json)

HOME = Path.home()


def lua_str(text):
    """A Luau string literal for any text: printable ASCII stays, everything else becomes \\ddd byte escapes."""
    out = []
    for b in text.encode('utf-8'):
        out.append(chr(b) if 32 <= b < 127 and b not in (34, 92) else f'\\{b:03d}')
    return '"' + ''.join(out) + '"'


def osa(script):
    r = subprocess.run(['osascript', '-e', script], capture_output=True, text=True, timeout=60)
    if r.returncode:
        raise SystemExit('osascript: ' + r.stderr.strip())
    return r.stdout.strip()


def proc():
    pid = wh.state().get('pid')
    if not pid:
        raise SystemExit('склад Studio не открыт: wh.py open')
    return f'(first process whose unix id is {pid})'


def cmd_ui():
    p = proc()
    print(osa(f'tell application "System Events" to tell {p} to get {{name, role description}} of every UI element of every window'))
    print(osa(f'tell application "System Events" to tell {p} to get name of every window'))
    try:
        print(osa(f'tell application "System Events" to tell {p} to get {{role description, name, value}} of every UI element of sheet 1 of window 1'))
    except SystemExit as e:
        print('нет листа:', e)


CLONE = r'''
local H = game:GetService("HttpService")
local spec = H:JSONDecode(__SPEC__)
local want = {}
for _, s in spec do want[s.path] = s.name end
local folder = workspace:FindFirstChild("SanchoExport") or Instance.new("Folder")
folder.Name = "SanchoExport" folder.Parent = workspace
folder:ClearAllChildren()
local found, res = 0, {}
local function scan(root)
  for _, x in root:GetDescendants() do
    local n = want[x:GetFullName()]
    if n and x:IsA("BasePart") then
      local c = x:Clone()
      for _, k in c:GetChildren() do if k:IsA("JointInstance") or k:IsA("Constraint") or k:IsA("WeldConstraint") then k:Destroy() end end
      c.Name = n c.Anchored = true c.CFrame = CFrame.new() c.Transparency = 0 c.Parent = folder
      found += 1
      res[n] = {size = {c.Size.X, c.Size.Y, c.Size.Z}, cls = c.ClassName}
      local ok, ms = pcall(function() return x.MeshSize end) if ok and ms then res[n].meshSize = {ms.X, ms.Y, ms.Z} end
      want[x:GetFullName()] = nil
    end
  end
end
scan(game:GetService("ServerStorage")) scan(workspace)
game:GetService("Selection"):Set(folder:GetChildren())
local missing = {} for p, _ in want do table.insert(missing, p) end
res.__missing = missing
out(H:JSONEncode(res))
'''


def cmd_gltf(needs, outdir, only=None):
    n = json.loads(Path(needs).read_text())
    src = [*({'key': k, 'path': p} for k, p in n['sources']['meshes'].items()), *({'key': k, 'path': p} for k, p in n['sources']['unions'].items())]
    if only:
        src = src[:only]
    spec = [{'name': f'SX_{i}', 'path': s['path'], 'key': s['key']} for i, s in enumerate(src)]
    outdir = Path(outdir); outdir.mkdir(parents=True, exist_ok=True)
    r = wh.call(CLONE.replace('__SPEC__', lua_str(json.dumps(spec))), 300)
    info = json.loads(r.strip().splitlines()[-1])
    missing = info.pop('__missing', [])
    print(f'клонов {len(info)} из {len(spec)}, не найдено {len(missing)}')
    mapping = {s['name']: {**s, **info.get(s['name'], {})} for s in spec if s['name'] in info}
    (outdir / 'hub-export-map.json').write_text(json.dumps({'items': mapping, 'missing': missing}, ensure_ascii=False, indent=1))
    marker = time.time()
    name = f'sancho-export-{int(marker)}'
    p = proc()
    osa(f'tell application "System Events" to tell {p} to click menu item "Export as glTF" of menu "File" of menu bar 1')
    # the save panel appears as a sheet or a window of the same process; set the name field and press Save
    for _ in range(60):
        time.sleep(0.5)
        try:
            osa(f'tell application "System Events" to tell {p} to set value of text field 1 of sheet 1 of window 1 to "{name}"')
            osa(f'tell application "System Events" to tell {p} to click (first button of sheet 1 of window 1 whose name is "Save" or name is "Export")')
            break
        except SystemExit:
            try:
                osa(f'tell application "System Events" to tell {p} to set value of text field 1 of window 1 to "{name}"')
                osa(f'tell application "System Events" to tell {p} to click (first button of window 1 whose name is "Save" or name is "Export")')
                break
            except SystemExit:
                continue
    else:
        raise SystemExit('окно сохранения не появилось: studio_assets.py ui покажет, что открыто')
    for _ in range(600):
        time.sleep(0.5)
        hits = [q for d in (HOME / 'Documents', HOME / 'Desktop', HOME / 'Downloads', HOME) if d.exists() for q in d.glob(name + '*') if q.stat().st_mtime >= marker - 1]
        if hits:
            f = max(hits, key=lambda q: q.stat().st_mtime)
            size = -1
            while f.stat().st_size != size:
                size = f.stat().st_size; time.sleep(1)
            dest = outdir / ('hub-export' + f.suffix)
            f.replace(dest)
            print('экспорт:', dest, dest.stat().st_size, 'байт')
            return
    raise SystemExit('файл экспорта не найден')


SHOW = r'''
local SG = game:GetService("StarterGui")
SG.ShowDevelopmentGui = true
local g = SG:FindFirstChild("SanchoCap") or Instance.new("ScreenGui")
g.Name = "SanchoCap" g.IgnoreGuiInset = true g.DisplayOrder = 1000 g.Parent = SG
local bg = g:FindFirstChild("Bg") or Instance.new("Frame")
bg.Name = "Bg" bg.Size = UDim2.fromScale(1, 1) bg.BorderSizePixel = 0 bg.Parent = g
bg.BackgroundColor3 = __BG__
local im = bg:FindFirstChild("Im") or Instance.new("ImageLabel")
im.Name = "Im" im.BackgroundTransparency = 1 im.ScaleType = Enum.ScaleType.Stretch im.Parent = bg
im.Image = __ID__
im.Size = UDim2.fromOffset(__W__, __H__) im.Position = UDim2.fromOffset(0, 0)
game:GetService("ContentProvider"):PreloadAsync({im})
local R = game:GetService("RunService") for _ = 1, 8 do R.Heartbeat:Wait() end
out(tostring(im.IsLoaded) .. " " .. workspace.CurrentCamera.ViewportSize.X .. " " .. workspace.CurrentCamera.ViewportSize.Y)
'''
SHOT = '''local R = game:GetService("RunService") game:GetService("Selection"):Set({}) for _ = 1, 4 do R.Heartbeat:Wait() end
local done = false game:GetService("CaptureService"):CaptureScreenshot(function() done = true end)
local s = os.clock() repeat R.Heartbeat:Wait() until done or os.clock() - s > 20 out(tostring(done))'''
HIDE = 'local g = game:GetService("StarterGui"):FindFirstChild("SanchoCap") if g then g:Destroy() end out("ok")'


def grab():
    from PIL import Image
    import numpy as np
    pid = wh.state().get('pid')
    before = {q.name for q in wh.CAP.iterdir()}
    wh.call(SHOT, 60)
    for _ in range(300):
        c = [q for q in wh.CAP.iterdir() if q.name not in before and q.name.startswith(f'wob-{pid}')]
        if c:
            f = max(c, key=lambda q: q.stat().st_mtime)
            if f.read_bytes()[-8:-4] == b'IEND':
                img = np.asarray(Image.open(f).convert('RGB')).astype(np.float32)
                f.unlink()
                return img
        time.sleep(0.05)
    raise SystemExit('нет файла снимка')


def capture(asset, out, w, h):
    from PIL import Image
    import numpy as np
    shots, vp, loaded = [], None, 'false'
    for bg in ('Color3.new(0, 0, 0)', 'Color3.new(1, 1, 1)'):
        r = wh.call(SHOW.replace('__BG__', bg).replace('__ID__', lua_str(asset)).replace('__W__', str(int(w))).replace('__H__', str(int(h))), 120)
        loaded, vx, vy = r.strip().split()[-3:]
        vp = (float(vx), float(vy))
        shots.append(grab())
    wh.call(HIDE)
    blk, wht = shots
    k = blk.shape[1] / vp[0]
    n, m = int(round(w * k)), int(round(h * k))
    blk, wht = blk[:m, :n], wht[:m, :n]
    a = np.clip(1 - (wht - blk).mean(axis=2) / 255.0, 0, 1)
    rgb = np.where(a[..., None] > 1e-3, blk / np.maximum(a[..., None], 1e-3), 0)
    Image.fromarray(np.dstack([np.clip(rgb, 0, 255), a * 255]).astype(np.uint8), 'RGBA').save(out)
    return loaded == 'true'


SHOWN = r'''
local SG = game:GetService("StarterGui")
SG.ShowDevelopmentGui = true
local g = SG:FindFirstChild("SanchoCap") or Instance.new("ScreenGui")
g.Name = "SanchoCap" g.IgnoreGuiInset = true g.DisplayOrder = 1000 g.Parent = SG
local bg = g:FindFirstChild("Bg") or Instance.new("Frame")
bg.Name = "Bg" bg.Size = UDim2.fromScale(1, 1) bg.BorderSizePixel = 0 bg.Parent = g
bg.BackgroundColor3 = __BG__
for _, c in bg:GetChildren() do c:Destroy() end
local H = game:GetService("HttpService")
local ids = H:JSONDecode(__IDS__)
local list = {}
for i, id in ids do
  local im = Instance.new("ImageLabel") im.BackgroundTransparency = 1 im.ScaleType = Enum.ScaleType.Stretch im.Image = id
  im.Size = UDim2.fromOffset(__C__, __C__) im.Position = UDim2.fromOffset(((i - 1) % __COLS__) * (__C__ + 8), math.floor((i - 1) / __COLS__) * (__C__ + 8))
  im.Parent = bg table.insert(list, im)
end
game:GetService("ContentProvider"):PreloadAsync(list)
local R = game:GetService("RunService") for _ = 1, 10 do R.Heartbeat:Wait() end
local ok = {} for _, im in list do table.insert(ok, im.IsLoaded and 1 or 0) end
out(H:JSONEncode(ok) .. " " .. workspace.CurrentCamera.ViewportSize.X .. " " .. workspace.CurrentCamera.ViewportSize.Y)
'''


def capture_batch(ids, outs, cell=256, cols=4):
    """Up to cols x 2 images per pair of screenshots (black, then white background); each cell saved with alpha."""
    from PIL import Image
    import numpy as np
    shots, vp, loaded = [], None, []
    for bg in ('Color3.new(0, 0, 0)', 'Color3.new(1, 1, 1)'):
        code = (SHOWN.replace('__BG__', bg).replace('__IDS__', lua_str(json.dumps(ids)))
                .replace('__C__', str(int(cell))).replace('__COLS__', str(int(cols))))
        r = wh.call(code, 180).strip().splitlines()[-1]
        flags, vx, vy = r.rsplit(' ', 2)
        loaded = json.loads(flags)
        vp = (float(vx), float(vy))
        shots.append(grab())
    wh.call(HIDE)
    blk, wht = shots
    k = blk.shape[1] / vp[0]
    for i, out in enumerate(outs):
        x0, y0 = int(round((i % cols) * (cell + 8) * k)), int(round((i // cols) * (cell + 8) * k))
        n = int(round(cell * k))
        b, w = blk[y0:y0 + n, x0:x0 + n], wht[y0:y0 + n, x0:x0 + n]
        a = np.clip(1 - (w - b).mean(axis=2) / 255.0, 0, 1)
        rgb = np.where(a[..., None] > 1e-3, b / np.maximum(a[..., None], 1e-3), 0)
        Image.fromarray(np.dstack([np.clip(rgb, 0, 255), a * 255]).astype(np.uint8), 'RGBA').save(out)
    return [bool(x) for x in loaded]


STAGE = r'''
-- a sample far from every zone, flat light, no grade; the old Lighting values come back with __RESTORE__
local L = game:GetService("Lighting")
shared.SanchoSaved = shared.SanchoSaved or {Ambient = L.Ambient, OutdoorAmbient = L.OutdoorAmbient, Brightness = L.Brightness,
  EnvironmentDiffuseScale = L.EnvironmentDiffuseScale, EnvironmentSpecularScale = L.EnvironmentSpecularScale, ExposureCompensation = L.ExposureCompensation,
  GlobalShadows = L.GlobalShadows, effects = {}}
for _, e in L:GetChildren() do if e:IsA("PostEffect") or e:IsA("Atmosphere") then shared.SanchoSaved.effects[e] = e:IsA("PostEffect") and e.Enabled or e.Parent; if e:IsA("PostEffect") then e.Enabled = false else e.Parent = nil end end end
L.Ambient = Color3.new(1, 1, 1) L.OutdoorAmbient = Color3.new(1, 1, 1) L.Brightness = 0 L.EnvironmentDiffuseScale = 0 L.EnvironmentSpecularScale = 0
L.ExposureCompensation = 0 L.GlobalShadows = false
-- the best edit quality while sampling (a background window drew the material's textures at a low resolution)
pcall(function() if shared.SanchoSaved.quality == nil then shared.SanchoSaved.quality = settings().Rendering.EditQualityLevel end settings().Rendering.EditQualityLevel = Enum.QualityLevel.Level21 end)
local f = workspace:FindFirstChild("SanchoMat") or Instance.new("Folder") f.Name = "SanchoMat" f.Parent = workspace f:ClearAllChildren()
local p = Instance.new("Part") p.Anchored = true p.Size = Vector3.new(64, 1, 64) p.CFrame = CFrame.new(0, 5000, 0) p.Color = Color3.new(1, 1, 1)
p.Material = Enum.Material[__MAT__] p.TopSurface = Enum.SurfaceType.Smooth p.Parent = f
local cam = workspace.CurrentCamera cam.FieldOfView = __FOV__
-- __STUDS__ studs across the viewport height: distance = half of it / tan(fov / 2); a close camera gets the material's
-- finest textures (a flat part seen straight down keeps one scale at any field of view)
cam.CFrame = CFrame.new(Vector3.new(0, 5000.5 + (__STUDS__ / 2) / math.tan(math.rad(__FOV__ / 2)), 0), Vector3.new(0, 5000.5, 0)) * CFrame.Angles(0, 0, 0)
game:GetService("ContentProvider"):PreloadAsync({p})
local R = game:GetService("RunService") for _ = 1, __WAIT__ do R.Heartbeat:Wait() end
out("ok " .. cam.ViewportSize.X .. " " .. cam.ViewportSize.Y)
'''
RESTORE = r'''
local L = game:GetService("Lighting") local s = shared.SanchoSaved
if s then
  for k, v in s do if k ~= "effects" and k ~= "quality" then L[k] = v end end
  if s.quality ~= nil then pcall(function() settings().Rendering.EditQualityLevel = s.quality end) end
  for e, v in s.effects do if e:IsA("PostEffect") then e.Enabled = v else e.Parent = v end end
  shared.SanchoSaved = nil
end
for _, n in {"SanchoMat", "SanchoCC", "SanchoExport"} do local f = workspace:FindFirstChild(n) if f then f:Destroy() end end
out("restored")
'''
PROBE = r'''
-- one part far from every zone, flat light as STAGE; view straight at its top (face "top") or its front (face "front")
local f = workspace:FindFirstChild("SanchoMat") f:ClearAllChildren()
local p = Instance.new("Part") p.Anchored = true p.Color = Color3.new(1, 1, 1) p.Material = Enum.Material[__MAT__]
p.TopSurface = Enum.SurfaceType.Smooth p.FrontSurface = Enum.SurfaceType.Smooth
local sz = __SIZE__
p.Size = Vector3.new(sz[1], sz[2], sz[3])
p.CFrame = CFrame.new(__DX__, 5000, 0) * CFrame.Angles(0, math.rad(__ROT__), 0)
p.Parent = f
local cam = workspace.CurrentCamera cam.FieldOfView = 20
local d = 8 / math.tan(math.rad(10))
if __FACE__ == "top" then cam.CFrame = CFrame.new(Vector3.new(0, 5000 + sz[2] / 2 + d, 0), Vector3.new(0, 5000 + sz[2] / 2, 0))
else cam.CFrame = CFrame.new(Vector3.new(0, 5000, -sz[3] / 2 - d), Vector3.new(0, 5000, -sz[3] / 2)) end
game:GetService("ContentProvider"):PreloadAsync({p})
local R = game:GetService("RunService") for _ = 1, 20 do R.Heartbeat:Wait() end
out("ok")
'''
PROBE_CASES = [
    # name, size, dx, rotation about Y, face
    ('top-base', [64, 1, 64], 0, 0, 'top'), ('top-dx1', [64, 1, 64], 1, 0, 'top'), ('top-dx2_5', [64, 1, 64], 2.5, 0, 'top'),
    ('top-size65', [65, 1, 64], 0, 0, 'top'), ('top-size66', [66, 1, 64], 0, 0, 'top'), ('top-rot90', [64, 1, 64], 0, 90, 'top'),
    ('front-base', [64, 64, 1], 0, 0, 'front'), ('front-dx1', [64, 64, 1], 1, 0, 'front'), ('front-size65', [65, 64, 1], 0, 0, 'front'),
    ('front-h65', [64, 65, 1], 0, 0, 'front'),
]


def cmd_matprobe(outdir, mat='Brick'):
    import numpy as np
    from PIL import Image
    if not re.fullmatch(r'[A-Za-z]+', mat):
        raise SystemExit(f'недопустимое имя материала {mat!r}')
    outdir = Path(outdir); outdir.mkdir(parents=True, exist_ok=True)
    try:
        wh.call(STAGE.replace('__MAT__', lua_str(mat)).replace('__STUDS__', '16').replace('__FOV__', '20').replace('__WAIT__', '20'), 120)
        for name, size, dx, rot, face in PROBE_CASES:
            code = (PROBE.replace('__MAT__', lua_str(mat)).replace('__SIZE__', '{' + ','.join(map(str, size)) + '}')
                    .replace('__DX__', str(dx)).replace('__ROT__', str(rot)).replace('__FACE__', lua_str(face)))
            wh.call(code, 120)
            img = grab()
            h, w = img.shape[:2]
            c = img[:, (w - h) // 2:(w - h) // 2 + h]
            Image.fromarray(np.clip(c, 0, 255).astype(np.uint8)).resize((512, 512), Image.LANCZOS).save(outdir / f'{mat}-{name}.png')
            print(mat, name, flush=True)
        (outdir / f'{mat}-probe.json').write_text(json.dumps({'studs': 16, 'cases': PROBE_CASES}, indent=1))
    finally:
        print(wh.call(RESTORE, 60).strip())


HUB_MATERIALS = ['SmoothPlastic', 'Plastic', 'Wood', 'WoodPlanks', 'Brick', 'Concrete', 'Slate', 'Grass', 'Asphalt', 'Fabric', 'Metal', 'DiamondPlate',
                 'Marble', 'Granite', 'Sand', 'Pebble', 'Ice', 'Cobblestone', 'CorrodedMetal', 'Foil', 'Pavement', 'Basalt', 'Carpet', 'Plaster', 'RoofShingles']


def cmd_materials(outdir, names, studs=16, px=512):
    """Top views of material samples: `studs` studs across the square (8 is one tile of most materials, so it repeats
    without a seam), saved at `px` pixels. The detail is the viewport's: a crop smaller than px is said, not hidden."""
    import numpy as np
    from PIL import Image
    outdir = Path(outdir); outdir.mkdir(parents=True, exist_ok=True)
    try:
        for m in names or HUB_MATERIALS:
            if not re.fullmatch(r'[A-Za-z]+', m):
                raise SystemExit(f'недопустимое имя материала {m!r}')
            # a fine capture: a close, wide camera and four seconds for the material's textures to load
            fov, wait = ('20', '20') if studs >= 16 else ('70', '240')
            r = wh.call(STAGE.replace('__MAT__', lua_str(m)).replace('__STUDS__', str(int(studs))).replace('__FOV__', fov).replace('__WAIT__', wait), 120)
            img = grab()
            h, w = img.shape[:2]
            c = img[:, (w - h) // 2:(w - h) // 2 + h]  # square: studs x studs
            note = '' if h >= px else f' (снято {h} пикселей, растянуто до {px})'
            Image.fromarray(np.clip(c, 0, 255).astype(np.uint8)).resize((px, px), Image.LANCZOS).save(outdir / f'{m}.png')
            print(m, r.strip().splitlines()[-1], f'{h / studs:.0f} пикселей на студ{note}', flush=True)
        (outdir / 'materials.json').write_text(json.dumps({'studs': studs, 'px': px, 'note': 'top view, white part, ambient 1, no sun, no post'}, indent=1))
    finally:
        print(wh.call(RESTORE, 60).strip())


CC = r'''
local L = game:GetService("Lighting")
for _, e in L:GetChildren() do if e:IsA("ColorCorrectionEffect") and e.Name == "SanchoGrade" then e.Enabled = __ON__ end end
local f = workspace:FindFirstChild("SanchoCC") or Instance.new("Folder") f.Name = "SanchoCC" f.Parent = workspace
if not f:FindFirstChild("Board") then
  local p = Instance.new("Part") p.Name = "Board" p.Anchored = true p.Size = Vector3.new(16, 16, 0.2) p.CFrame = CFrame.new(0, 5100, 0) p.Parent = f
  local g = Instance.new("SurfaceGui") g.Face = Enum.NormalId.Front g.SizingMode = Enum.SurfaceGuiSizingMode.PixelsPerStud g.PixelsPerStud = 32 g.LightInfluence = 0 g.Parent = p
  local n = 0
  for i = 0, 255 do
    local x = Instance.new("Frame") x.BorderSizePixel = 0 x.Size = UDim2.fromScale(1 / 16, 1 / 16) x.Position = UDim2.fromScale((i % 16) / 16, math.floor(i / 16) / 16)
    local r, gg, b
    if i < 216 then r = (i % 6) / 5 gg = (math.floor(i / 6) % 6) / 5 b = math.floor(i / 36) / 5 else local v = (i - 216) / 39 r, gg, b = v, v, v end
    x.BackgroundColor3 = Color3.new(r, gg, b) x.Parent = g
  end
end
local cam = workspace.CurrentCamera cam.FieldOfView = 20
cam.CFrame = CFrame.new(Vector3.new(0, 5100, -8 / math.tan(math.rad(10)) - 0.5), Vector3.new(0, 5100, 0))
local R = game:GetService("RunService") for _ = 1, 20 do R.Heartbeat:Wait() end
out("ok")
'''


def cmd_ccprobe(outdir):
    import numpy as np
    from PIL import Image
    outdir = Path(outdir); outdir.mkdir(parents=True, exist_ok=True)
    try:
        # flat light and no post or atmosphere first (STAGE), then only the place grade is switched on and off
        wh.call(STAGE.replace('__MAT__', lua_str('SmoothPlastic')).replace('__STUDS__', '16').replace('__FOV__', '20').replace('__WAIT__', '20'), 120)
        for on in ('false', 'true'):
            wh.call(CC.replace('__ON__', on), 120)
            img = grab()
            h, w = img.shape[:2]
            Image.fromarray(np.clip(img[:, (w - h) // 2:(w - h) // 2 + h], 0, 255).astype(np.uint8)).save(outdir / f'cc-{"on" if on == "true" else "off"}.png')
        print('cc', outdir)
    finally:
        wh.call('for _, e in game:GetService("Lighting"):GetChildren() do if e.Name == "SanchoGrade" then e.Enabled = true end end out("ok")')
        print(wh.call(RESTORE, 60).strip())


MESHSIZE = r'''
local H = game:GetService("HttpService")
local AS = game:GetService("AssetService")
local ids = H:JSONDecode(__IDS__)
local res = {}
local left = #ids
for _, id in ids do
  task.spawn(function()
    local ok, mp = pcall(function() return AS:CreateMeshPartAsync(Content.fromUri(id)) end)
    if ok and mp then local s = mp.MeshSize res[id] = {s.X, s.Y, s.Z} mp:Destroy() else res[id] = tostring(mp):sub(1, 80) end
    left -= 1
  end)
end
local t = os.clock() while left > 0 and os.clock() - t < 90 do task.wait(0.1) end
out(H:JSONEncode(res))
'''


def cmd_meshsizes(needs, out):
    ids = json.loads(Path(needs).read_text())['meshes']
    res = json.loads(Path(out).read_text()) if Path(out).exists() else {}
    todo = [i for i in ids if not isinstance(res.get(i), list)]
    for j in range(0, len(todo), 20):
        part = todo[j:j + 20]
        if j:
            time.sleep(3)  # the asset service throttles bursts: 40 at once failed after about 170
        r = wh.call(MESHSIZE.replace('__IDS__', lua_str(json.dumps(part))), 180).strip().splitlines()[-1]
        res.update(json.loads(r))
        Path(out).write_text(json.dumps(res, indent=1))
        ok = sum(1 for i in part if isinstance(res.get(i), list))
        print(f'сетки {j + len(part)}/{len(todo)}: размер есть у {ok} из {len(part)}', flush=True)


SEPARATE = r'''
local P = PluginManager():CreatePlugin()
local H = game:GetService("HttpService")
local want = H:JSONDecode(__LIST__)
local index = {}
local function scan(root) for _, d in root:GetDescendants() do if d:IsA("PartOperation") then local k = d:GetFullName() index[k] = index[k] or {} table.insert(index[k], d) end end end
scan(workspace)
local wh = game.ServerStorage:FindFirstChild("WH")
if wh and wh:FindFirstChild("Props") then scan(wh.Props) end
local function near(a, b) return math.abs(a[1] - b.X) + math.abs(a[2] - b.Y) + math.abs(a[3] - b.Z) end
local function pick(w)
  local best, bd = nil, 0.1
  for _, d in index[w.path] or {} do
    local e = w.pos and near(w.pos, d.Position) or near(w.size, d.Size)
    if e < bd then best, bd = d, e end
  end
  return best
end
local function rgb(c) return { math.floor(c.R * 255 + 0.5), math.floor(c.G * 255 + 0.5), math.floor(c.B * 255 + 0.5) } end
-- the CSG tree of a union, operands in the frame of the top union u: union and intersect nodes come from Separate,
-- a negated operand from Negate (it gives back the part or the union it negated)
local count
local ucf
local function tree(u, x)
  count += 1
  if count > 600 then error("too many operands") end
  if x:IsA("NegateOperation") then
    local res = P:Negate({ x })
    local kids = {}
    for _, r in res do table.insert(kids, tree(u, r)) end
    return { kind = "negate", children = kids }
  elseif x:IsA("UnionOperation") or x:IsA("IntersectOperation") then
    local kind = x:IsA("IntersectOperation") and "intersect" or "union"
    local res = P:Separate({ x })
    local kids = {}
    for _, r in res do table.insert(kids, tree(u, r)) end
    return { kind = kind, children = kids }
  else
    local shape = x.ClassName
    if x:IsA("Part") then shape = x.Shape.Name end
    local leaf = { kind = "part", cls = x.ClassName, shape = shape, cf = { ucf:ToObjectSpace(x.CFrame):GetComponents() }, size = { x.Size.X, x.Size.Y, x.Size.Z },
      color = rgb(x.Color), material = x.Material.Name, transparency = x.Transparency, meshId = x:IsA("MeshPart") and x.MeshId or nil }
    x:Destroy()
    return leaf
  end
end
for _, w in want do
  local u = pick(w)
  local rec = { path = w.path, pos = w.pos, size = w.size }
  if not u then rec.error = "not found"
  else
    rec.usePartColor = u.UsePartColor
    local c = u:Clone()
    c.Parent = workspace
    count = 0
    ucf = u.CFrame
    local ok, t = pcall(tree, u, c)
    if not ok then
      -- some clones fail to separate (CSG error -6); the copy of the place is never saved, so try the union itself
      count = 0
      ok, t = pcall(tree, u, u)
    end
    if ok then rec.tree = t else rec.error = tostring(t) end
    for _, d in workspace:GetChildren() do if d:GetAttribute("SanchoSep") then d:Destroy() end end
    if c.Parent then c:Destroy() end
  end
  out(H:JSONEncode(rec))
end
'''


def cmd_separate(lst, out):
    items = json.loads(Path(lst).read_text())
    res = json.loads(Path(out).read_text()) if Path(out).exists() else []
    done = {(r['path'], json.dumps(r.get('pos')), json.dumps(r.get('size'))) for r in res if 'tree' in r}
    todo = [w for w in items if (w['path'], json.dumps(w.get('pos')), json.dumps(w.get('size'))) not in done]
    for j in range(0, len(todo), 25):
        part = todo[j:j + 25]
        lines = wh.call(SEPARATE.replace('__LIST__', lua_str(json.dumps(part))), 300).strip().splitlines()
        got = [json.loads(x) for x in lines if x.startswith('{')]
        res += got
        Path(out).write_text(json.dumps(res))
        bad = sum(1 for r in got if r.get('error') or not r.get('tree'))
        print(f'объединения {j + len(part)}/{len(todo)}: разобрано {len(got) - bad}, без операндов {bad}', flush=True)


def key(asset):
    """Same file stem as packages/assets/src/keys.ts libraryKey: the numeric id, else a plain sanitised name."""
    m = re.search(r'(?:id=|rbxassetid://)(\d+)', asset)
    if m:
        return m.group(1)
    k = re.sub(r'[^A-Za-z0-9._-]+', '_', asset.replace('rbxasset://', ''))
    return re.sub(r'^\.+', '_', k)


def inside(root, name):
    root = Path(root).resolve()
    f = (root / name).resolve()
    if f != root and root not in f.parents:
        raise SystemExit(f'путь вне папки: {name}')
    return f


def cmd_images(needs, outdir, only=None):
    n = json.loads(Path(needs).read_text())
    ids = n['images'][:only] if only else n['images']
    outdir = Path(outdir); outdir.mkdir(parents=True, exist_ok=True)
    clothing = set(n.get('clothing', []))
    bad = []
    todo = [a for a in ids if not inside(outdir, f'{key(a)}.png').exists()]
    # clothing templates one by one at their own size (585 x 559 GUI px, 2x on Retina); the rest 8 at a time, 256 GUI px
    for i, asset in enumerate([a for a in todo if a in clothing]):
        t = time.time()
        ok = capture(asset, inside(outdir, f'{key(asset)}.png'), 585, 559)
        if not ok:
            bad.append(asset)
        print(f'одежда {i + 1} {asset} {"ok" if ok else "НЕ ЗАГРУЗИЛОСЬ"} {time.time() - t:.1f} с', flush=True)
    rest = [a for a in todo if a not in clothing]
    for j in range(0, len(rest), 8):
        t = time.time()
        part = rest[j:j + 8]
        ok = capture_batch(part, [inside(outdir, f'{key(a)}.png') for a in part])
        bad += [a for a, o in zip(part, ok) if not o]
        print(f'картинки {j + len(part)}/{len(rest)} {sum(ok)} из {len(part)} {time.time() - t:.1f} с', flush=True)
    (outdir / 'images-report.json').write_text(json.dumps({'not_loaded': bad}, indent=1))


def cmd_close():
    """Close the warehouse Studio this tool opened and make sure it is gone (DEFECTS E20): studio_rec.py close does not
    know a Studio that wh.py open recorded (twice on 15 Nov it stayed). Then a quit to Studio when no other Studio runs,
    and as the last step the end of that pid only (the place is an unsaved copy). Never another Studio."""
    import signal
    pid = wh.state().get('pid')
    if not pid:
        print('склад Studio не открыт'); return
    alive = lambda: subprocess.run(['kill', '-0', str(pid)], capture_output=True).returncode == 0
    def wait(n):
        for _ in range(n):
            if not alive(): return True
            time.sleep(1)
        return not alive()
    subprocess.run(['python3', str(W.parent / 'studio-rec' / 'studio_rec.py'), 'close'], cwd=str(W.parents[3]), timeout=120)
    how = 'studio_rec.py close'
    if not wait(15):
        others = [p for p in subprocess.run(['pgrep', '-f', 'RobloxStudio -task'], capture_output=True, text=True).stdout.split() if p != str(pid)]
        if not others:
            subprocess.run(['osascript', '-e', 'tell application "RobloxStudio" to quit'], capture_output=True, timeout=20)
            how = 'выход через AppleScript'
        if not wait(10):
            os.kill(pid, signal.SIGKILL); how = 'принудительно (свой pid)'
            wait(5)
    if alive():
        raise SystemExit(f'Studio {pid} не закрылась')
    print(f'Studio {pid} закрыта: {how}')


def main():
    a = sys.argv[1:]
    only = int(a[a.index('--only') + 1]) if '--only' in a else None
    if a and subprocess.run(['pgrep', '-f', 'studio_rec.py rec'], capture_output=True).stdout.strip():
        raise SystemExit('идёт запись движка: подожди, пока она закончится')
    if not a:
        print(__doc__)
    elif a[0] == 'ui':
        cmd_ui()
    elif a[0] == 'close':
        cmd_close()
    elif a[0] == 'gltf':
        cmd_gltf(a[1], a[2], only)
    elif a[0] == 'images':
        cmd_images(a[1], a[2], only)
    elif a[0] == 'meshsizes':
        cmd_meshsizes(a[1], a[2])
    elif a[0] == 'materials':
        # materials OUTDIR [--studs 8] [--px 1024] [NAME ...]
        rest, studs, px = a[2:], 16, 512
        while rest and rest[0] in ('--studs', '--px'):
            if rest[0] == '--studs': studs = int(rest[1])
            else: px = int(rest[1])
            rest = rest[2:]
        cmd_materials(a[1], rest, studs, px)
    elif a[0] == 'ccprobe':
        cmd_ccprobe(a[1])
    elif a[0] == 'matprobe':
        cmd_matprobe(a[1], *(a[2:3] or []))
    elif a[0] == 'separate':
        cmd_separate(a[1], a[2])
    else:
        print(__doc__)


if __name__ == '__main__':
    main()
