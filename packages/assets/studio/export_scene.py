#!/usr/bin/env python3
"""Export a shot of a SHOTS plan from Roblox Studio into neutral files for the own renderer (proof, part C step 1).

Runs only in the app's own Studio (second instance, state ~/.cache/studio-app/state.json, opened on a COPY of the hub):
  export_scene.py setup  PLAN_REF            dress the actors (shots.py setup) and start the plan driver (shots.py modules)
  export_scene.py frames PLAN_REF OUT T...   R.frame(T) for every T, dump camera, lighting and every visible part to OUT/frame-T.json
  export_scene.py assets OUT                 meshes (EditableMesh) and images (EditableImage) used by the frames -> OUT/assets
  export_scene.py probe ID...                which content can be read (mesh or image, size, error)

PLAN_REF: price-argon-009/probe-15s@v7 (snapshot) or a plan id. Nothing is saved into any place file.
"""
import base64, json, os, sys, time
from pathlib import Path

os.environ.setdefault('STUDIO_REC_STATE', str(Path.home() / '.cache/studio-app/state.json'))
HERE = Path(__file__).resolve().parent
APP = HERE.parent
sys.path.insert(0, str(APP / 'core'))
import sancho_core as C  # noqa: E402
sys.path.insert(0, str(C.TOOLS / 'studio-rec'))
import sbg  # noqa: E402

S = C.S


def lua(code, timeout=600):
    st = sbg.B.state()
    if 'sancho-render' not in (st.get('place_name') or ''):
        raise SystemExit(f'own Studio state points to {st.get("place_name")}: refusing to run (only the sancho-render copy)')
    return sbg.B.lua(code, timeout)


def plan(ref):
    p = C._resolve_ref(ref)
    return S.load(C._materialize(p))


def cmd_setup(ref):
    ep = plan(ref)
    t = time.time()
    print(lua(S.setup_code(ep)))
    code = S.modules_code(S.timeline(ep)) + 'shared.SA = {R = R, TL = TL}\nreturn "driver ready " .. TL.duration\n'
    print(lua(code))
    print(f'setup {time.time() - t:.1f} s')


