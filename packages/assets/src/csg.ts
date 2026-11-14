// Constructive solid geometry for Roblox unions the place keeps only encrypted (CSGK): Studio hands over the CSG tree of
// a union (studio_assets.py separate: union, negate and intersect nodes, plain parts in the union's frame), and this
// evaluates it into a triangle mesh with the colour of every operand. Boolean operations on BSP trees, the classic
// algorithm of csg.js (Evan Wallace, MIT): no dependency, deterministic for the same input.

import { mul, type CFrame } from './cframe.ts';

type V3 = [number, number, number];
const EPS = 1e-5;
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const lerp = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const unit = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

class Plane {
  n: V3;
  w: number;
  constructor(n: V3, w: number) { this.n = n; this.w = w; }
  static from(a: V3, b: V3, c: V3): Plane { const n = unit(cross(sub(b, a), sub(c, a))); return new Plane(n, dot(n, a)); }
  flip(): void { this.n = [-this.n[0], -this.n[1], -this.n[2]]; this.w = -this.w; }
  clone(): Plane { return new Plane([...this.n] as V3, this.w); }
  /** Split a polygon by this plane into the four lists (coplanar ones go by facing). */
  split(p: Polygon, cf: Polygon[], cb: Polygon[], f: Polygon[], b: Polygon[]): void {
    const COP = 0, FRONT = 1, BACK = 2, SPAN = 3;
    let kind = 0;
    const types = p.v.map((v) => { const t = dot(this.n, v) - this.w; const k = t < -EPS ? BACK : t > EPS ? FRONT : COP; kind |= k; return k; });
    if (kind === COP) (dot(this.n, p.plane.n) > 0 ? cf : cb).push(p);
    else if (kind === FRONT) f.push(p);
    else if (kind === BACK) b.push(p);
    else {
      const fv: V3[] = [], bv: V3[] = [];
      for (let i = 0; i < p.v.length; i++) {
        const j = (i + 1) % p.v.length, ti = types[i], tj = types[j], vi = p.v[i], vj = p.v[j];
        if (ti !== BACK) fv.push(vi);
        if (ti !== FRONT) bv.push(ti !== BACK ? [...vi] as V3 : vi);
        if ((ti | tj) === SPAN) {
          const t = (this.w - dot(this.n, vi)) / dot(this.n, sub(vj, vi));
          const v = lerp(vi, vj, t);
          fv.push(v); bv.push([...v] as V3);
        }
      }
      if (fv.length >= 3) f.push(new Polygon(fv, p.color, p.plane.clone()));
      if (bv.length >= 3) b.push(new Polygon(bv, p.color, p.plane.clone()));
    }
  }
}

class Polygon {
  v: V3[];
  color: V3;
  plane: Plane;
  constructor(v: V3[], color: V3, plane?: Plane) { this.v = v; this.color = color; this.plane = plane ?? Plane.from(v[0], v[1], v[2]); }
  clone(): Polygon { return new Polygon(this.v.map((x) => [...x] as V3), this.color, this.plane.clone()); }
  flip(): void { this.v.reverse(); this.plane.flip(); }
}

class Node {
  plane: Plane | null = null;
  front: Node | null = null;
  back: Node | null = null;
  polys: Polygon[] = [];
  constructor(polys?: Polygon[]) { if (polys) this.build(polys); }
  invert(): void {
    for (const p of this.polys) p.flip();
    this.plane?.flip();
    this.front?.invert(); this.back?.invert();
    [this.front, this.back] = [this.back, this.front];
  }
  clip(polys: Polygon[]): Polygon[] {
    if (!this.plane) return polys.slice();
    let f: Polygon[] = [], b: Polygon[] = [];
    for (const p of polys) this.plane.split(p, f, b, f, b);
    if (this.front) f = this.front.clip(f);
    b = this.back ? this.back.clip(b) : [];
    return f.concat(b);
  }
  clipTo(bsp: Node): void {
    this.polys = bsp.clip(this.polys);
    this.front?.clipTo(bsp); this.back?.clipTo(bsp);
  }
  all(): Polygon[] {
    const out: Polygon[] = [];
    const stack: Node[] = [this];
    while (stack.length) { const n = stack.pop()!; out.push(...n.polys); if (n.front) stack.push(n.front); if (n.back) stack.push(n.back); }
    return out;
  }
  build(polys: Polygon[]): void {
    if (!polys.length) return;
    this.plane ??= polys[0].plane.clone();
    const f: Polygon[] = [], b: Polygon[] = [];
    for (const p of polys) this.plane.split(p, this.polys, this.polys, f, b);
    if (f.length) { this.front ??= new Node(); this.front.build(f); }
    if (b.length) { this.back ??= new Node(); this.back.build(b); }
  }
}

export type Solid = Polygon[];
const copy = (s: Solid) => s.map((p) => p.clone());

