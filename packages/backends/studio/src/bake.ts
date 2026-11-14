// Baked frames for the Studio backend: every frame of a clip computed by @sancho/core evaluate and packed as plain arrays.
// Studio only places what it is given (player.luau): body parts, camera, faces, price tags, props and effect parts.
import type { CFrame, SceneState, PartRecord } from '@sancho/schema';
import { evaluate, type EvalContext } from '@sancho/core';

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
const packCF = (c: CFrame) => [r4(c[0]), r4(c[1]), r4(c[2]), ...c.slice(3).map(r6)];
const BODY = ['Torso', 'Head', 'Right Arm', 'Left Arm', 'Right Leg', 'Left Leg'] as const;
const SHAPE: Record<string, number> = { box: 1, ball: 0, cylinder: 2 }; // Enum.PartType values: Ball 0, Block 1, Cylinder 2

export interface BakedHeader {
  fps: number; frames: number; duration: number; actors: string[];
  faces: Record<string, Record<string, { key: string; id: number; kind: string }>>;
  warehouse: boolean; whLight: string; light: string | null; hide: string[]; grade: Record<string, unknown> | null;
  tags: Record<string, string>;           // default tag text per actor, set at init (a SurfaceGui draws a new text one frame late)
}
export type BakedFrame = { c: number[]; a: (0 | (string | number)[])[]; l: (string | number)[][]; p: (string | number)[][] };

function partRow(key: string, p: PartRecord): (string | number)[] {
  const shape = SHAPE[p.shape];
  if (shape === undefined) throw new Error(`4.2: part ${key} has a shape the Studio player does not draw (${p.shape})`);
  return [key, shape, ...packCF(p.cf), r4(p.size[0]), r4(p.size[1]), r4(p.size[2]), p.color[0] | 0, p.color[1] | 0, p.color[2] | 0, p.material, r4(p.transparency)];
}

export function packFrame(st: SceneState, actors: string[]): BakedFrame {
  const byId = new Map(st.actors.map((a) => [a.id, a]));
  const a = actors.map((n) => {
    const s = byId.get(n);
    if (!s || !s.visible || !s.parts) return 0 as const;
    return [s.face, ...BODY.flatMap((b) => packCF(s.parts![b] as CFrame))];
  });
  const l = st.labels.filter((x) => x.visible).map((x) => [x.id, x.text, ...packCF(x.cf), r4(x.size[0]), r4(x.size[1]), r4(x.size[2]),
    ...x.style.fg, ...x.style.bg, r4(x.style.pixelsPerStud)]);
  const p: (string | number)[][] = [];
  for (const pr of st.props) {
    if (!pr.visible) continue;
    if (pr.part) p.push(partRow(`prop:${pr.id}`, pr.part));
    // a warehouse model: the player clones ServerStorage.WH.Props[name], scales it by k and pivots it to cf
    else if (pr.asset.startsWith('wh:')) { const k = r4(pr.scale ?? 1); p.push([`prop:${pr.id}`, pr.asset, ...packCF(pr.cf), k, k, k, 0, 0, 0, '', 0]); }
  }
  for (const f of st.fx) (f.instances ?? []).forEach((x, i) => { if (x.transparency < 0.999) p.push(partRow(`fx:${f.id}:${i}`, x)); });
  const tg = st.camera.target ?? [0, 0, 0];
  return { c: [...packCF(st.camera.cf), r6(st.camera.fovY), r4(tg[0]), r4(tg[1]), r4(tg[2])], a, l, p };
}

/** Evaluate and pack every frame of the clip (frame i is time i / fps, as studio-rec plays it). */
export function bake(ctx: EvalContext): { frames: BakedFrame[]; usedFaces: Record<string, Set<string>>; n: number } {
  const ep = ctx.episode;
  const duration = Math.round((ep.end - ep.start) * 1e4) / 1e4;
  const n = Math.round(duration * ep.fps);
  const actors = Object.keys(ep.cast);
  const usedFaces: Record<string, Set<string>> = {};
  const frames: BakedFrame[] = [];
  for (let i = 0; i < n; i++) {
    const st = evaluate(ctx, i / ep.fps);
    for (const a of st.actors) if (a.visible) (usedFaces[a.id] ??= new Set()).add(a.face);
    frames.push(packFrame(st, actors));
  }
  return { frames, usedFaces, n };
}
