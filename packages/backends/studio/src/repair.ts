// Repair of a recording with lost frames (requirement 6.1): baked frames are deterministic, so only the shots that lost
// frames are played again, in one Studio run through a frame map, and spliced into the picture frame for frame.

/** clip frames studio-rec never wrote: every frame of 0..n-1 missing from the capture's arrival list */
export function lostFrames(arrival: [number, number][], n: number): number[] {
  const got = new Set(arrival.map(([f]) => f));
  const out: number[] = [];
  for (let f = 0; f < n; f++) if (!got.has(f)) out.push(f);
  return out;
}

/** whole shots around the lost frames, as inclusive frame ranges, merged and sorted */
export function repairRanges(lost: number[], shots: { t0: number; t1: number }[], fps: number, n: number): [number, number][] {
  const ranges: [number, number][] = [];
  for (const f of lost) {
    const t = f / fps; // frame i of the bake is clip time i / fps (bake.ts)
    const s = shots.find((x) => x.t0 <= t + 1e-9 && t < x.t1 - 1e-9) ?? shots[shots.length - 1];
    const a = Math.max(0, Math.ceil(s.t0 * fps - 1e-6)), b = Math.min(n - 1, Math.ceil(s.t1 * fps - 1e-6) - 1);
    ranges.push([Math.min(a, f), Math.max(b, f)]);
  }
  ranges.sort((x, y) => x[0] - y[0]);
  const merged: [number, number][] = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  return merged;
}

export const frameMap = (ranges: [number, number][]): number[] => ranges.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i));

/** a studio-rec driver that plays the mapped clip frames one after another (the baked frames must already be in Studio) */
export function repairDriver(map: number[], fps: number): string {
  return [
    `local M = {${map.join(',')}}`,
    `shared.StudioRec = {frame = function(t) local i = math.clamp(math.floor(t * ${fps} + 1e-6), 0, #M - 1) return shared.SanchoBake.frame(M[i + 1] / ${fps}) end, duration = #M / ${fps}}`,
    `return "repair driver ready " .. #M .. " of " .. shared.SanchoBake.count()`,
  ].join('\n');
}
