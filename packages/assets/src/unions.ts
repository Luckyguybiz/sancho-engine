// CSG unions from the Studio cache. The cached PartOperationAsset keeps the operands of the union in ChildData (a plain
// rbxm); the triangle data (MeshData, CSGMDL) is obfuscated, so the union is drawn from its positive operands. An asset
// is matched to the unions of the place by its size: the operand box in the frame of the first operand equals the
// union's InitialSize. Negative operands (holes) are left out.

import { inv, mul, orthonormalize, type CFrame, type Vec3 } from './cframe.ts';
import type { PartRecord, ZoneChunk } from './contract.ts';
import { partFromInst } from './hub-export.ts';
import { readPlace, type Inst } from './rbxl.ts';
import { rows } from './studio-cache.ts';
import { toMesh, unionPieces, type CsgLeaf, type CsgTree } from './csg.ts';

export interface UnionDef { size: Vec3; parts: PartRecord[] }  // parts in the union's own frame at its initial size

const POSITIVE = new Set(['Part', 'WedgePart', 'CornerWedgePart', 'TrussPart', 'MeshPart', 'Seat']);

function corners(cf: CFrame, s: Vec3): number[][] {
  const out: number[][] = [];
  for (const dx of [-0.5, 0.5]) for (const dy of [-0.5, 0.5]) for (const dz of [-0.5, 0.5]) {
    const x = dx * s[0], y = dy * s[1], z = dz * s[2];
    out.push([cf[3] * x + cf[4] * y + cf[5] * z + cf[0], cf[6] * x + cf[7] * y + cf[8] * z + cf[1], cf[9] * x + cf[10] * y + cf[11] * z + cf[2]]);
  }
  return out;
}

/** Union definitions from a ChildData model, one per candidate frame (each operand's rotation and the world axes):
 *  the union keeps the rotation of one of its operands, and the right one is found by matching InitialSize. */
export function unionFromChildData(model: Inst[]): UnionDef[] {
  const ops: PartRecord[] = [];
  for (const x of model) if (POSITIVE.has(x.cls)) { const r = partFromInst(x); if (r) ops.push(r); }
  if (!ops.length) return [];
  const frames: CFrame[] = [[0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], ...ops.map((p) => [0, 0, 0, ...p.cf.slice(3)] as unknown as CFrame)];
  const seen = new Set<string>();
  const out: UnionDef[] = [];
  for (const R of frames) {
    const key = R.slice(3).map((v) => v.toFixed(3)).join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(defInFrame(ops, R));
  }
  return out;
}

function defInFrame(ops: PartRecord[], R: CFrame): UnionDef {
  const iR = inv(R);
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const p of ops) for (const c of corners(p.cf, p.size)) {
    const l = [iR[3] * c[0] + iR[4] * c[1] + iR[5] * c[2], iR[6] * c[0] + iR[7] * c[1] + iR[8] * c[2], iR[9] * c[0] + iR[10] * c[1] + iR[11] * c[2]];
    for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], l[k]); mx[k] = Math.max(mx[k], l[k]); }
  }
  const centerLocal = [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2];
  const center = [R[3] * centerLocal[0] + R[4] * centerLocal[1] + R[5] * centerLocal[2], R[6] * centerLocal[0] + R[7] * centerLocal[1] + R[8] * centerLocal[2], R[9] * centerLocal[0] + R[10] * centerLocal[1] + R[11] * centerLocal[2]];
  const frame: CFrame = [center[0], center[1], center[2], ...R.slice(3)] as unknown as CFrame;
  const iF = inv(frame);
  return {
    size: [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]],
    parts: ops.map((p) => ({ ...p, cf: orthonormalize(mul(iF, p.cf)), path: undefined })),
  };
}

/** Operands of a union whose ChildData is stored in the place itself (unions without an asset). */
export function embeddedUnion(x: Inst, rec: PartRecord): PartRecord[] | null {
  for (const k of ['ChildData2', 'ChildData']) {
    const v = x.props[k];
    const b = Buffer.isBuffer(v) ? v : null;
    if (!b || !b.subarray(0, 8).toString('latin1').startsWith('<roblox')) continue;
    let defs: UnionDef[];
    try { const kids = readPlace(b).roots; defs = unionFromChildData(kids.flatMap((c) => [c, ...c.descendants()])); } catch { continue; }
    const z: ZoneChunk = { id: 'one', source: { place: '' }, bounds: { min: [0, 0, 0], max: [0, 0, 0] }, parts: [rec] };
    const r = expandUnions(z, defs);
    return r.replaced ? z.parts : null;
  }
  return null;
}

