// Screen boxes of what a frame really shows, from its ID buffer: per actor the bare head, the head with what sits on
// it (hair, hats), the whole body; every label, prop and effect. Fractions of the frame (x0, y0 top left, x1, y1),
// with the pixel count, so the frame gates can be checked against the picture (5.1 heads cut at the edge).

export interface Box { x0: number; y0: number; x1: number; y1: number; pixels: number }
export interface ActorBoxes { head?: Box; headBare?: Box; body?: Box }
export interface FrameBoxes { actors: Record<string, ActorBoxes>; labels: Record<string, Box>; props: Record<string, Box>; fx: Record<string, Box> }

/** Boxes of every legend entry with pixels, merged by the rules above. */
export function boxesFromIds(ids: Uint32Array, width: number, height: number, legend: string[]): FrameBoxes {
  const n = legend.length;
  const x0 = new Array<number>(n).fill(Infinity), y0 = new Array<number>(n).fill(Infinity), x1 = new Array<number>(n).fill(-1), y1 = new Array<number>(n).fill(-1), px = new Array<number>(n).fill(0);
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) {
    const k = ids[i];
    if (!k) continue;
    px[k]++;
    if (x < x0[k]) x0[k] = x; if (x > x1[k]) x1[k] = x;
    if (y < y0[k]) y0[k] = y; if (y > y1[k]) y1[k] = y;
  }
  const merge = (keys: number[]): Box | undefined => {
    const ks = keys.filter((k) => px[k] > 0);
    if (!ks.length) return undefined;
    return {
      x0: Math.min(...ks.map((k) => x0[k])) / width, y0: Math.min(...ks.map((k) => y0[k])) / height,
      x1: (Math.max(...ks.map((k) => x1[k])) + 1) / width, y1: (Math.max(...ks.map((k) => y1[k])) + 1) / height,
      pixels: ks.reduce((s, k) => s + px[k], 0),
    };
  };
  const out: FrameBoxes = { actors: {}, labels: {}, props: {}, fx: {} };
  const byActor = new Map<string, Record<string, number[]>>();
  legend.forEach((key, k) => {
    const m = /^actor:(.+?)\/(head|hat|body)$/.exec(key);
    if (m) { const a = byActor.get(m[1]) ?? {}; (a[m[2]] ??= []).push(k); byActor.set(m[1], a); return; }
    const [kind, ...rest] = key.split(':');
    const id = rest.join(':');
    const b = merge([k]);
    if (!b) return;
    if (kind === 'label') out.labels[id] = b;
    else if (kind === 'prop') out.props[id] = b;
    else if (kind === 'fx') out.fx[id] = b;
  });
  for (const [id, parts] of byActor) {
    const head = parts.head ?? [], hat = parts.hat ?? [], body = parts.body ?? [];
    const a: ActorBoxes = { headBare: merge(head), head: merge([...head, ...hat]), body: merge([...head, ...hat, ...body]) };
    if (a.body) out.actors[id] = a;
  }
  return out;
}