export function union(a: Solid, b: Solid): Solid {
  const A = new Node(copy(a)), B = new Node(copy(b));
  A.clipTo(B); B.clipTo(A); B.invert(); B.clipTo(A); B.invert(); A.build(B.all());
  return A.all();
}
export function subtract(a: Solid, b: Solid): Solid {
  const A = new Node(copy(a)), B = new Node(copy(b));
  A.invert(); A.clipTo(B); B.clipTo(A); B.invert(); B.clipTo(A); B.invert(); A.build(B.all()); A.invert();
  return A.all();
}
export function intersect(a: Solid, b: Solid): Solid {
  const A = new Node(copy(a)), B = new Node(copy(b));
  A.invert(); B.clipTo(A); B.invert(); A.clipTo(B); B.clipTo(A); A.build(B.all()); A.invert();
  return A.all();
}

// ---------------------------------------------------------------- Roblox primitives in part space (size in studs)

function place(faces: V3[][], cf: CFrame, color: V3): Solid {
  const m = cf as unknown as number[];
  const tr = (v: V3): V3 => [m[3] * v[0] + m[4] * v[1] + m[5] * v[2] + m[0], m[6] * v[0] + m[7] * v[1] + m[8] * v[2] + m[1], m[9] * v[0] + m[10] * v[1] + m[11] * v[2] + m[2]];
  return faces.map((f) => new Polygon(f.map(tr), color));
}

/** Faces of a Roblox part shape, counter-clockwise from outside: Block, Cylinder (axis X), Ball, WedgePart, CornerWedgePart. */
export function primitive(shape: string, size: V3, segments = 16): V3[][] {
  const [x, y, z] = [size[0] / 2, size[1] / 2, size[2] / 2];
  const P = (a: number, b: number, c: number): V3 => [a, b, c];
  switch (shape) {
    case 'Block': return [
      [P(-x, -y, -z), P(-x, -y, z), P(-x, y, z), P(-x, y, -z)], [P(x, -y, -z), P(x, y, -z), P(x, y, z), P(x, -y, z)],
      [P(-x, -y, -z), P(x, -y, -z), P(x, -y, z), P(-x, -y, z)], [P(-x, y, -z), P(-x, y, z), P(x, y, z), P(x, y, -z)],
      [P(-x, -y, -z), P(-x, y, -z), P(x, y, -z), P(x, -y, -z)], [P(-x, -y, z), P(x, -y, z), P(x, y, z), P(-x, y, z)],
    ];
    case 'Cylinder': {
      // Part.Shape Cylinder: axis along X, round in Y and Z with the smaller of the two as diameter
      const r = Math.min(y, z), out: V3[][] = [], ring = (i: number) => [Math.cos((2 * Math.PI * i) / segments) * r, Math.sin((2 * Math.PI * i) / segments) * r];
      const capL: V3[] = [], capR: V3[] = [];
      for (let i = 0; i < segments; i++) {
        const [a, b] = ring(i), [c, d] = ring(i + 1);
        out.push([P(-x, a, b), P(-x, c, d), P(x, c, d), P(x, a, b)]);
        capL.push(P(-x, a, b)); capR.push(P(x, a, b));
      }
      out.push(capL.reverse(), capR);
      return out;
    }
    case 'Ball': {
      const r = Math.min(x, y, z), rows = Math.max(6, segments / 2), out: V3[][] = [];
      const pt = (i: number, j: number): V3 => {
        const th = (Math.PI * j) / rows, ph = (2 * Math.PI * i) / segments;
        return P(Math.cos(ph) * Math.sin(th) * r, Math.cos(th) * r, Math.sin(ph) * Math.sin(th) * r);
      };
      for (let j = 0; j < rows; j++) for (let i = 0; i < segments; i++) {
        const q = [pt(i, j), pt(i + 1, j), pt(i + 1, j + 1), pt(i, j + 1)];
        const f = j === 0 ? [q[0], q[2], q[3]] : j === rows - 1 ? [q[0], q[1], q[2]] : q;
        out.push(f);
      }
      return out;
    }
    case 'WedgePart': case 'Wedge': {
      // bottom full, back (+Z) full, slope from the top back edge down to the bottom front edge
      const bfl = P(-x, -y, -z), bfr = P(x, -y, -z), bbl = P(-x, -y, z), bbr = P(x, -y, z), tbl = P(-x, y, z), tbr = P(x, y, z);
      return [[bfl, bfr, bbr, bbl], [bbl, bbr, tbr, tbl], [bfl, tbl, tbr, bfr], [bfl, bbl, tbl], [bfr, tbr, bbr]];
    }
    case 'CornerWedgePart': case 'CornerWedge': {
      const bfl = P(-x, -y, -z), bfr = P(x, -y, -z), bbl = P(-x, -y, z), bbr = P(x, -y, z), top = P(x, y, -z);
      return [[bfl, bfr, bbr, bbl], [bfl, top, bfr], [bfr, top, bbr], [bbl, bbr, top], [bfl, bbl, top]];
    }
    default: throw new Error(`форма операнда ${shape} не поддерживается`);
  }
}

