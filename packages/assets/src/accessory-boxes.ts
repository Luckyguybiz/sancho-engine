// Visible boxes of the head and of what sits on it, per character and outfit, in the frame of the Head part (studs, at
// scale 1), as the renderer draws them: the classic head mesh at its Scale and Head part size, every accessory mesh at
// its Scale and Offset placed by the accessory's offset. For the frame gates, whose head box came from the Handle size
// (a hair mesh with Scale is wider than its Handle).
//
//   node packages/assets/src/accessory-boxes.ts LIB OUT.json

import fs from 'node:fs';
import path from 'node:path';
import { libraryKey } from './keys.ts';

type V3 = [number, number, number];
export interface HeadBox { center: V3; size: V3 }
export interface CharacterHead { head: HeadBox; accessories: (HeadBox & { name: string; attach: string })[]; withAccessories: HeadBox }

interface Acc { name: string; attach: string; offset: number[]; mesh?: { id: string; scale: number[]; offset: number[] } }
interface Character { id: string; head: { kind: 'classic'; scale: number[] } | { kind: 'mesh'; mesh: { id: string; scale: number[] } }; bodySizes?: Record<string, number[]>; outfits: Record<string, { accessories?: Acc[] }> }

function bounds(lib: string, id: string): { min: V3; max: V3 } | null {
  const f = path.join(lib, 'meshes', `${libraryKey(id)}.json`);
  if (!fs.existsSync(f)) return null;
  const m = JSON.parse(fs.readFileSync(f, 'utf8')) as { min?: V3; max?: V3; positions: number[] };
  if (m.min && m.max) return { min: m.min, max: m.max };
  const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.positions.length; i++) { const k = i % 3; min[k] = Math.min(min[k], m.positions[i]); max[k] = Math.max(max[k], m.positions[i]); }
  return { min, max };
}

function box(points: V3[]): HeadBox {
  const lo = [0, 1, 2].map((k) => Math.min(...points.map((p) => p[k]))), hi = [0, 1, 2].map((k) => Math.max(...points.map((p) => p[k])));
  const r = (x: number) => Math.round(x * 1e4) / 1e4;
  return { center: lo.map((v, k) => r((v + hi[k]) / 2)) as V3, size: lo.map((v, k) => r(hi[k] - v)) as V3 };
}

const corners = (min: V3, max: V3): V3[] => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]]);

/** Head and accessory boxes of one character outfit; null when the head mesh is missing from the library. */
export function headBoxes(lib: string, c: Character, outfit: string): CharacterHead | null {
  const hp = c.bodySizes?.Head ? [c.bodySizes.Head[0] / 2, c.bodySizes.Head[1], c.bodySizes.Head[2]] : [1, 1, 1];
  let head: HeadBox;
  if (c.head.kind === 'classic') {
    const b = bounds(lib, 'rbxasset://avatar/heads/head.mesh');
    if (!b) return null;
    // the Head mesh type fits the 1.2-stud head mesh to the part height and multiplies by Scale (as character.ts)
    const n = 1 / (b.max[1] - b.min[1]), s = c.head.scale;
    head = box(corners(b.min, b.max).map((v) => v.map((x, k) => x * n * s[k] * hp[k]) as V3));
  } else {
    const hm = c.head.mesh;
    const b = bounds(lib, hm.id);
    if (!b) return null;
    head = box(corners(b.min, b.max).map((v) => v.map((x, k) => x * hm.scale[k] * hp[k]) as V3));
  }
  const accessories: CharacterHead['accessories'] = [];
  for (const a of c.outfits[outfit]?.accessories ?? []) {
    if (!a.mesh) continue;
    const b = bounds(lib, a.mesh.id);
    if (!b) continue;
    const o = a.offset, R = o.slice(3);
    const pts = corners(b.min, b.max).map((v) => {
      const q = [a.mesh!.offset[0] + a.mesh!.scale[0] * v[0], a.mesh!.offset[1] + a.mesh!.scale[1] * v[1], a.mesh!.offset[2] + a.mesh!.scale[2] * v[2]];
      return [R[0] * q[0] + R[1] * q[1] + R[2] * q[2] + o[0], R[3] * q[0] + R[4] * q[1] + R[5] * q[2] + o[1], R[6] * q[0] + R[7] * q[1] + R[8] * q[2] + o[2]] as V3;
    });
    accessories.push({ name: a.name, attach: a.attach, ...box(pts) });
  }
  const onHead = accessories.filter((a) => a.attach === 'Head');
  const all: V3[] = [head, ...onHead].flatMap((x) => corners(x.center.map((c0, k) => c0 - x.size[k] / 2) as V3, x.center.map((c0, k) => c0 + x.size[k] / 2) as V3));
  return { head, accessories, withAccessories: box(all) };
}

/** Every character and outfit of the library, keyed "<role>__<outfit>" like the warehouse. */
export function allHeadBoxes(lib: string): Record<string, CharacterHead> {
  const out: Record<string, CharacterHead> = {};
  for (const f of fs.readdirSync(path.join(lib, 'characters')).filter((x) => x.endsWith('.json')).sort()) {
    const c = JSON.parse(fs.readFileSync(path.join(lib, 'characters', f), 'utf8')) as Character;
    for (const o of Object.keys(c.outfits)) { const h = headBoxes(lib, c, o); if (h) out[`${c.id}__${o}`] = h; }
  }
  return out;
}

if (import.meta.main) {
  const [lib, out] = process.argv.slice(2);
  if (!lib || !out) { console.log('accessory-boxes.ts LIB OUT.json'); process.exit(2); }
  const all = allHeadBoxes(lib);
  fs.writeFileSync(out, JSON.stringify({ _doc: 'Head part frame, studs, scale 1: head is the classic head as drawn, accessories every accessory mesh box with Scale and Offset, withAccessories the head with what is attached to it. From packages/assets/src/accessory-boxes.ts.', characters: all }, null, 1) + '\n');
  console.log(Object.keys(all).length, 'нарядов', out);
}
