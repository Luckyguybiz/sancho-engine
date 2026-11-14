// The solver's time on this machine (npm run perf; never part of the landing, whose test checks the units only): the
// granny-loud episode within 20 s, a shot within 1 s, with the fuse on as `sancho solve` runs it. Prints the load, the
// units and the time of every shot; exits 1 when over. --no-fuse solves by the units alone (to calibrate the units a
// shot gets: a shot should take about a second on an idle machine).
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { solveEpisode, unitsPerShot, SOLVE_BUDGET } from '@sancho/pipeline';
import { grannyLoud, F } from '../support/granny-loud.ts';

const noFuse = process.argv.includes('--no-fuse');
const w = process.argv.find((a) => a.startsWith('--workers='));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-perf-'));
try {
  const ctx = grannyLoud();
  const n = ctx.resolved.shots.length;
  const load0 = os.loadavg()[0];
  const t0 = performance.now();
  const v = await solveEpisode(ctx, F, dir, { force: true, fuse: !noFuse, workers: w ? Number(w.split('=')[1]) : undefined });
  const wall = (performance.now() - t0) / 1000;
  const load = Math.max(load0, os.loadavg()[0]);
  const cores = os.availableParallelism();
  const ms = v.ms.map((m) => m.ms).sort((a, b) => a - b);
  const units = v.ms.map((m) => m.units);
  const q = (p: number) => ms[Math.min(ms.length - 1, Math.floor(p * ms.length))];
  const perUnit = v.ms.filter((m) => m.units > 0).map((m) => m.ms / m.units).sort((a, b) => a - b);
  console.log(`планов ${n}, проб до ${unitsPerShot(n)} на план, потоков ${v.workers}, загрузка ${load.toFixed(1)} на ${cores} ядер${noFuse ? ', без предохранителя' : ''}`);
  console.log(`эпизод ${wall.toFixed(1)} с (предел ${SOLVE_BUDGET.totalMs / 1000}), план: медиана ${q(0.5)} мс, 90% ${q(0.9)} мс, наибольший ${ms[ms.length - 1]} мс (предел ${SOLVE_BUDGET.shotMs})`);
  console.log(`проб: всего ${units.reduce((a, b) => a + b, 0)}, медиана ${[...units].sort((a, b) => a - b)[units.length >> 1]}, мс на пробу: медиана ${perUnit[perUnit.length >> 1]?.toFixed(1)}`);
  console.log(`предохранитель: ${v.fuse} планов, не решено ${v.unsolved.length}`);
  if (process.argv.includes('--table')) for (const m of v.ms) console.log(`${String(m.shot).padStart(3)} ${String(m.units).padStart(4)} ${String(m.ms).padStart(6)}`);
  const over = wall > SOLVE_BUDGET.totalMs / 1000 || ms[ms.length - 1] > SOLVE_BUDGET.shotMs;
  if (over) { console.log(load > cores ? `дольше предела при загрузке в ${(load / cores).toFixed(1)} раза: замер не показателен` : 'дольше предела'); process.exitCode = 1; }
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
