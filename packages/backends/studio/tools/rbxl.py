#!/usr/bin/env python3
"""Read a Roblox binary place (.rbxl / .rbxm) without Studio: instances, classes, properties, parents.

Format: rbx-dom binary spec (chunks META, SSTR, INST, PROP, PRNT, END; each LZ4- or zstd-compressed). Covers the value
types scenes use (strings, numbers, Vector3, CFrame, Color3, Color3uint8, enums, referents, shared strings, sequences);
an unknown type keeps the raw bytes so the rest of the file still reads.

  python3 rbxl.py FILE.rbxl tree [PATH] [--depth 3]       class tree
  python3 rbxl.py FILE.rbxl props PATH                    properties of one instance (dotted path from the root)
"""
import struct, sys
from compression import zstd

MAGIC = b'<roblox!\x89\xff\r\n\x1a\n'


def lz4_block(src, size):
    dst = bytearray()
    i, n = 0, len(src)
    while i < n:
        tok = src[i]; i += 1
        lit = tok >> 4
        if lit == 15:
            while True:
                b = src[i]; i += 1; lit += b
                if b != 255:
                    break
        dst += src[i:i + lit]; i += lit
        if i >= n:
            break
        off = src[i] | (src[i + 1] << 8); i += 2
        ml = tok & 15
        if ml == 15:
            while True:
                b = src[i]; i += 1; ml += b
                if b != 255:
                    break
        ml += 4
        start = len(dst) - off
        for k in range(ml):
            dst.append(dst[start + k])
    if len(dst) != size:
        raise ValueError(f'lz4: {len(dst)} bytes, want {size}')
    return bytes(dst)


class R:
    def __init__(self, b):
        self.b, self.i = b, 0

    def take(self, n):
        v = self.b[self.i:self.i + n]; self.i += n
        return v

    def u8(self): return self.take(1)[0]
    def u16(self): return struct.unpack('<H', self.take(2))[0]
    def u32(self): return struct.unpack('<I', self.take(4))[0]
    def i32(self): return struct.unpack('<i', self.take(4))[0]
    def f32(self): return struct.unpack('<f', self.take(4))[0]
    def f64(self): return struct.unpack('<d', self.take(8))[0]
    def string(self): return self.take(self.u32())
    def left(self): return len(self.b) - self.i

    def interleaved(self, n, width):
        raw = self.take(n * width)
        return [bytes(raw[k * n + j] for k in range(width)) for j in range(n)]

    def i32s(self, n):
        out = []
        for x in self.interleaved(n, 4):
            u = int.from_bytes(x, 'big')
            out.append((u >> 1) ^ -(u & 1))
        return out

    def u32s(self, n):
        return [int.from_bytes(x, 'big') for x in self.interleaved(n, 4)]

    def i64s(self, n):
        out = []
        for x in self.interleaved(n, 8):
            u = int.from_bytes(x, 'big')
            out.append((u >> 1) ^ -(u & 1))
        return out

    def f32s(self, n):
        out = []
        for x in self.interleaved(n, 4):
            u = int.from_bytes(x, 'big')
            u = ((u >> 1) | ((u & 1) << 31)) & 0xFFFFFFFF
            out.append(struct.unpack('<f', u.to_bytes(4, 'little'))[0])
        return out

    def refs(self, n):
        out, acc = [], 0
        for d in self.i32s(n):
            acc += d
            out.append(acc)
        return out


# rotation ids of the CFrame "special" encoding (rbx-dom): id -> rows of the 3x3 matrix (built from its columns)
def _special():
    vecs = {0: (1, 0, 0), 1: (0, 1, 0), 2: (0, 0, 1), 3: (-1, 0, 0), 4: (0, -1, 0), 5: (0, 0, -1)}
    table = {}
    for a in range(6):
        for b in range(6):
            if a % 3 == b % 3:
                continue
            c0, c1 = vecs[a], vecs[b]
            c2 = (c0[1] * c1[2] - c0[2] * c1[1], c0[2] * c1[0] - c0[0] * c1[2], c0[0] * c1[1] - c0[1] * c1[0])
            # the id names the first two COLUMNS (the right and up vectors); rows are what CFrame stores. Checked on hub-v003:
            # Mark_pair_a faces Mark_pair_b only this way, as Studio reads it (rows before 13 Nov turned every 90-degree mark)
            table[6 * a + b + 1] = tuple((c0[i], c1[i], c2[i]) for i in range(3))
    return table


