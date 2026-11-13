#!/usr/bin/env python3
"""Warehouse props of a place (ServerStorage.WH.Props) as the engine needs them to hold one in a hand the way
Warehouse.luau WH.prop does: model scale, pivot, bounding box in the pivot's frame, the Grip and Hold attributes.

  python3 prop_metrics.py HUB.rbxl OUT.json
"""
import json, struct, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import rbxl  # noqa: E402
from rig_metrics import inv, mul, point  # noqa: E402


def m(cf):
    (a, b, c), (d, e, f), (g, h, i) = cf['r']
    return [*cf['p'], a, b, c, d, e, f, g, h, i]


def attributes(raw):
    """Roblox AttributesSerialize: u32 count, then name (u32 length + bytes), a type byte and the value."""
    out, i = {}, 0
    if not raw:
        return out
    u32 = lambda: struct.unpack_from('<I', raw, i)[0]
    n = u32(); i += 4
    for _ in range(n):
        ln = u32(); i += 4
        name = raw[i:i + ln].decode(); i += ln
        t = raw[i]; i += 1
        if t == 0x02:
            ln = u32(); i += 4; v = raw[i:i + ln].decode('utf8', 'replace'); i += ln
        elif t == 0x03:
            v = bool(raw[i]); i += 1
        elif t == 0x06:
            v = struct.unpack_from('<d', raw, i)[0]; i += 8
        elif t == 0x05:
            v = struct.unpack_from('<f', raw, i)[0]; i += 4
        elif t == 0x11:
            v = list(struct.unpack_from('<3f', raw, i)); i += 12
        else:
            break  # a type props do not use: stop rather than misread the rest
        out[name] = v
    return out


def main():
    src, out = Path(sys.argv[1]), Path(sys.argv[2])
    doc = rbxl.load(src)
    res = {}
    for model in rbxl.find(doc, 'ServerStorage.WH.Props').children:
        pv = m(model.props['WorldPivotData']) if isinstance(model.props.get('WorldPivotData'), dict) else None
        parts = [p for p in model.descendants() if p.cls in rbxl.PART_CLASSES and 'CFrame' in p.props and 'size' in p.props]
        if not parts or pv is None:
            continue
        piv_inv = inv(pv)
        lo, hi = [1e9] * 3, [-1e9] * 3
        for p in parts:
            c = m(p.props['CFrame']); s = p.props['size']
            for sx in (-1, 1):
                for sy in (-1, 1):
                    for sz in (-1, 1):
                        q = point(piv_inv, point(c, [sx * s[0] / 2, sy * s[1] / 2, sz * s[2] / 2]))
                        for k in range(3):
                            lo[k] = min(lo[k], q[k]); hi[k] = max(hi[k], q[k])
        at = attributes(model.props.get('AttributesSerialize', b''))
        res[model.name] = {
            'scale': model.props.get('ScaleFactor', 1.0),
            'box_center': [round((lo[k] + hi[k]) / 2, 4) for k in range(3)],  # in the pivot's frame
            'box_size': [round(hi[k] - lo[k], 4) for k in range(3)],
            'grip': [round(x, 4) for x in at['Grip']] if isinstance(at.get('Grip'), list) else None,
            'hold': bool(at.get('Hold', False)), 'catalog_id': at.get('CatalogId'), 'parts': len(parts)}
    out.write_text(json.dumps({'place': src.name, 'props': res}, indent=1))
    print(f'{len(res)} props -> {out}')
    for k, v in res.items():
        print(k, v['box_size'], 'grip', v['grip'], 'hold', v['hold'], 'scale', round(v['scale'], 3))


if __name__ == '__main__':
    main()