DUMP = r'''
local R = shared.SA.R
local T = __T__
local si = R.frame(T)
local RS = game:GetService("RunService") RS.Heartbeat:Wait()
local H = game:GetService("HttpService")
local cam = workspace.CurrentCamera
local function cf(c) return {c:GetComponents()} end
local function col(c) return {math.floor(c.R * 255 + 0.5), math.floor(c.G * 255 + 0.5), math.floor(c.B * 255 + 0.5)} end
local function v3(v) return {v.X, v.Y, v.Z} end
local function try(f) local ok, v = pcall(f) if ok then return v end return nil end
local eye, look = cam.CFrame.Position, cam.CFrame.LookVector
local out = {t = T, shot = si, camera = {cf = cf(cam.CFrame), fov = cam.FieldOfView, vp = {cam.ViewportSize.X, cam.ViewportSize.Y}}, parts = {}, chars = {}}
local L = game:GetService("Lighting")
local li = {sun = v3(L:GetSunDirection()), moon = v3(L:GetMoonDirection()), effects = {}}
for _, k in {"ClockTime", "GeographicLatitude", "Brightness", "EnvironmentDiffuseScale", "EnvironmentSpecularScale", "ExposureCompensation", "ShadowSoftness", "GlobalShadows", "FogStart", "FogEnd"} do li[k] = try(function() return L[k] end) end
for _, k in {"Ambient", "OutdoorAmbient", "ColorShift_Top", "ColorShift_Bottom", "FogColor"} do li[k] = try(function() return col(L[k]) end) end
li.Technology = try(function() return L.Technology.Name end)
for _, e in L:GetChildren() do
  local x = {cls = e.ClassName, name = e.Name, enabled = try(function() return e.Enabled end)}
  for _, k in {"Intensity", "Size", "Threshold", "Brightness", "Contrast", "Saturation", "Spread", "Density", "Offset", "Decay", "Glare", "Haze", "FarIntensity", "FocusDistance", "InFocusRadius", "NearIntensity", "Cover"} do x[k] = try(function() return e[k] end) end
  for _, k in {"TintColor", "Color", "Decay"} do local c = try(function() return col(e[k]) end) if c then x[k] = c end end
  for _, k in {"SkyboxBk", "SkyboxDn", "SkyboxFt", "SkyboxLf", "SkyboxRt", "SkyboxUp", "SunTextureId", "MoonTextureId"} do x[k] = try(function() return e[k] end) end
  table.insert(li.effects, x)
end
out.lighting = li
local RADIUS, COS = __RADIUS__, __COS__
local chars = {}
for _, p in workspace:GetDescendants() do
  if p:IsA("BasePart") and p ~= workspace.Terrain and p.Transparency < 0.999 and p.Position.Y > -400 then
    local d = p.Position - eye
    local r = p.Size.Magnitude / 2
    local dist = d.Magnitude
    if dist - r < RADIUS and (dist < r + 3 or d.Unit:Dot(look) > COS - math.min(0.5, r / math.max(dist, 1))) then
      local e = {path = p:GetFullName(), cls = p.ClassName, cf = cf(p.CFrame), size = v3(p.Size), color = col(p.Color), mat = p.Material.Name,
        tr = p.Transparency, refl = p.Reflectance, cast = p.CastShadow}
      if p:IsA("Part") then e.shape = p.Shape.Name end
      if p:IsA("MeshPart") then e.mesh = p.MeshId e.tex = p.TextureID e.msize = try(function() return v3(p.MeshSize) end) e.dsf = try(function() return p.DoubleSided end) end
      for _, c in p:GetChildren() do
        if c:IsA("SpecialMesh") or c:IsA("BlockMesh") or c:IsA("CylinderMesh") then
          e.special = {cls = c.ClassName, type = try(function() return c.MeshType.Name end), scale = v3(c.Scale), offset = v3(c.Offset), mesh = try(function() return c.MeshId end), tex = try(function() return c.TextureId end), vcolor = v3(c.VertexColor)}
        elseif c:IsA("Decal") then
          e.decals = e.decals or {}
          local x = {cls = c.ClassName, face = c.Face.Name, tex = c.Texture, color = col(c.Color3), tr = c.Transparency}
          if c:IsA("Texture") then x.su, x.sv, x.ou, x.ov = c.StudsPerTileU, c.StudsPerTileV, c.OffsetStudsU, c.OffsetStudsV end
          table.insert(e.decals, x)
        elseif c:IsA("SurfaceAppearance") then
          e.sa = {color = try(function() return c.ColorMap end), normal = try(function() return c.NormalMap end), alpha = try(function() return c.AlphaMode.Name end)}
        elseif c:IsA("SurfaceGui") then
          local lab = c:FindFirstChildWhichIsA("TextLabel", true)
          local fr = c:FindFirstChildWhichIsA("Frame", true)
          local st = fr and fr:FindFirstChildWhichIsA("UIStroke")
          e.gui = e.gui or {}
          table.insert(e.gui, {face = c.Face.Name, text = lab and lab.Text, fg = lab and col(lab.TextColor3), bg = fr and col(fr.BackgroundColor3),
            font = lab and lab.Font.Name, stroke = st and {st.Thickness, col(st.Color)}, ppu = c.PixelsPerStud, light = c.LightInfluence})
        end
      end
      local m = p.Parent
      if m and m:IsA("Accessory") then m = m.Parent end
      if m and m:IsA("Model") and m:FindFirstChildOfClass("Humanoid") then
        e.char = m:GetFullName()
        if not chars[e.char] then
          local sh, pa = m:FindFirstChildOfClass("Shirt"), m:FindFirstChildOfClass("Pants")
          chars[e.char] = {shirt = sh and sh.ShirtTemplate, pants = pa and pa.PantsTemplate, shirtColor = sh and col(sh.Color3), pantsColor = pa and col(pa.Color3)}
        end
      end
      table.insert(out.parts, e)
    end
  end
end
out.chars = chars
shared.SA.buf = H:JSONEncode(out)
return #shared.SA.buf .. " " .. #out.parts
'''

PAGE = 'return string.sub(shared.SA.buf, __A__, __B__)'


def fetch_buf(n, page=90_000):  # StudioMCP cuts one answer at about 100 000 characters
    parts = []
    for a in range(1, n + 1, page):
        parts.append(lua(PAGE.replace('__A__', str(a)).replace('__B__', str(min(n, a + page - 1)))))
    s = ''.join(parts)
    if len(s) != n:
        raise SystemExit(f'buffer {len(s)} of {n} bytes')
    return s


SNAP = """
local R = game:GetService("RunService") game:GetService("Selection"):Set({}) for _ = 1, 6 do R.Heartbeat:Wait() end
local done = false game:GetService("CaptureService"):CaptureScreenshot(function() done = true end)
local s = os.clock() repeat R.Heartbeat:Wait() until done or os.clock() - s > 20 return tostring(done)"""


