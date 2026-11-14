import { evaluate } from '@sancho/core';
import { loadEpisode, loadWorldFor } from '@sancho/pipeline';
import { worldMeasure, actorBoxes, rigFor, seatLevel, aabbOf, queryBox, boxPenetration } from '@sancho/gates';
const L = loadEpisode('price-argon-009/full-70s');
const w = loadWorldFor();
const s = L.ctx.resolved.shots[57];
for (const u of [0.1, 0.3, 0.5, 0.8]) {
  const st = evaluate(L.ctx, s.t0 + u);
  const a = st.actors.find((x) => x.id === 'Dad')!;
  const k = rigFor(L.ctx.episode.cast, L.ctx.rigs, 'Dad').k;
  const legs = (['Right Leg', 'Left Leg'] as const).map((p) => a.parts![p]![7].toFixed(2));
  for (const b of actorBoxes(a, rigFor(L.ctx.episode.cast, L.ctx.rigs, 'Dad'))) {
    const [lo, hi] = aabbOf(b.cf, b.size);
    for (const i of queryBox(w, lo, hi)) { const p = w.parts[i]; const d = boxPenetration(b.cf, b.size, p.cf, p.size); if (d > 0.2 && p.kind === 'block' && p.collide) console.log(u, b.part, p.name.split('.').slice(-3).join('.'), p.size.map((x) => x.toFixed(1)).join('x'), 'top', p.hi[1].toFixed(2), 'depth', d.toFixed(2), 'legs up', legs, 'seat', seatLevel(a, k)?.toFixed(2), 'torsoY', a.parts!.Torso![1].toFixed(2), 'feet', lo[1].toFixed(2)); }
  }
}
