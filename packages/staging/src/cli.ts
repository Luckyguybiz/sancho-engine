// staging build-plan <episode> --intent <file> [--variant NAME] [--no-compare] [--json]
// staging spots                       the scene spots of the places, from the library (data/spots-hub-v003.json)
import fs from 'node:fs';
import { buildPlan } from './build.ts';
import { readIntent } from './op.ts';
import { makeSpots, writeSpots } from './spots-data.ts';

const a = process.argv.slice(2);
const opt = (n: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
const cmd = a[0];
if (cmd === 'build-plan') {
  const id = a[1], file = opt('--intent');
  if (!id || !file || !fs.existsSync(file)) { console.error('staging build-plan <эпизод> --intent <файл замысла>'); process.exit(2); }
  const r = buildPlan(readIntent(file, { episode: id, ...(opt('--variant') ? { variant: opt('--variant') } : {}) }), { compare: !a.includes('--no-compare'), log: (s) => console.log(s) });
  if (a.includes('--json')) console.log(JSON.stringify(r, null, 1));
  console.log(`план ${r.variant}: ${r.shots.length} планов, поиск ${r.seconds.search} с, отчёт ворот ${r.seconds.report} с; записан ${r.written ?? 'нет'}`);
  if (r.compare) {
    const c = r.compare, d = c.director;
    for (const p of c.recipes.byPlan) {
      const q = d?.byPlan.find((x) => x.plan === p.plan);
      console.log(`  ${p.plan.padEnd(4)} рецепты ${String(p.errors).padStart(2)}${q ? ` · ручной ${String(q.errors).padStart(2)}` : ''}${p.texts.length ? `  ${p.texts.slice(0, 3).join('; ')}` : ''}`);
    }
    console.log(`другие ворота, ошибок: рецепты ${JSON.stringify(c.recipes.otherErrors)}${d ? `; ручной ${JSON.stringify(d.otherErrors)}` : ''}`);
    console.log(`ворота плана (кадр и мир), ошибок: рецепты ${c.recipes.errors} в ${c.recipes.plansWithErrors} планах из ${c.plans.length}${d ? `; ручной ${d.errors} в ${d.plansWithErrors}` : ''}; все ворота: ${c.recipes.allGateErrors}${d ? ` против ${d.allGateErrors}` : ''}`);
  }
} else if (cmd === 'spots') {
  const f = makeSpots();
  console.log(`точки: ${Object.entries(f.places).map(([z, p]) => `${z} ${p.spots.length}`).join(', ')}; ${writeSpots(f)}`);
} else {
  console.log('staging build-plan <эпизод> --intent <файл> [--variant ИМЯ] [--no-compare] [--json] | staging spots');
  process.exit(cmd ? 2 : 0);
}