SPECIAL = _special()


class Inst:
    __slots__ = ('ref', 'cls', 'props', 'parent', 'children')

    def __init__(self, ref, cls):
        self.ref, self.cls, self.props, self.parent, self.children = ref, cls, {}, None, []

    @property
    def name(self):
        v = self.props.get('Name')
        return v.decode('utf-8', 'replace') if isinstance(v, (bytes, bytearray)) else (v or self.cls)

    def child(self, name):
        return next((c for c in self.children if c.name == name), None)

    def path(self):
        p, x = [], self
        while x is not None:
            p.append(x.name)
            x = x.parent
        return '.'.join(reversed(p))

    def descendants(self):
        st = list(self.children)
        while st:
            c = st.pop()
            yield c
            st.extend(c.children)

    def isa(self, *names):
        return self.cls in names

    def __repr__(self):
        return f'<{self.cls} {self.name}>'


PART_CLASSES = {'Part', 'MeshPart', 'WedgePart', 'CornerWedgePart', 'TrussPart', 'UnionOperation', 'Seat', 'SpawnLocation', 'VehicleSeat', 'PartOperation', 'IntersectOperation', 'NegateOperation'}


def read_value(r, t, n, sstr):
    if t == 0x01:
        return [r.string() for _ in range(n)]
    if t == 0x02:
        return [bool(x) for x in r.take(n)]
    if t == 0x03:
        return r.i32s(n)
    if t == 0x04:
        return r.f32s(n)
    if t == 0x05:
        return [r.f64() for _ in range(n)]
    if t == 0x06:
        s, o = r.f32s(n), r.i32s(n)
        return list(zip(s, o))
    if t == 0x07:
        sx, sy, ox, oy = r.f32s(n), r.f32s(n), r.i32s(n), r.i32s(n)
        return list(zip(sx, ox, sy, oy))
    if t == 0x08:
        return [tuple(r.f32() for _ in range(6)) for _ in range(n)]
    if t in (0x09, 0x0A):
        return list(r.take(n))
    if t == 0x0B:
        return r.u32s(n)
    if t == 0x0C:
        a, b, c = r.f32s(n), r.f32s(n), r.f32s(n)
        return list(zip(a, b, c))
    if t == 0x0D:
        a, b = r.f32s(n), r.f32s(n)
        return list(zip(a, b))
    if t == 0x0E:
        a, b, c = r.f32s(n), r.f32s(n), r.f32s(n)
        return list(zip(a, b, c))
    if t == 0x10:
        rots = []
        for _ in range(n):
            k = r.u8()
            if k == 0:
                m = [r.f32() for _ in range(9)]
                rots.append((tuple(m[0:3]), tuple(m[3:6]), tuple(m[6:9])))
            else:
                rots.append(SPECIAL.get(k, ((1, 0, 0), (0, 1, 0), (0, 0, 1))))
        x, y, z = r.f32s(n), r.f32s(n), r.f32s(n)
        return [{'p': (x[i], y[i], z[i]), 'r': rots[i]} for i in range(n)]
    if t == 0x12:
        return r.u32s(n)
    if t == 0x13:
        return r.refs(n)
    if t == 0x14:
        return [struct.unpack('<hhh', r.take(6)) for _ in range(n)]
    if t == 0x15:
        out = []
        for _ in range(n):
            c = r.u32()
            out.append([tuple(r.f32() for _ in range(3)) for _ in range(c)])
        return out
    if t == 0x16:
        out = []
        for _ in range(n):
            c = r.u32()
            out.append([tuple(r.f32() for _ in range(5)) for _ in range(c)])
        return out
    if t == 0x17:
        return [(r.f32(), r.f32()) for _ in range(n)]
    if t == 0x18:
        a, b, c, d = r.f32s(n), r.f32s(n), r.f32s(n), r.f32s(n)
        return list(zip(a, b, c, d))
    if t == 0x1A:
        a, b, c = r.take(n), r.take(n), r.take(n)
        return [(a[i], b[i], c[i]) for i in range(n)]
    if t == 0x1B:
        return r.i64s(n)
    if t == 0x1C:
        return [sstr[i] if i < len(sstr) else None for i in r.u32s(n)]
    if t == 0x1D:
        return [r.string() for _ in range(n)]
    if t == 0x1E:
        r.u8()
        cf = read_value(r, 0x10, n, sstr)
        r.u8()
        has = [bool(x) for x in r.take(n)]
        return [c if h else None for c, h in zip(cf, has)]
    raise NotImplementedError(t)