/** Every union asset in the Studio cache. */
export function cachedUnions(): UnionDef[] {
  const out: UnionDef[] = [];
  const rbxm = rows((b) => { const i = b.indexOf('<roblox!'); return i >= 0 && i < 400 ? b.subarray(i) : null; });
  for (const r of rbxm) {
    let place;
    try { place = readPlace(r.body); } catch { continue; }
    for (const x of place.insts.values()) {
      if (x.cls !== 'PartOperationAsset') continue;
      const cd = x.props.ChildData;
      const b = typeof cd === 'string' ? Buffer.from(cd, 'latin1') : Buffer.isBuffer(cd) ? cd : null;
      if (!b || !b.subarray(0, 8).toString('latin1').startsWith('<roblox')) continue;
      try {
        const kids = readPlace(b).roots;
        const all = kids.flatMap((k) => [k, ...k.descendants()]);
        out.push(...unionFromChildData(all));
      } catch { /* unreadable child data */ }
    }
  }
  return out;
}

/** Replace union boxes in a zone chunk by their operands when a cached union has the same initial size. */
export function expandUnions(z: ZoneChunk, defs: UnionDef[]): { replaced: number; left: number } {
  const close = (a: readonly number[], b: readonly number[]) => a.every((v, k) => Math.abs(v - b[k]) <= 2e-3 * Math.max(1, Math.abs(b[k])));
  const out: PartRecord[] = [];
  let replaced = 0, left = 0;
  for (const p of z.parts) {
    if (!p.approx?.startsWith('union') || !p.mesh) { out.push(p); continue; }
    const init: Vec3 = [p.size[0] / p.mesh.scale[0], p.size[1] / p.mesh.scale[1], p.size[2] / p.mesh.scale[2]];
    const d = defs.find((x) => close(x.size, init));
    if (!d) { out.push(p); left++; continue; }
    const k = p.mesh.scale;
    for (const c of d.parts) {
      // scale the operand placement with the union (no shear for the usual axis-aligned operands)
      const lc: CFrame = [c.cf[0] * k[0], c.cf[1] * k[1], c.cf[2] * k[2], ...c.cf.slice(3)] as unknown as CFrame;
      const sz: Vec3 = [c.size[0] * Math.abs(k[0]), c.size[1] * Math.abs(k[1]), c.size[2] * Math.abs(k[2])];
      out.push({ ...c, cf: orthonormalize(mul(p.cf, lc)), size: sz, color: p.color, material: p.material, transparency: p.transparency, castShadow: p.castShadow, path: `${p.path}#op`, approx: 'union operand' });
    }
    replaced++;
  }
  z.parts = out;
  return { replaced, left };
}

/** A union separated in Studio (studio_assets.py separate): its plain operands in the union's own frame at its size. */
export interface SeparatedUnion {
  path: string; pos?: number[]; size: number[]; usePartColor?: boolean; negative?: number; intersect?: number; error?: string;
  ops?: { cls: string; shape: string; cf: number[]; size: number[]; color: number[]; material: string; transparency: number; meshId?: string }[];
}

const SHAPES: Record<string, PartRecord['shape']> = { Block: 'box', Ball: 'ball', Cylinder: 'cylinder', Wedge: 'wedge', CornerWedge: 'cornerwedge', WedgePart: 'wedge', CornerWedgePart: 'cornerwedge', TrussPart: 'truss' };

/** Replace box-drawn unions by their separated operands. Zone parts are found by path and position, prop parts (in
 *  the prop's own frame) by path and size. The union's material and transparency apply to every operand; the colour
 *  is the operand's own unless the union uses its part colour. Holes (negative operands) are not drawn; an
 *  intersection or a mesh operand stays a box and so a gap. */
export function applySeparated(parts: PartRecord[], seps: SeparatedUnion[], by: 'position' | 'size'): { parts: PartRecord[]; replaced: number; left: number } {
  const byPath = new Map<string, SeparatedUnion[]>();
  for (const s of seps) if (s.ops?.length && !s.intersect && !s.error && s.ops.every((o) => SHAPES[o.shape])) byPath.set(s.path, [...(byPath.get(s.path) ?? []), s]);
  const dist = (a: readonly number[], b: readonly number[]) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
  const out: PartRecord[] = [];
  let replaced = 0, left = 0;
  for (const p of parts) {
    if (!p.approx || p.approx === 'union operand' || !p.path) { out.push(p); continue; }
    const s = (byPath.get(p.path) ?? []).find((x) => by === 'position' ? x.pos && dist(x.pos, p.cf as unknown as number[]) < 0.05 : dist(x.size, p.size) < 0.01);
    if (!s) { out.push(p); if (p.approx.startsWith('union')) left++; continue; }
    for (const o of s.ops!) {
      out.push({
        cls: o.cls, shape: SHAPES[o.shape], cf: orthonormalize(mul(p.cf, o.cf as unknown as CFrame)), size: [o.size[0], o.size[1], o.size[2]],
        color: s.usePartColor ? p.color : (o.color as unknown as PartRecord['color']), material: p.material, transparency: Math.max(p.transparency, o.transparency),
        reflectance: p.reflectance, castShadow: p.castShadow, path: `${p.path}#op`, approx: 'union operand',
      });
    }
    replaced++;
  }
  return { parts: out, replaced, left };
}

