#!/usr/bin/env python3
"""Images Studio will not hand to a script (catalog assets: CreateEditableImageAsync says "no permission") taken from
the screen of the app's own Studio: the image is drawn 1:1 by an ImageLabel over the whole viewport, once on black and
once on white; colour and alpha come from the two captures (alpha = 1 - (white - black)). UI is not lit or graded, so
pixels match the asset up to resampling.

  capture_images.py OUTDIR ID [ID ...] [--px 1024]
"""
import os, sys, time, json
from pathlib import Path

os.environ.setdefault('STUDIO_REC_STATE', str(Path.home() / '.cache/studio-app/state.json'))
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from export_scene import lua, key, sbg  # noqa: E402
import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402

B = sbg.B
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
return tostring(im.IsLoaded) .. " " .. workspace.CurrentCamera.ViewportSize.X .. " " .. workspace.CurrentCamera.ViewportSize.Y
'''
SHOT = '''
local R = game:GetService("RunService") game:GetService("Selection"):Set({}) for _ = 1, 4 do R.Heartbeat:Wait() end
local done = false game:GetService("CaptureService"):CaptureScreenshot(function() done = true end)
local s = os.clock() repeat R.Heartbeat:Wait() until done or os.clock() - s > 20 return tostring(done)'''
HIDE = 'local g = game:GetService("StarterGui"):FindFirstChild("SanchoCap") if g then g:Destroy() end return "ok"'


def grab():
    pid = B.state().get('pid')
    before = {p.name for p in B.CAP_DIR.iterdir()}
    lua(SHOT, 60)
    for _ in range(300):
        c = [p for p in B.CAP_DIR.iterdir() if p.name not in before and p.name.startswith(f'wob-{pid}')]
        if c:
            f = max(c, key=lambda p: p.stat().st_mtime)
            if f.read_bytes()[-8:-4] == b'IEND':
                img = np.asarray(Image.open(f).convert('RGB')).astype(np.float32)
                f.unlink()
                return img
        time.sleep(0.05)
    raise SystemExit('no capture file')


def capture(asset, out, px=640, ph=None):
    """px: logical size of the square drawn on screen (the capture is in physical pixels, 2x on this Mac)."""
    shots = []
    vp = None
    for bg in ('Color3.new(0, 0, 0)', 'Color3.new(1, 1, 1)'):
        r = lua(SHOW.replace('__BG__', bg).replace('__ID__', json.dumps(asset)).replace('__W__', str(px)).replace('__H__', str(ph or px)), 120)
        loaded, vx, vy = r.strip().split()[-3:]
        vp = (float(vx), float(vy))
        shots.append(grab())
    lua(HIDE)
    blk, wht = shots
    k = blk.shape[1] / vp[0]  # physical pixels per logical pixel
    n, m = int(round(px * k)), int(round((ph or px) * k))
    blk, wht = blk[:m, :n], wht[:m, :n]
    a = np.clip(1 - (wht - blk).mean(axis=2) / 255.0, 0, 1)
    rgb = np.where(a[..., None] > 1e-3, blk / np.maximum(a[..., None], 1e-3), 0)
    rgba = np.dstack([np.clip(rgb, 0, 255), a * 255]).astype(np.uint8)
    Image.fromarray(rgba, 'RGBA').save(out)
    return loaded, n


def main():
    a = sys.argv[1:]
    px = int(a[a.index('--px') + 1]) if '--px' in a else 600
    if '--px' in a:
        i = a.index('--px'); del a[i:i + 2]
    out = Path(a[0]); out.mkdir(parents=True, exist_ok=True)
    for asset in a[1:]:
        size = None
        if '@' in asset:  # ID@WxH: draw at the asset's own size (clothing templates 585x559)
            asset, size = asset.split('@')
        f = out / f'img-{key(asset)}.png'
        t = time.time()
        w, hh = (map(int, size.split('x')) if size else (px, px))
        loaded, n = capture(asset, f, w, hh)
        print(asset, 'loaded' if loaded == 'true' else 'NOT LOADED', f'{n}px', f'{time.time() - t:.1f} s', f.name)


if __name__ == '__main__':
    main()