// ---------------------------------------------------------------- the tree from Studio

export interface CsgLeaf { kind: 'part'; shape: string; cf: number[]; size: number[]; color: number[] }
export interface CsgNode { kind: 'union' | 'negate' | 'intersect'; children: CsgTree[] }
export type CsgTree = CsgLeaf | CsgNode;

const IDENTITY: CFrame = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] as unknown as CFrame;

/** Solid of a tree: a union adds its plain children and subtracts its negated ones; an intersect keeps what all share. */
export function evaluateTree(t: CsgTree, color?: V3): Solid {
  if (t.kind === 'part') return place(primitive(t.shape, t.size as V3), mul(IDENTITY, t.cf as unknown as CFrame), color ?? (t.color.map((c) => c / 255) as V3));
  if (t.kind === 'negate') return t.children.map((c) => evaluateTree(c, color)).reduce((a, b) => (a.length ? union(a, b) : b), [] as Solid);
  if (t.kind === 'intersect') {
    const parts = t.children.map((c) => evaluateTree(c, color));
    return parts.slice(1).reduce((a, b) => intersect(a, b), parts[0] ?? []);
  }
  let solid: Solid = [];
  const holes: Solid[] = [];
  for (const c of t.children) {
    if (c.kind === 'negate') holes.push(evaluateTree(c, color));
    else { const s = evaluateTree(c, color); solid = solid.length ? union(solid, s) : s; }
  }
  for (const h of holes) if (h.length) solid = subtract(solid, h);
  return solid;
}

/** Triangles with flat normals and a colour per vertex, in the union's frame. */
export function toMesh(s: Solid): { positions: number[]; normals: number[]; colors: number[]; indices: number[] } {
  const positions: number[] = [], normals: number[] = [], colors: number[] = [], indices: number[] = [];
  // the fragments of a cut face share corners: one vertex per position, normal and colour (at 1e-4 studs)
  const seen = new Map<string, number>();
  const r = (x: number) => Math.round(x * 1e4) / 1e4;
  const vertex = (v: V3, n: V3, c: V3) => {
    const k = `${r(v[0])},${r(v[1])},${r(v[2])}|${r(n[0])},${r(n[1])},${r(n[2])}|${c.join(',')}`;
    let i = seen.get(k);
    if (i === undefined) { i = positions.length / 3; seen.set(k, i); positions.push(...v); normals.push(...n); colors.push(...c); }
    return i;
  };
  for (const p of s) {
    const ids = p.v.map((v) => vertex(v, p.plane.n, p.color));
    for (let i = 1; i + 1 < ids.length; i++) if (ids[0] !== ids[i] && ids[i] !== ids[i + 1] && ids[0] !== ids[i + 1]) indices.push(ids[0], ids[i], ids[i + 1]);
  }
  return { positions, normals, colors, indices };
}

// ---------------------------------------------------------------- pieces: cut only what a hole touches

export interface Piece { leaf: CsgLeaf; cut: Solid | null }

function box(s: Solid): { min: V3; max: V3 } {
  const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
  for (const p of s) for (const v of p.v) for (let k = 0; k < 3; k++) { if (v[k] < min[k]) min[k] = v[k]; if (v[k] > max[k]) max[k] = v[k]; }
  return { min, max };
}
const overlap = (a: { min: V3; max: V3 }, b: { min: V3; max: V3 }) => [0, 1, 2].every((k) => a.min[k] < b.max[k] - EPS && b.min[k] < a.max[k] - EPS);

/** The union as pieces: every plain operand, cut by the holes of its own union level and the levels above it when they
 *  touch it (Roblox subtracts a negated part from the union it belongs to, not from what is added further up). An
 *  untouched operand stays a plain part (cut null), so only cut operands become meshes. */
export function unionPieces(t: CsgTree, color?: V3): Piece[] {
  const out: Piece[] = [];
  const walk = (n: CsgTree, holes: { solid: Solid; box: { min: V3; max: V3 } }[]) => {
    if (n.kind === 'part') {
      const solid = evaluateTree(n, color), b = box(solid);
      const hit = holes.filter((h) => overlap(b, h.box));
      out.push({ leaf: n, cut: hit.length ? subtract(solid, hit.map((h) => h.solid).reduce((a, x) => union(a, x))) : null });
      return;
    }
    if (n.kind !== 'union') {
      // a negated or intersected subtree on its own: one evaluated piece in the colour of its first part
      const first = (function f(x: CsgTree): CsgLeaf { return x.kind === 'part' ? x : f(x.children[0]); })(n);
      out.push({ leaf: first, cut: evaluateTree(n, color) });
      return;
    }
    const mine = [...holes];
    for (const c of n.children) if (c.kind === 'negate') { const s = evaluateTree(c, color); if (s.length) mine.push({ solid: s, box: box(s) }); }
    for (const c of n.children) if (c.kind !== 'negate') walk(c, mine);
  };
  walk(t, []);
  return out;
}