def load(path):
    b = open(path, 'rb').read()
    if not b.startswith(MAGIC):
        raise ValueError('не двоичный файл Roblox')
    r = R(b)
    r.take(len(MAGIC))
    r.u16()
    ncls, ninst = r.i32(), r.i32()
    r.take(8)
    classes, insts, sstr, meta = {}, {}, [], {}
    unknown = {}
    while r.left() >= 16:
        name = r.take(4)
        clen, ulen = r.u32(), r.u32()
        r.take(4)
        if clen == 0:
            data = r.take(ulen)
        else:
            comp = r.take(clen)
            data = zstd.decompress(comp) if comp[:4] == b'\x28\xb5\x2f\xfd' else lz4_block(comp, ulen)
        c = R(data)
        if name == b'META':
            for _ in range(c.u32()):
                meta[c.string().decode()] = c.string().decode('utf-8', 'replace')
        elif name == b'SSTR':
            c.u32()
            for _ in range(c.u32()):
                c.take(16)
                sstr.append(c.string())
        elif name == b'INST':
            cid = c.u32()
            cname = c.string().decode()
            c.u8()
            cnt = c.u32()
            refs = c.refs(cnt)
            classes[cid] = (cname, refs)
            for ref in refs:
                insts[ref] = Inst(ref, cname)
        elif name == b'PROP':
            cid = c.u32()
            pname = c.string().decode()
            t = c.u8()
            cname, refs = classes[cid]
            try:
                vals = read_value(c, t, len(refs), sstr)
            except NotImplementedError:
                unknown[(cname, pname)] = t
                continue
            except Exception:
                unknown[(cname, pname)] = f'error {t}'
                continue
            for ref, v in zip(refs, vals):
                insts[ref].props[pname] = v
        elif name == b'PRNT':
            c.u8()
            cnt = c.u32()
            kids, parents = c.refs(cnt), c.refs(cnt)
            for k, p in zip(kids, parents):
                ch = insts.get(k)
                if ch is None:
                    continue
                par = insts.get(p)
                ch.parent = par
                if par is not None:
                    par.children.append(ch)
        elif name == b'END\x00':
            break
    roots = [x for x in insts.values() if x.parent is None]
    for x in insts.values():  # Value props of referents point to instances
        for k, v in list(x.props.items()):
            pass
    return {'meta': meta, 'insts': insts, 'roots': roots, 'unknown': unknown, 'classes': {v[0] for v in classes.values()}}


def find(doc, path):
    parts = path.split('.')
    cur = next((r for r in doc['roots'] if r.name == parts[0]), None)
    for p in parts[1:]:
        if cur is None:
            return None
        cur = cur.child(p)
    return cur


def cframe_mat(cf):
    """4x4 row-major matrix (Roblox: rotation rows, position) -> list of 16 floats, column vectors convention."""
    (a, b, c), (d, e, f), (g, h, i) = cf['r']
    x, y, z = cf['p']
    return [a, b, c, x, d, e, f, y, g, h, i, z, 0, 0, 0, 1]


def main():
    a = sys.argv[1:]
    doc = load(a[0])
    if len(a) > 1 and a[1] == 'tree':
        depth = int(a[a.index('--depth') + 1]) if '--depth' in a else 2
        start = find(doc, a[2]) if len(a) > 2 and not a[2].startswith('--') else None
        nodes = [start] if start else doc['roots']

        def walk(x, d):
            print('  ' * d + f'{x.name} ({x.cls}) {len(x.children)}')
            if d < depth:
                for ch in x.children[:60]:
                    walk(ch, d + 1)
        for x in nodes:
            walk(x, 0)
        print('unknown property types:', doc['unknown'] and len(doc['unknown']))
    elif len(a) > 2 and a[1] == 'props':
        x = find(doc, a[2])
        for k, v in sorted(x.props.items()):
            s = repr(v)
            print(f'{k}: {s[:200]}')


if __name__ == '__main__':
    main()
