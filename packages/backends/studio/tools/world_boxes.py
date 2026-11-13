#!/usr/bin/env python3
"""World geometry of a place for the frame gates (camera in a wall, passing through walls, empty frame): every visible part
under Workspace as an oriented box. Read from the .rbxl without Studio.

  python3 world_boxes.py PLACE.rbxl OUT.json[.gz] [--hide Model,Model.Child ...]

OUT: {"place", "parts": [[path, cf(12), size(3), transparency, canCollide, kind], ...]} with cf as Roblox stores it
(x, y, z, then the rotation by rows); kind is block, ball, cylinder, wedge, mesh or union. Only a block fills its box; for
the other kinds the box is the bounds (a couch, a tree), good for what the camera sees, too rough for touching.
Terrain voxels are not boxes and are left out.
"""
import gzip, json, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import rbxl  # noqa: E402


def cf12(cf):
    (a, b, c), (d, e, f), (g, h, i) = cf['r']
    return [*cf['p'], a, b, c, d, e, f, g, h, i]


SHAPES = {0: 'ball', 1: 'block', 2: 'cylinder', 3: 'wedge', 4: 'wedge'}


def kind(x):
    if x.cls in ('Part', 'Seat', 'SpawnLocation', 'VehicleSeat'):
        return SHAPES.get(int(x.props.get('shape', 1) or 1), 'block') if x.cls == 'Part' else 'block'
    if x.cls in ('WedgePart', 'CornerWedgePart'):
        return 'wedge'
    if x.cls == 'MeshPart':
        return 'mesh'
    if x.cls == 'TrussPart':
        return 'block'
    return 'union'


def main():
    a = sys.argv[1:]
    src, out = Path(a[0]), Path(a[1])
    hide = set(a[a.index('--hide') + 1].split(',')) if '--hide' in a else set()
    doc = rbxl.load(src)
    ws = next(r for r in doc['roots'] if r.cls == 'Workspace')
    parts = []

    def walk(x, path):
        for ch in x.children:
            p = f'{path}.{ch.name}' if path else ch.name
            if p in hide or ch.name in hide or ch.cls in ('Terrain', 'Camera'):
                continue
            if ch.cls in rbxl.PART_CLASSES and 'CFrame' in ch.props and 'size' in ch.props:
                tr = float(ch.props.get('Transparency', 0) or 0)
                if tr < 0.99:
                    parts.append([p, [round(v, 4) for v in cf12(ch.props['CFrame'])], [round(v, 4) for v in ch.props['size']],
                                  round(tr, 3), bool(ch.props.get('CanCollide', True)), kind(ch)])
            walk(ch, p)
    walk(ws, '')
    data = json.dumps({'place': src.name, 'hide': sorted(hide), 'parts': parts}, separators=(',', ':')).encode()
    out.write_bytes(gzip.compress(data, 9, mtime=0) if out.suffix == '.gz' else data)
    print(f'{len(parts)} parts -> {out} ({out.stat().st_size // 1024} KB)')


if __name__ == '__main__':
    main()
