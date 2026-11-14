// A worker of the solve stage (solve.ts): rebuilds the episode's context and the map once, then solves the plan shots it is
// given, each on a fresh copy of the shot list (a split only shifts the copy), within the shot's budget and the episode's
// deadline. The shot's units bound its work; the clocks are fuses against a stall.
import { parentPort, workerData } from 'node:worker_threads';
import type { EvalContext } from '@sancho/core';
import type { FrameRules } from '@sancho/gates';
import { loadWorldFor } from './gates.ts';
import { solveShot, SOLVE_FUSE } from './solve.ts';

const { ctx, F, place, shotMs, deadline, units } = workerData as { ctx: EvalContext; F: FrameRules; place: string; shotMs: number; deadline: number; units: number };
const base = ctx.resolved.shots;
let world: ReturnType<typeof loadWorldFor>;
try { world = loadWorldFor(place); } catch (e) { parentPort!.postMessage({ error: String((e as Error).message) }); throw e; }

parentPort!.on('message', ({ si }: { si: number }) => {
  try {
    // the episode's time is out: the shot stays as the rules resolved it, listed as not reached (findings -1)
    if (Date.now() > deadline) { parentPort!.postMessage({ si, r: { n: base[si].n ?? si + 1, shots: [base[si]], heroes: [], staging: [], cameras: [], anchors: [], findings: -1, timedOut: true, ms: 0, units: 0, fused: true } }); return; }
    const shots = base.slice();
    shots[si] = structuredClone(base[si]);
    const local: EvalContext = { ...ctx, resolved: { ...ctx.resolved, shots } };
    // the units bound the work; the wall clock only as a fuse (Infinity when the caller turns it off)
    const ms = Math.max(0, Math.min(shotMs * SOLVE_FUSE, deadline - Date.now()));
    const r = solveShot(local, world, F, si, { end: performance.now() + ms, left: units });
    parentPort!.postMessage({ si, r });
  } catch (e) { parentPort!.postMessage({ error: `shot ${si + 1}: ${(e as Error).stack ?? e}` }); }
});
parentPort!.postMessage({ ready: true });
