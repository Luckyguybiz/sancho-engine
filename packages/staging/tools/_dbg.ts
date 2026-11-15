import fs from 'node:fs';
import { importShots, resolveEpisode, evaluate, type ShotsJson } from '@sancho/core';
import { measure } from '@sancho/gates';
import { loadScriptEpisode } from '@sancho/pipeline';
import { compose } from '../src/build.ts';
const L = loadScriptEpisode('scripts-2026-11-13/granny-loud:recipes');
const plan = JSON.parse(JSON.stringify(L.plan)) as ShotsJson;
const k = +process.argv[2];
plan.shots = plan.shots.slice(0, k + 1);
const show = (tag: string) => {
  const ep = importShots(plan, L.words, L.ctx.episode.id, L.planPath); const res = resolveEpisode(ep, L.rules);
  const ctx = { ...L.ctx, episode: ep, resolved: res }; const s = res.shots[k];
  for (const t of [s.t0 + 0.06, (s.t0 + s.t1) / 2, s.t1 - 0.06]) { const m = measure(evaluate(ctx, t), s, ctx.rigs, ep.cast); console.log(tag, t.toFixed(2), 'head', (m.zone ?? m.head).map((x) => typeof x === 'number' ? x.toFixed(2) : x).join(','), 'hH', m.headH.toFixed(3), m.others.map((o) => o.who + (o.hero ? '*' : '') + ':' + (o.zone ?? o.head).slice(0, 4).map((x) => (x as number).toFixed(2)).join(',')).join(' ')); }
  console.log(tag, 'cam', JSON.stringify((plan.shots[k] as any).cam).slice(0, 200), 'resolved', JSON.stringify(s.cam).slice(0, 300));
};
show('before'); compose(L, plan, k, 0.22, 1); show('after1'); compose(L, plan, k, 0.22, 1); show('after2');