/** A union's CSG tree from Studio (studio_assets.py separate). */
export interface UnionTree { path: string; pos?: number[]; size: number[]; usePartColor?: boolean; tree?: CsgTree; error?: string }

/** Library mesh id of a union instance: by path and position in a zone (several unions share a name), by path in a prop. */
export function unionMeshId(t: { path: string; pos?: number[] }): string {
  return t.pos ? `union:${t.path}@${t.pos.map((v) => v.toFixed(2)).join(',')}` : `union:${t.path}`;
}

export interface UnionMesh { id: string; positions: number[]; normals: number[]; colors: number[] | null; indices: number[] }
export interface UnionBuild { tree: UnionTree; pieces: { leaf: CsgLeaf; mesh: UnionMesh | null }[] }

/** Pieces of every union: plain operands as they are, operands a hole touches as meshes (union frame, a colour per
 *  vertex: the cut faces take the colour of the part that cut them, unless the union paints itself). */
export function unionBuilds(trees: UnionTree[]): UnionBuild[] {
  const out: UnionBuild[] = [];
  for (const t of trees) {
    if (!t.tree) continue;
    const pieces = unionPieces(t.tree, t.usePartColor ? [1, 1, 1] : undefined).map((p, k) => {
      if (!p.cut) return { leaf: p.leaf, mesh: null };
      const m = toMesh(p.cut);
      return { leaf: p.leaf, mesh: m.indices.length ? { id: `${unionMeshId(t)}#${k}`, ...m, colors: t.usePartColor ? null : m.colors } : null };
    });
    out.push({ tree: t, pieces });
  }
  return out;
}

const LEAF_SHAPES: Record<string, PartRecord['shape']> = { Block: 'box', Ball: 'ball', Cylinder: 'cylinder', Wedge: 'wedge', CornerWedge: 'cornerwedge', WedgePart: 'wedge', CornerWedgePart: 'cornerwedge' };

/** Replace box-drawn unions by their pieces (zone parts by path and position, prop parts by path and size). Plain
 *  pieces become parts of their own shape in the operand's colour; cut pieces point at their mesh. The union's
 *  material and transparency hold for every piece. */
export function useUnionBuilds(parts: PartRecord[], builds: UnionBuild[], by: 'position' | 'size'): { parts: PartRecord[]; replaced: number } {
  const dist = (a: readonly number[], b: readonly number[]) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
  let replaced = 0;
  const out: PartRecord[] = [];
  for (const p of parts) {
    const b = p.approx && p.approx !== 'union operand' && p.path
      ? builds.find((x) => x.tree.path === p.path && (by === 'position' ? x.tree.pos && dist(x.tree.pos, p.cf as unknown as number[]) < 0.05 : dist(x.tree.size, p.size) < 0.01))
      : undefined;
    if (!b) { out.push(p); continue; }
    replaced++;
    const { approx: _a, mesh: _m, ...base } = p;
    for (const [k, pc] of b.pieces.entries()) {
      const own = (b.tree.usePartColor ? p.color : pc.leaf.color) as PartRecord['color'];
      if (pc.mesh) out.push({ ...base, cls: 'UnionOperation', shape: 'mesh', path: `${p.path}#${k}`, color: (pc.mesh.colors ? [255, 255, 255] : own) as PartRecord['color'], mesh: { id: pc.mesh.id, scale: [1, 1, 1] as PartRecord['size'], offset: [0, 0, 0] as PartRecord['size'] } });
      else out.push({ ...base, cls: 'Part', shape: LEAF_SHAPES[pc.leaf.shape], cf: orthonormalize(mul(p.cf, pc.leaf.cf as unknown as CFrame)), size: [pc.leaf.size[0], pc.leaf.size[1], pc.leaf.size[2]], color: own, path: `${p.path}#${k}`, approx: 'union operand' });
    }
  }
  return { parts: out, replaced };
}
