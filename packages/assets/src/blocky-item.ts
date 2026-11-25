// The items of the game as props (ADR 0014; the owner of 25 Nov 2026: «Лопату и все предметы должны держать как в
// майнкрафте»): what the game's files say of an item (its definition in items/, its model and the chain of the model's
// parents in models/item and models/block), its picture made of the layers with their tints, and the mesh the game
// presses a picture into (ItemModelGenerator): every pixel that is not clear a square on the front and on the back, one
// pixel apart, and a side only where a pixel meets a clear one. The engine holds and wears the item by the display
// transforms read here (core hold.ts).

import fs from 'node:fs';
import path from 'node:path';
import { decodePng } from './png.ts';
import { SKIN_PX } from './blocky-player.ts';
import type { ItemDisplayKind } from './blocky-scene.ts';

/** one display transform as the library writes it: rotation (degrees), translation (pixels), scale */
export interface ItemTransformRecord { r: [number, number, number]; t: [number, number, number]; s: number }
export interface ItemDisplayRecord { kind: ItemDisplayKind; right: ItemTransformRecord; left: ItemTransformRecord; head: ItemTransformRecord | null }
/** An item of the game as its files say: how it is shown, its picture's layers (texture paths as `item/x`, `block/x`)
 *  with the tint of each (an RGB, or null), the block it is when it is one. */
export interface GameItem { id: string; display: ItemDisplayRecord; layers: string[]; tints: ([number, number, number] | null)[]; block?: string }

type Json = Record<string, unknown>;
const strip = (s: string) => s.replace(/^minecraft:/, '');
const vec = (v: unknown, d: number): [number, number, number] => (Array.isArray(v) && v.length === 3 ? (v as number[]).map(Number) : [d, d, d]) as [number, number, number];
const clamp = (x: number, m: number) => Math.max(-m, Math.min(m, x));
/** a display entry of a model as the library writes it (the game clamps the move to 5 blocks and the scale to 4) */
function transform(x: unknown): ItemTransformRecord {
  const o = (x ?? {}) as { rotation?: unknown; translation?: unknown; scale?: unknown };
  const t = vec(o.translation, 0), s = vec(o.scale, 1);
  return { r: vec(o.rotation, 0), t: [clamp(t[0], 80), clamp(t[1], 80), clamp(t[2], 80)], s: clamp(s[0], 4) };
}
/** the model an item definition names (the first plain model; a select or a condition gives its fallback or first case) */
function definedModel(d: unknown): string | null {
  if (!d || typeof d !== 'object') return null;
  const o = d as Json;
  if (o.type !== undefined && strip(String(o.type)) === 'model' && typeof o.model === 'string') return strip(o.model);
  for (const k of ['fallback', 'on_false', 'on_true', 'model']) { const m = definedModel(o[k]); if (m) return m; }
  for (const k of ['cases', 'entries', 'models']) if (Array.isArray(o[k])) for (const c of o[k] as unknown[]) { const m = definedModel((c as Json)?.model ?? c); if (m) return m; }
  return null;
}
/** an ARGB integer of the game as an RGB */
const rgbOf = (c: number): [number, number, number] => [(c >> 16) & 255, (c >> 8) & 255, c & 255];

/** The parent model of a kind of display (the file whose `display` the game takes for it). */
const PARENT: Record<ItemDisplayKind, string> = { handheld: 'item/handheld', handheld_rod: 'item/handheld_rod', handheld_mace: 'item/handheld_mace', generated: 'item/generated', block: 'block/block' };

/** Read an item of the game from the unpacked archive `gameDir` (the folder with block/, item/, models/, items/).
 *  `display` names the parent model when the item's own chain does not end in one of the five. */
