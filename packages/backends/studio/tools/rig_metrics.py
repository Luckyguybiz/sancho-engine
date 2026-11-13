#!/usr/bin/env python3
"""Body metrics of every warehouse actor (ServerStorage.WH.Actors.<role>__<outfit>) read from the hub place without
Studio: what evaluate() needs to pose an R6 actor the way StagingRig does (torso size, head size, rest CFrames of the
limbs relative to the torso, height of the torso above the lowest point of the dressed model).
  python3 rig_metrics.py HUB.rbxl OUT.json
"""
import hashlib, json, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import rbxl  # noqa: E402

LIMBS = ('Head', 'Right Arm', 'Left Arm', 'Right Leg', 'Left Leg')


def m(cf):
    (a, b, c), (d, e, f), (g, h, i) = cf['r']
    x, y, z = cf['p']
    return [x, y, z, a, b, c, d, e, f, g, h, i]


def mul(A, B):
    ax, ay, az, a0, a1, a2, a3, a4, a5, a6, a7, a8 = A
    bx, by, bz, b0, b1, b2, b3, b4, b5, b6, b7, b8 = B
    return [a0 * bx + a1 * by + a2 * bz + ax, a3 * bx + a4 * by + a5 * bz + ay, a6 * bx + a7 * by + a8 * bz + az,
            a0 * b0 + a1 * b3 + a2 * b6, a0 * b1 + a1 * b4 + a2 * b7, a0 * b2 + a1 * b5 + a2 * b8,
            a3 * b0 + a4 * b3 + a5 * b6, a3 * b1 + a4 * b4 + a5 * b7, a3 * b2 + a4 * b5 + a5 * b8,
            a6 * b0 + a7 * b3 + a8 * b6, a6 * b1 + a7 * b4 + a8 * b7, a6 * b2 + a7 * b5 + a8 * b8]


def inv(A):
    x, y, z, r0, r1, r2, r3, r4, r5, r6, r7, r8 = A
    return [-(r0 * x + r3 * y + r6 * z), -(r1 * x + r4 * y + r7 * z), -(r2 * x + r5 * y + r8 * z), r0, r3, r6, r1, r4, r7, r2, r5, r8]


def point(A, p):
    return [A[3] * p[0] + A[4] * p[1] + A[5] * p[2] + A[0], A[6] * p[0] + A[7] * p[1] + A[8] * p[2] + A[1], A[9] * p[0] + A[10] * p[1] + A[11] * p[2] + A[2]]


def main():
    src, out = Path(sys.argv[1]), Path(sys.argv[2])
    doc = rbxl.load(src)
    actors = rbxl.find(doc, 'ServerStorage.WH.Actors')
    res = {}
    for model in actors.children:
        parts = [p for p in model.descendants() if p.cls in rbxl.PART_CLASSES]
        T = model.child('Torso')
        if not T or 'CFrame' not in T.props:
            continue
        Tcf = m(T.props['CFrame'])
        mn = min(point(m(p.props['CFrame']), [sx * p.props['size'][0] / 2, sy * p.props['size'][1] / 2, sz * p.props['size'][2] / 2])[1]
                 for p in parts if 'CFrame' in p.props and 'size' in p.props for sx in (-1, 1) for sy in (-1, 1) for sz in (-1, 1))
        base = [Tcf[0], mn, Tcf[2]] + Tcf[3:]
        rest = {}
        for name in LIMBS:
            p = model.child(name)
            if p is not None and 'CFrame' in p.props:
                rest[name] = [round(x, 6) for x in mul(inv(Tcf), m(p.props['CFrame']))]
        # every other part (accessory handles, the root part): rest relative to the torso, size, and the limb it follows the way
        # StagingRig.capture decides (a limb by name, else the head when nearer to the head than to the torso)
        head = model.child('Head')
        extras = []
        for p in parts:
            if p is T or (p.name in LIMBS and p.parent is model) or 'CFrame' not in p.props or 'size' not in p.props:
                continue
            pc = m(p.props['CFrame'])
            who = 'Torso'
            if head is not None and 'CFrame' in head.props:
                hp = m(head.props['CFrame'])
                dh = sum((pc[i] - hp[i]) ** 2 for i in range(3)) ** 0.5
                dt = sum((pc[i] - Tcf[i]) ** 2 for i in range(3)) ** 0.5
                if dh < dt:
                    who = 'Head'
            if p.props.get('Transparency', 0) >= 0.99:
                continue
            extras.append({'name': p.name, 'follow': who, 'rest': [round(x, 6) for x in mul(inv(Tcf), pc)], 'size': list(p.props['size'])})
        res[model.name] = {
            'extras': extras,
            'torso_size': list(T.props['size']), 'head_size': list(model.child('Head').props['size']) if model.child('Head') else None,
            'arm_size': list(model.child('Right Arm').props['size']) if model.child('Right Arm') else None,
            'torso_rel': [round(x, 6) for x in mul(inv(base), Tcf)], 'rest': rest}
    sha = hashlib.sha256(src.read_bytes()).hexdigest()
    out.write_text(json.dumps({'source': src.name, 'sha256': sha, 'actors': res}, indent=1))
    print(len(res), 'actors ->', out)


if __name__ == '__main__':
    main()
