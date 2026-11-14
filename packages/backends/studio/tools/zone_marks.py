#!/usr/bin/env python3
"""Zones of a hub place for the autoplan: Workspace.Hub.Zones.<zone> origin (model pivot), the floor height, every
Mark_<name> part as {pos, yaw} (ground point, facing = LookVector) and every Seat_<n> (the top of a seat), as the
warehouse catalog lists them.

  python3 zone_marks.py HUB.rbxl OUT.json
"""
import json, math, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import rbxl  # noqa: E402


def main():
    src, out = Path(sys.argv[1]), Path(sys.argv[2])
    doc = rbxl.load(src)
    zones = rbxl.find(doc, 'Workspace.Hub.Zones')
    res = {}
    for z in zones.children:
        marks = z.child('Marks')
        if marks is None:
            continue
        pv = z.props.get('WorldPivotData')
        m = {}
        for p in marks.children:
            # Mark_<name>: a ground point; Seat_<n>: the top of a seat, facing the way the seat faces (HubBuild.luau),
            # the ground point of a sitting actor (catalog.json lists both)
            if not (p.name.startswith('Mark_') or p.name.startswith('Seat_')) or 'CFrame' not in p.props:
                continue
            cf = p.props['CFrame']
            (r00, r01, r02), (r10, r11, r12), (r20, r21, r22) = cf['r']
            look = (-r02, -r12, -r22)
            yaw = math.degrees(math.atan2(-look[0], -look[2]))
            m[p.name[5:] if p.name.startswith('Mark_') else p.name] = {'yaw': round(yaw, 2), 'pos': [round(x, 2) for x in cf['p']]}
        c = m.get('center')
        res[z.name] = {'origin': [round(x, 2) for x in pv['p']] if isinstance(pv, dict) else (c['pos'] if c else [0, 0, 0]),
                       'floor': c['pos'][1] if c else None, 'marks': m}
    out.write_text(json.dumps(res, indent=1))
    print(f'{len(res)} zones -> {out}')


if __name__ == '__main__':
    main()