def studio_capture(dest):
    """CaptureService picture of the current state, turned and cropped exactly like studio-rec (transpose=2, 9:16 middle)."""
    import subprocess
    B = sbg.B
    pid = B.state().get('pid')
    before = {p.name for p in B.CAP_DIR.iterdir()}
    lua(SNAP, 60)
    for _ in range(300):
        c = [p for p in B.CAP_DIR.iterdir() if p.name not in before and p.name.startswith(f'wob-{pid}')]
        if c:
            f = max(c, key=lambda p: p.stat().st_mtime)
            if f.read_bytes()[-8:-4] == b'IEND':
                subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', str(f), '-vf', 'transpose=2,crop=ih*9/16:ih,scale=1080:1920:flags=lanczos', str(dest)], check=True)
                f.unlink()
                return dest
        time.sleep(0.05)
    raise SystemExit('no capture file')


def cmd_frames(ref, out, times, radius=700, cos=0.25, capture=False):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    for t in times:
        t0 = time.time()
        r = lua(DUMP.replace('__T__', repr(float(t))).replace('__RADIUS__', str(radius)).replace('__COS__', str(cos)))
        n, cnt = map(int, r.strip().split()[-2:])
        js = fetch_buf(n)
        f = out / f'frame-{float(t):.3f}.json'
        f.write_text(js)
        if capture:  # the same state, drawn by Studio: the reference for the own renderer
            (out / 'studio').mkdir(exist_ok=True)
            studio_capture(out / 'studio' / f'frame-{float(t):.3f}.png')
        print(f'{t}: {cnt} parts, {n / 1e6:.2f} MB, {time.time() - t0:.1f} s -> {f.name}')


PROBE = r'''
local AS = game:GetService("AssetService")
local H = game:GetService("HttpService")
local res = {}
for _, id in H:JSONDecode(__IDS__) do
  local r = {id = id}
  local ok, m = pcall(function() return AS:CreateEditableMeshAsync(Content.fromUri(id)) end)
  if ok and m then r.mesh = #m:GetVertices() .. " v, " .. #m:GetFaces() .. " f" m:Destroy() else r.mesh_err = tostring(m):sub(1, 160) end
  local ok2, im = pcall(function() return AS:CreateEditableImageAsync(Content.fromUri(id)) end)
  if ok2 and im then r.image = im.Size.X .. "x" .. im.Size.Y im:Destroy() else r.image_err = tostring(im):sub(1, 160) end
  table.insert(res, r)
end
return H:JSONEncode(res)
'''


def cmd_probe(ids):
    print(json.dumps(json.loads(lua(PROBE.replace('__IDS__', C.S.long_string(json.dumps(ids))))), indent=1))


MESH = r'''
local AS = game:GetService("AssetService")
local H = game:GetService("HttpService")
local id = __ID__
local m = AS:CreateEditableMeshAsync(Content.fromUri(id))
local vid, pos = {}, {}
for i, v in m:GetVertices() do vid[v] = i - 1 local p = m:GetPosition(v) pos[#pos + 1] = p.X pos[#pos + 1] = p.Y pos[#pos + 1] = p.Z end
local faces, uvs, nrm = {}, {}, {}
local uvi, nmi = {}, {}
for _, f in m:GetFaces() do
  local vs = m:GetFaceVertices(f)
  local fu = m:GetFaceUVs(f)
  local fn = m:GetFaceNormals(f)
  for k = 1, 3 do
    faces[#faces + 1] = vid[vs[k]]
    local u = fu and fu[k] and m:GetUV(fu[k]) or Vector2.zero
    uvs[#uvs + 1] = u.X uvs[#uvs + 1] = u.Y
    local n = fn and fn[k] and m:GetNormal(fn[k]) or Vector3.zero
    nrm[#nrm + 1] = n.X nrm[#nrm + 1] = n.Y nrm[#nrm + 1] = n.Z
  end
end
m:Destroy()
shared.SA.buf = H:JSONEncode({id = id, pos = pos, faces = faces, uv = uvs, normal = nrm})
return #shared.SA.buf .. " " .. #pos // 3
'''