export function readGameItem(gameDir: string, id: string, display?: ItemDisplayKind): GameItem {
  const models = path.join(gameDir, 'models');
  if (!fs.existsSync(path.join(models, 'item'))) throw new Error(`предмет игры ${id}: в распакованной игре нет models/item (${models}); кэш текстур собран прежней версией, его допишет unpackBlockTextures`);
  let model = `item/${id}`, tints: GameItem['tints'] = [];
  const def = path.join(gameDir, 'items', `${id}.json`);
  if (fs.existsSync(def)) {
    const d = JSON.parse(fs.readFileSync(def, 'utf8')) as { model?: Json & { tints?: { value?: number; default?: number }[] } };
    model = definedModel(d.model) ?? model;
    tints = (d.model?.tints ?? []).map((x) => { const c = x.value ?? x.default; return typeof c === 'number' ? rgbOf(c) : null; });
  }
  const chain: { name: string; json: Json }[] = [];
  for (let ref: string | undefined = model; ref && chain.length < 16;) {
    if (ref.startsWith('builtin/')) { chain.push({ name: ref, json: {} }); break; }
    const f = path.join(models, `${ref}.json`);
    if (!fs.existsSync(f)) throw new Error(`предмет игры ${id}: нет модели ${ref} (${f})`);
    const json = JSON.parse(fs.readFileSync(f, 'utf8')) as Json;
    chain.push({ name: ref, json });
    ref = typeof json.parent === 'string' ? strip(json.parent) : undefined;
  }
  const names = chain.map((c) => c.name);
  const kind: ItemDisplayKind | null = display ?? (names.includes('item/handheld_rod') ? 'handheld_rod' : names.includes('item/handheld_mace') ? 'handheld_mace' : names.includes('item/handheld') ? 'handheld' : names.includes('item/generated') || names.includes('builtin/generated') ? 'generated' : names.includes('block/block') ? 'block' : null);
  if (!kind) throw new Error(`предмет игры ${id}: модель ${names.join(' → ')} не держится ни одним из способов игры (handheld, generated, block); назовите display`);
  // the display and the textures of the chain, a child over its parents; a display named by the caller is its parent's
  const merged: Json = {}, textures: Record<string, string> = {};
  const from = display ? [...readChain(models, PARENT[display]), ...chain] : chain;
  for (const c of [...from].reverse()) { Object.assign(merged, (c.json.display ?? {}) as Json); Object.assign(textures, (c.json.textures ?? {}) as Record<string, string>); }
  const tex = (v: string | undefined): string | undefined => { let x = v; for (let i = 0; i < 8 && x?.startsWith('#'); i++) x = textures[x.slice(1)]; return x && !x.startsWith('#') ? strip(x) : undefined; };
  const right = transform(merged.thirdperson_righthand), left = merged.thirdperson_lefthand ? transform(merged.thirdperson_lefthand) : right;
  const head = kind === 'block' ? null : merged.head ? transform(merged.head) : null;
  const layers: string[] = [];
  if (kind !== 'block') for (let i = 0; tex(textures[`layer${i}`]); i++) layers.push(tex(textures[`layer${i}`])!);
  if (kind !== 'block' && !layers.length) throw new Error(`предмет игры ${id}: у модели ${names[0]} нет картинки layer0`);
  const block = kind === 'block' ? (names.find((n) => n.startsWith('block/') && n !== 'block/block') ?? `block/${id}`).slice(6) : undefined;
  return { id, display: { kind, right, left, head }, layers, tints: layers.map((_, i) => tints[i] ?? null), ...(block ? { block } : {}) };
}
function readChain(models: string, ref: string): { name: string; json: Json }[] {
  const out: { name: string; json: Json }[] = [];
  for (let r: string | undefined = ref; r && !r.startsWith('builtin/') && out.length < 16;) {
    const f = path.join(models, `${r}.json`);
    if (!fs.existsSync(f)) throw new Error(`модель игры ${r}: нет файла ${f}`);
    const json = JSON.parse(fs.readFileSync(f, 'utf8')) as Json;
    out.push({ name: r, json });
    r = typeof json.parent === 'string' ? strip(json.parent) : undefined;
  }
  return out;
}

/** The picture of an item: its layers one over the other, each tinted as the item's definition says (the first frame of
 *  an animated strip), `n` x `n` RGBA. */