IMAGE = r'''
local AS = game:GetService("AssetService")
local id = __ID__
local im = AS:CreateEditableImageAsync(Content.fromUri(id))
local sz = im.Size
local b = im:ReadPixelsBuffer(Vector2.zero, sz)
im:Destroy()
-- base64 of the RGBA buffer
local A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
local n = buffer.len(b)
local out = table.create(math.ceil(n / 3))
local ch = {} for i = 1, 64 do ch[i - 1] = A:sub(i, i) end
for i = 0, n - 1, 3 do
  local a0 = buffer.readu8(b, i)
  local a1 = i + 1 < n and buffer.readu8(b, i + 1) or 0
  local a2 = i + 2 < n and buffer.readu8(b, i + 2) or 0
  local v = a0 * 65536 + a1 * 256 + a2
  local s = ch[v // 262144 % 64] .. ch[v // 4096 % 64] .. (i + 1 < n and ch[v // 64 % 64] or "=") .. (i + 2 < n and ch[v % 64] or "=")
  out[#out + 1] = s
end
shared.SA.buf = sz.X .. "x" .. sz.Y .. ":" .. table.concat(out)
return #shared.SA.buf .. " " .. sz.X .. "x" .. sz.Y
'''


def asset_ids(frames_dir):
    meshes, images = set(), set()
    for f in sorted(Path(frames_dir).glob('frame-*.json')):
        d = json.loads(f.read_text())
        for p in d['parts']:
            if p.get('mesh'):
                meshes.add(p['mesh'])
            if p.get('tex'):
                images.add(p['tex'])
            sp = p.get('special') or {}
            if sp.get('mesh'):
                meshes.add(sp['mesh'])
            if sp.get('tex'):
                images.add(sp['tex'])
            for dc in p.get('decals') or []:
                if dc.get('tex'):
                    images.add(dc['tex'])
            sa = p.get('sa') or {}
            if sa.get('color'):
                images.add(sa['color'])
        for c in d.get('chars', {}).values():
            for k in ('shirt', 'pants'):
                if c.get(k):
                    images.add(c[k])
        for e in d['lighting']['effects']:
            for k in ('SkyboxBk', 'SkyboxDn', 'SkyboxFt', 'SkyboxLf', 'SkyboxRt', 'SkyboxUp', 'SunTextureId'):
                if e.get(k):
                    images.add(e[k])
    return sorted(x for x in meshes if x), sorted(x for x in images if x)


def key(asset):
    return ''.join(ch if ch.isalnum() else '_' for ch in asset.split('://')[-1].split('id=')[-1])[-40:]


def cmd_assets(frames_dir):
    out = Path(frames_dir) / 'assets'
    out.mkdir(parents=True, exist_ok=True)
    meshes, images = asset_ids(frames_dir)
    rep = {'meshes': {}, 'images': {}}
    print(f'{len(meshes)} meshes, {len(images)} images')
    for m in meshes:
        f = out / f'mesh-{key(m)}.json'
        if f.exists():
            rep['meshes'][m] = {'file': f.name, 'cached': True}
            continue
        try:
            r = lua(MESH.replace('__ID__', json.dumps(m)), 300)
            n, nv = map(int, r.strip().split()[-2:])
            f.write_text(fetch_buf(n))
            rep['meshes'][m] = {'file': f.name, 'verts': nv}
            print('mesh', m, nv)
        except BaseException as e:
            rep['meshes'][m] = {'error': str(e)[:200]}
            print('mesh', m, 'ERROR', str(e)[:160])
    from PIL import Image  # noqa: E402  (refkit venv has Pillow)
    for im in images:
        f = out / f'img-{key(im)}.png'
        if f.exists():
            rep['images'][im] = {'file': f.name, 'cached': True}
            continue
        try:
            r = lua(IMAGE.replace('__ID__', json.dumps(im)), 300)
            n = int(r.strip().split()[0])
            s = fetch_buf(n)
            wh, b64 = s.split(':', 1)
            w, h = map(int, wh.split('x'))
            Image.frombytes('RGBA', (w, h), base64.b64decode(b64)).save(f)
            rep['images'][im] = {'file': f.name, 'size': [w, h]}
            print('image', im, w, h)
        except BaseException as e:
            rep['images'][im] = {'error': str(e)[:200]}
            print('image', im, 'ERROR', str(e)[:160])
    (out / 'assets.json').write_text(json.dumps(rep, indent=1))


def main():
    a = sys.argv[1:]
    if not a:
        print(__doc__)
        return
    if a[0] == 'setup':
        cmd_setup(a[1])
    elif a[0] == 'frames':
        cap = '--capture' in a
        cmd_frames(a[1], a[2], [float(x) for x in a[3:] if not x.startswith('--')], capture=cap)
    elif a[0] == 'assets':
        cmd_assets(a[1])
    elif a[0] == 'probe':
        cmd_probe(a[1:])
    elif a[0] == 'lua':
        print(lua(Path(a[1]).read_text() if os.path.exists(a[1]) else a[1]))
    else:
        print(__doc__)


if __name__ == '__main__':
    main()