export function itemPicture(gameDir: string, item: GameItem): { n: number; data: Uint8Array } {
  let n = 0, data = new Uint8Array(0);
  for (const [i, layer] of item.layers.entries()) {
    const f = path.join(gameDir, `${layer}.png`);
    if (!fs.existsSync(f)) throw new Error(`предмет игры ${item.id}: нет картинки ${layer}.png в ${gameDir}`);
    const img = decodePng(fs.readFileSync(f));
    if (!n) { n = img.width; data = new Uint8Array(n * n * 4); }
    if (img.width !== n || img.height < n) throw new Error(`предмет игры ${item.id}: картинка ${layer} ${img.width}x${img.height}, ожидался квадрат ${n} px`);
    const t = item.tints[i];
    for (let p = 0; p < n * n; p++) {
      const s = p * img.channels, a = (img.channels === 4 ? img.data[s + 3] : 255) / 255;
      if (a <= 0) continue;
      for (let c = 0; c < 3; c++) { const v = t ? (img.data[s + c] * t[c]) / 255 : img.data[s + c]; data[p * 4 + c] = Math.round(data[p * 4 + c] * (1 - a) + v * a); }
      data[p * 4 + 3] = Math.max(data[p * 4 + 3], Math.round(a * 255));
    }
  }
  return { n, data };
}

/** a pixel the game draws (its cut-out test: alpha over a tenth) */
const solidPx = (data: Uint8Array, n: number, u: number, v: number) => u >= 0 && v >= 0 && u < n && v < n && data[(v * n + u) * 4 + 3] >= 26;

export interface ItemMesh { positions: number[]; normals: number[]; uvs: number[]; colors: number[]; indices: number[]; quads: number }
/** The mesh of a picture pressed out as the game presses it (ItemModelGenerator): the picture 16 px of the model wide,
 *  one pixel thick about its middle (z from 7.5 to 8.5 px), the front (+z) showing it as drawn, the back mirrored, a
 *  side where a pixel meets a clear one. Studs at scale 1: a pixel of the model is a pixel of the player's skin, the
 *  middle of the model (8, 8, 8) at zero; x to the picture's right, y to its top. Each square takes the colour of its
 *  pixel (the texture coordinate of the pixel's middle), so nothing clear is drawn. */
export function itemMesh(data: Uint8Array, n: number): ItemMesh {
  const out: ItemMesh = { positions: [], normals: [], uvs: [], colors: [], indices: [], quads: 0 }, p = 16 / n;
  const r6 = (v: number) => Math.round(v * 1e6) / 1e6 + 0;
  const quad = (c: [number, number, number][], nrm: [number, number, number], u: number, v: number) => {
    // corners round counter-clockwise seen from outside (the side the normal points to)
    const e1 = [c[1][0] - c[0][0], c[1][1] - c[0][1], c[1][2] - c[0][2]], e2 = [c[2][0] - c[0][0], c[2][1] - c[0][1], c[2][2] - c[0][2]];
    const cr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const pts = cr[0] * nrm[0] + cr[1] * nrm[1] + cr[2] * nrm[2] >= 0 ? c : [c[0], c[3], c[2], c[1]];
    const base = out.positions.length / 3;
    for (const q of pts) {
      out.positions.push(r6((q[0] - 8) * SKIN_PX), r6((q[1] - 8) * SKIN_PX), r6((q[2] - 8) * SKIN_PX));
      out.normals.push(nrm[0], nrm[1], nrm[2]);
      out.uvs.push((u + 0.5) / n, (v + 0.5) / n);
      out.colors.push(1, 1, 1);
    }
    out.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    out.quads++;
  };
  const z0 = 7.5, z1 = 8.5;
  for (let v = 0; v < n; v++) for (let u = 0; u < n; u++) {
    if (!solidPx(data, n, u, v)) continue;
    const x0 = u * p, x1 = (u + 1) * p, y0 = 16 - (v + 1) * p, y1 = 16 - v * p;
    quad([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1], u, v);
    quad([[x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]], [0, 0, -1], u, v);
    if (!solidPx(data, n, u - 1, v)) quad([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [-1, 0, 0], u, v);
    if (!solidPx(data, n, u + 1, v)) quad([[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], [1, 0, 0], u, v);
    if (!solidPx(data, n, u, v - 1)) quad([[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]], [0, 1, 0], u, v);
    if (!solidPx(data, n, u, v + 1)) quad([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0], u, v);
  }
  return out;
}
