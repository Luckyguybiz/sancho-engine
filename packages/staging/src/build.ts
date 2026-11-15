// A plan from an intent: every phrase gets its recipe on a scene spot of its place, checked by the gates of the plan
// (frame and world, as `sancho gates` and plan.check judge them). A refused shot tries the next spot, the mirrored side,
// then a neighbour recipe of the family; the try with the fewest errors stays. Deterministic: the same intent, library
// and voice give the same plan.
import fs from 'node:fs';
import path from 'node:path';
import type { GateFinding } from '@sancho/schema';
import { importShots, resolveEpisode, evaluate, rigMetricsOf, PROP_KINDS, type ShotsJson, type EvalContext } from '@sancho/core';
import { measure, judge, sampleTimes, worldMeasure, judgeWorld, phraseCastFindings, intentFindings, queryBox, raycast, type FrameRules, type World, type WorldPart } from '@sancho/gates';
import { loadScriptEpisode, loadWorldFor, runGates, captionBoxAt, mergeSpans, findingsByPlan, type ScriptLoaded } from '@sancho/pipeline';
import { RECIPE, recipeOrder } from './recipes.ts';
import { actionOf, heroHeight, keyWord, rankChoices, recipeFits, shortList, stageShot, type Sizes } from './stage.ts';
import { loadSpots, SPOT_HIDE } from './spots-data.ts';
import { HERO_UNIT } from './types.ts';
import type { Intent, PhraseIntent, SpotsFile, StagingChoice } from './types.ts';

export interface SearchRules { spots: number; perSpot: number; tries: number; step: number }
/** five spots, the best direction and its mirror and the next direction on each, at most 20 tries a phrase; the search
 *  judges every 0.1 s (the report then every 1/30 s, as the build does) */
export const SEARCH: SearchRules = { spots: 5, perSpot: 3, tries: 20, step: 0.1 };

export interface ShotChoice { plan: string; w: number; recipe: string; asked: string; spot: string; side: 1 | -1; dir: number; errors: number; tries: number; texts: string[] }
export interface PlanCount { plan: string; errors: number; kinds: number; texts: string[] }
export interface PlanGates { byPlan: PlanCount[]; plansWithErrors: number; errors: number; allGateErrors: number; otherErrors: Record<string, number> }
export interface CompareReport { plans: string[]; recipes: PlanGates; director: PlanGates | null }
export interface BuildPlanReport { episode: string; variant: string; written: string | null; seconds: { search: number; report: number }; shots: ShotChoice[]; compare: CompareReport | null }

const clean = (s: string) => s.replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, '');

/** the intent checked against the episode: words in order inside the voice, known recipes and places, actors of the cast */
export function checkIntent(intent: Intent, words: readonly { word: string }[], cast: Record<string, unknown>, places: string[]): string[] {
  const errs: string[] = [];
  let last = -1;
  intent.phrases.forEach((p, i) => {
    const at = `замысел ${i + 1} (слово ${p.w})`;
    if (!Number.isInteger(p.w) || p.w <= last || p.w >= words.length) errs.push(`${at}: слово начала должно расти и быть в озвучке (${words.length} слов)`);
    last = p.w;
    if (!RECIPE[p.recipe]) errs.push(`${at}: рецепта «${p.recipe}» нет`);
    if (!places.includes(p.place)) errs.push(`${at}: для места «${p.place}» нет сценических точек (есть: ${places.join(', ')})`);
    for (const [role, name] of Object.entries(p.roles ?? {})) if (name && role !== 'thing' && !cast[name]) errs.push(`${at}: ${role} «${name}» не из каста`);
    if (!p.roles?.hero) errs.push(`${at}: нет героя (roles.hero)`);
  });
  return errs;
}

/** the frame and world findings of one shot of a plan, as the gates stage judges them (pipeline runGates) */
export function shotFindings(L: ScriptLoaded, plan: ShotsJson, k: number, step: number): GateFinding[] {
  const ep = importShots(plan, L.words, L.ctx.episode.id, L.planPath);
  const resolved = resolveEpisode(ep, L.rules);
  const ctx: EvalContext = { ...L.ctx, episode: ep, resolved };
  const F = L.rules.frame as unknown as FrameRules;
  const world = loadWorldFor();
  const s = resolved.shots[k];
  const probes: (GateFinding & { t?: number })[] = [];
  const fms = [], wms = [];
  for (const t of sampleTimes(s, step, true)) {
    const st = evaluate(ctx, t);
    const fm = { ...measure(st, s, ctx.rigs, ep.cast), caption: captionBoxAt(ctx, t) };
    fms.push(fm);
    for (const f of judge(fm, s, F)) probes.push({ ...f, t });
    const wm = worldMeasure(st, s, world, ctx.rigs, ep.cast);
    wms.push(wm);
    for (const f of judgeWorld(wm, s)) probes.push({ ...f, t });
  }
  return [...mergeSpans(probes, step, s.t0 + ((s.cam.whip_dur as number) ?? 0)), ...phraseCastFindings(wms, s, ep.cast), ...intentFindings(fms, wms, s)];
}

const sub3 = (a: number[], b: number[]) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const nrm = (a: number[]) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const crs = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** the frame composed as the safe zone wants it (requirements 5.1, 5.2): the heads of the shot's heroes measured from the
 *  first frame after the whip to the last, the camera turned so they sit in the zone (horizontally in its middle, the top under its
 *  top line), and for a recipe with a head size dollied to it. Turn and size in turns, four passes; the side stays. */
export function compose(L: ScriptLoaded, plan: ShotsJson, k: number, headTarget: number | undefined, passes = 4): void {
  const F = L.rules.frame as unknown as FrameRules;
  const shot = plan.shots[k] as unknown as { cam: { eye: number[]; look: number[]; fov: number; with?: string }; at: number[] };
  const left = F.safe.left ?? 0, right = 1 - F.safe.right, top = F.safe.top, low = Math.min(1 - F.safe.bottom, (F.caption_band ?? [0.63])[0]) - 0.03;
  for (let pass = 0; pass < passes; pass++) {
    const ep = importShots(plan, L.words, L.ctx.episode.id, L.planPath);
    const resolved = resolveEpisode(ep, L.rules);
    const ctx: EvalContext = { ...L.ctx, episode: ep, resolved };
    const s = resolved.shots[k];
    type B = readonly [number, number, number, number, boolean];
    const boxes: B[] = [], bodies: B[] = [], shares: number[] = [];
    // the frames the gates are hardest on: the cut, the first one after the whip, the quarters, the last one
    const e0 = s.t0 + ((s.cam.whip_dur as number) ?? 0) + 0.02, len = s.t1 - e0;
    for (const t of [s.t0 + 0.01, e0, e0 + len / 4, e0 + len / 2, e0 + (3 * len) / 4, s.t1 - 0.03]) {
      const m = measure(evaluate(ctx, t), s, ctx.rigs, ep.cast);
      const z = m.zone ?? m.head;
      if (z[4]) { boxes.push(z); if (!m.growing && !m.knocked) shares.push(m.headH); }
      for (const o of m.others) {
        const b = o.zone ?? o.head;
        if ((o.hero || o.key || o.who === shot.cam.with) && b[4]) boxes.push(b);
        // the scale reference is seen whole, with its feet (4.5)
        if (o.ref && o.body?.[4]) bodies.push(o.body);
      }
    }
    if (!boxes.length) return;
    const u = [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))];
    const cx = (left + right) / 2;
    // the union's top just under the top line; a union too tall for the zone sits in its middle
    const ty = u[3] - u[1] + 0.04 <= low - top ? top + 0.04 + (u[3] - u[1]) / 2 : (top + low) / 2;
    let dx = (u[0] + u[2]) / 2 - cx;
    const dy = (u[1] + u[3]) / 2 - ty;
    // the reference's body inside the frame sideways too, as far as the heads stay in the zone
    if (bodies.length) {
      const bx0 = Math.min(...bodies.map((b) => b[0])) - dx, bx1 = Math.max(...bodies.map((b) => b[2])) - dx;
      const room0 = u[0] - dx - left, room1 = right - (u[2] - dx);
      if (bx1 > 0.97) dx += Math.min(bx1 - 0.97, Math.max(0, room0));
      else if (bx0 < 0.03) dx -= Math.min(0.03 - bx0, Math.max(0, room1));
    }
    const eye = shot.cam.eye, look = shot.cam.look;
    if (pass % 2 === 0) {
      // turn: the union moves by the angle it is off its place (the lens stays where the recipe put it)
      if (Math.abs(dx) < 0.015 && Math.abs(dy) < 0.015) { if (pass) return; continue; }
      const f = nrm(sub3(look, eye)), rt = nrm(crs(f, [0, 1, 0])), up = crs(rt, f);
      const tv = Math.tan((shot.cam.fov * Math.PI) / 360), th = tv * (9 / 16);
      const a = 2 * dx * th, b = -2 * dy * tv;
      const nf = nrm([f[0] + rt[0] * a + up[0] * b, f[1] + rt[1] * a + up[1] * b, f[2] + rt[2] * a + up[2] * b]);
      const dist = Math.hypot(...sub3(look, eye));
      shot.cam.look = [eye[0] + nf[0] * dist, eye[1] + nf[1] * dist, eye[2] + nf[2] * dist].map(r3);
      continue;
    }
    // size: the head to the recipe's share, heads wider than the zone backed off until they fit (a scale recipe too, by
    // a third at most), never so far that the head goes under the least size of a medium shot
    const wide = (u[2] - u[0]) / Math.max(0.2, right - left - 0.06);
    // and the heads with the reference's feet taller than the frame (the heads in the zone, the feet above the bottom)
    const all = bodies.length ? [Math.min(u[1], ...bodies.map((b) => b[1])), Math.max(u[3], ...bodies.map((b) => b[3]))] : [u[1], u[3]];
    const tall = Math.max((u[3] - u[1]) / Math.max(0.2, low - top - 0.04), (all[1] - Math.min(all[0], top + 0.04)) / 0.94);
    const share = shares.length ? [...shares].sort((x, y) => x - y)[Math.floor(shares.length / 2)] : 0;
    let kd = Math.max(headTarget && share ? Math.min(1.6, Math.max(0.6, share / headTarget)) : 1, Math.min(headTarget ? 1.6 : 1.33, Math.max(wide, tall)));
    if (headTarget && share) kd = Math.min(kd, share / Math.min(headTarget, (F.head_min ?? 0.15) + 0.01));
    if (Math.abs(kd - 1) <= 0.05) continue;
    shot.cam.eye = [look[0] - (look[0] - eye[0]) * kd, Math.max(look[1] - (look[1] - eye[1]) * kd, eye[1] - 2), look[2] - (look[2] - eye[2]) * kd].map(r3);
  }
}

/** a quick look at the map before the gates (they take a tenth of a second a shot, this a millisecond): every actor that
 *  stands on the ground has room for its body (no counter, wall or car through it), the lens has room, also where the
 *  shot's pull takes it, and nothing opaque stands between the lens and the head of an actor that must be seen */
export function roomFor(world: World, shot: Record<string, unknown>, sizes: Sizes, hide = SPOT_HIDE): string | null {
  const at = shot.at as number[];
  const solid = (p: WorldPart) => p.collide && p.tr < 0.9 && !hide.some((h) => p.name.includes(h));
  const opaque = (p: WorldPart) => p.tr < 0.9 && !hide.some((h) => p.name.includes(h));
  const W = (x: number, y: number, z: number): [number, number, number] => [at[0] + x, at[1] + y, at[2] + z];
  const actors = shot.actors as Record<string, { place: number[]; pose?: string }>;
  const cam = shot.cam as { eye: number[]; look: number[]; on: string };
  const inFrame = new Set((shot.in_frame as string[]) ?? []);
  const heroDy = actors[cam.on].place[3] ?? 0;
  for (const [n, a] of Object.entries(actors)) {
    const [x, z, , dy = 0] = a.place, k = sizes.scale(n);
    if (n !== cam.on && dy > heroDy + 0.5) continue; // a rider on a shoulder
    if (a.pose === 'lying_back') continue;
    const r = 0.55 * k, lo = W(x - r, dy + 0.4 * k, z - r), hi = W(x + r, dy + 4.6 * k, z + r);
    if (queryBox(world, lo, hi).some((i) => solid(world.parts[i]) && world.parts[i].lo[1] < hi[1] && world.parts[i].hi[1] > lo[1])) return `${n}: тело в предмете места`;
  }
  const e = cam.eye, l = cam.look;
  // the lens and where the layer of the rules takes it: a pull of an eighth, an orbit of 15 degrees either way
  for (const [kd, deg] of [[1, 0], [1.12, 0], [1, 15], [1, -15], [1.12, 15], [1.12, -15]]) {
    const c = Math.cos((deg * Math.PI) / 180), sn = Math.sin((deg * Math.PI) / 180);
    const vx = (e[0] - l[0]) * kd, vz = (e[2] - l[2]) * kd;
    const p = W(l[0] + vx * c - vz * sn, e[1], l[2] + vx * sn + vz * c);
    if (queryBox(world, [p[0] - 0.7, p[1] - 0.4, p[2] - 0.7], [p[0] + 0.7, p[1] + 0.7, p[2] + 0.7]).some((i) => opaque(world.parts[i]))) return 'объектив в предмете места';
  }
  for (const n of inFrame) {
    const a = actors[n]; if (!a) continue;
    const k = sizes.scale(n), [x, z, , dy = 0] = a.place;
    const head = W(x, dy + (a.pose === 'lying_back' ? 0.5 : 4.4) * k, z), o = W(e[0], e[1], e[2]);
    const d = [head[0] - o[0], head[1] - o[1], head[2] - o[2]], L = Math.hypot(d[0], d[1], d[2]);
    const hit = raycast(world, o, [d[0] / L, d[1] / L, d[2] / L], L - 0.8 * k, opaque);
    if (hit) return `${n}: голову закрывает ${world.parts[hit.i].name.split('.').slice(-2).join('.')}`;
  }
  return null;
}

export interface BuildPlanOptions { write?: boolean; compare?: boolean; search?: SearchRules; spots?: SpotsFile; log?: (s: string) => void }

export function buildPlan(intent: Intent, o: BuildPlanOptions = {}): BuildPlanReport {
  const R = o.search ?? SEARCH;
  const log = o.log ?? (() => {});
  const t0 = performance.now();
  const L = loadScriptEpisode(`${intent.episode}:${intent.base}`);
  const base = L.plan as ShotsJson & Record<string, unknown>;
  const words = L.words;
  const spotsFile = o.spots ?? loadSpots();
  const cast = base.actors as Record<string, { scale?: number; variant_of?: string }>;
  const errs = checkIntent(intent, words, cast, Object.keys(spotsFile.places));
  if (errs.length) throw new Error(`замысел не принят:\n${errs.join('\n')}`);
  const sizes: Sizes = {
    scale: (n) => cast[n]?.scale ?? 1,
    shoulder: (n) => {
      const m = rigMetricsOf(L.ctx.rigs, cast as Record<string, { role?: string }>, n), k = cast[n]?.scale ?? 1;
      return { up: (m.torso_rel[1] + m.torso_size[1] / 2) * k, out: (m.torso_size[0] / 2 + m.arm_size[0] / 2) * k };
    },
  };
  const F = L.rules.frame as unknown as FrameRules;
  const world = loadWorldFor();
  const accent = new Set(String(base.accent ?? '').toLowerCase().split('|').filter(Boolean));
  const props = new Set<string>([...PROP_KINDS, ...Object.entries(L.ctx.whProps ?? {}).filter(([, p]) => p.hold).map(([k]) => k)]);
  const lead = (base.lead as number | undefined) ?? 0.06;

  // phrase numbers of the script: the word ranges of its phrases
  const phraseStarts: { n: number; w: number }[] = [];
  let acc = 0;
  for (const p of L.script.phrases as unknown as { n: number; words: number }[]) { phraseStarts.push({ n: p.n, w: acc }); acc += p.words; }
  const phraseOf = (w: number) => [...phraseStarts].reverse().find((p) => p.w <= w)!;
  const P = intent.phrases;
  const nOf = P.map((p) => phraseOf(p.w).n);
  const parts = P.map((_, i) => (nOf.filter((n) => n === nOf[i]).length > 1 ? String.fromCharCode(97 + nOf.slice(0, i).filter((n) => n === nOf[i]).length) : undefined));
  // the plan ends where the next phrase of the script begins after the last intent (or where the base plan ends)
  const lastN = nOf[nOf.length - 1];
  const after = phraseStarts.find((p) => p.n > lastN);
  const endW = after ? after.w : words.length;
  const end = after ? +(words[after.w].start - lead).toFixed(4) : base.end;
  const endOf = (k: number) => (k + 1 < P.length ? +(words[P[k + 1].w].start - lead).toFixed(4) : end);
  const nextW = (k: number) => (k + 1 < P.length ? P[k + 1].w : endW);

  const top = Object.fromEntries(Object.entries(base).filter(([k]) => k !== 'shots' && k !== '_doc'));
  const shots: Record<string, unknown>[] = [];
  const choices: ShotChoice[] = [];
  const lastSpot = new Map<string, string>();
  P.forEach((ph, k) => {
    const label = `${nOf[k]}${parts[k] ?? ''}`;
    const act = actionOf(ph.action);
    const key = keyWord(words, ph.w, nextW(k), accent, act.key);
    const place = spotsFile.places[ph.place];
    const at: [number, number, number] = [place.origin[0], place.floor, place.origin[2]];
    const H = heroHeight(sizes, ph.roles.hero);
    const tries: { choice: StagingChoice; shot: Record<string, unknown>; errors: GateFinding[] }[] = [];
    const prefer = lastSpot.get(`${ph.place}|${ph.roles.hero}`) ?? lastSpot.get(ph.place);
    for (const recipe of recipeOrder(ph.recipe)) {
      if (!recipeFits(recipe, sizes.scale(ph.roles.hero)) || tries.length >= R.tries) continue;
      // the ranked choices that leave room on the map, then the short list of them (spots, sides, directions)
      const ranked = rankChoices(place.spots, recipe, H, prefer);
      const roomy: StagingChoice[] = [];
      for (const choice of ranked) {
        if (roomy.length >= R.spots * R.perSpot * 3) break;
        const spot = place.spots.find((s) => s.id === choice.spot)!;
        const shot = stageShot({ phrase: ph, recipe, spot, choice, at, sizes, key, n: nOf[k], part: parts[k], check: clean(words[ph.w].word), props, nextW: nextW(k) });
        if (!roomFor(world, shot, sizes)) roomy.push(choice);
      }
      for (const choice of shortList(roomy.length ? roomy : ranked, R.spots, R.perSpot)) {
        if (tries.length >= R.tries) break;
        const spot = place.spots.find((s) => s.id === choice.spot)!;
        // an establishing shot is one second at most (5.3): a longer phrase is a wide shot of a medium head
        const dur = words[nextW(k)] ? words[nextW(k)].start - words[ph.w].start : 1;
        const longEst = !!recipe.establish && dur > (F.establish_max_s ?? 1);
        const shot = stageShot({ phrase: ph, recipe, spot, choice, at, sizes, key, n: nOf[k], part: parts[k], check: clean(words[ph.w].word), props, nextW: nextW(k) });
        const plan = { ...top, end: endOf(k), shots: [...shots, shot] } as unknown as ShotsJson;
        if (longEst) delete shot.establish;
        compose(L, plan, k, longEst ? 0.17 : recipe.headTarget);
        const errors = shotFindings(L, plan, k, R.step).filter((f) => f.severity === 'error');
        tries.push({ choice, shot, errors });
        if (process.env.STAGING_DEBUG === label) log(`  проба ${recipe.id} ${choice.spot} ${choice.side} ${choice.dir}: ${errors.map((f) => `${f.requirement} ${f.text.slice(0, 80)}`).join(' | ') || 'чисто'}`);
        if (!errors.length) break;
      }
      if (tries.length && !tries[tries.length - 1].errors.length) break;
    }
    if (!tries.length) throw new Error(`план ${label}: рецепт «${ph.recipe}» и соседи не годятся герою ${ph.roles.hero} (рост ${sizes.scale(ph.roles.hero)}) или месту ${ph.place}`);
    // the first clean try, else the fewest errors (the earlier try on a tie)
    const best = tries.reduce((a, b) => (b.errors.length < a.errors.length ? b : a));
    shots.push(best.shot);
    lastSpot.set(`${ph.place}|${ph.roles.hero}`, best.choice.spot);
    lastSpot.set(ph.place, best.choice.spot);
    choices.push({ plan: label, w: ph.w, recipe: best.choice.recipe, asked: ph.recipe, spot: best.choice.spot, side: best.choice.side, dir: best.choice.dir, errors: best.errors.length, tries: tries.length, texts: best.errors.map((f) => `${f.requirement} ${f.text}`) });
    log(`${label} ${best.choice.recipe}${best.choice.recipe !== ph.recipe ? ` (вместо ${ph.recipe})` : ''} на ${best.choice.spot}, сторона ${best.choice.side}: ошибок ${best.errors.length}, проб ${tries.length}`);
  });
  const plan = { _doc: `plan "${intent.variant}" of ${intent.episode}: staged by recipes from an intent (packages/staging), no camera numbers by hand; cast, voice and look from "${intent.base}"`, ...top, end, shots } as unknown as ShotsJson;
  const tSearch = performance.now();

  let written: string | null = null;
  if (o.write !== false) {
    const out = path.join(L.outDir, `plan-${intent.variant}.json`);
    if (fs.existsSync(out)) {
      const dir = path.join(L.outDir, 'plan-versions');
      fs.mkdirSync(dir, { recursive: true });
      fs.copyFileSync(out, path.join(dir, `plan-${intent.variant}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`));
    }
    fs.writeFileSync(`${out}.tmp-${process.pid}`, JSON.stringify(plan, null, 1) + '\n');
    fs.renameSync(`${out}.tmp-${process.pid}`, out);
    written = out;
  }

  let compare: CompareReport | null = null;
  if (o.compare !== false) {
    const labels = choices.map((c) => c.plan);
    const recipes = countByPlan(L, plan, labels);
    let director: CompareReport['director'] = null;
    try {
      const D = intent.base === 'director' ? L : loadScriptEpisode(`${intent.episode}:director`);
      const dplan = D.plan as ShotsJson;
      const last = dplan.shots.findIndex((s) => Number(s.n ?? 0) > lastN);
      const trimmed = { ...dplan, end, shots: last < 0 ? dplan.shots : dplan.shots.slice(0, last) } as ShotsJson;
      director = countByPlan(D, trimmed, labels);
    } catch (e) { log(`ручного плана для сравнения нет: ${(e as Error).message}`); }
    compare = { plans: labels, recipes, director };
  }
  const t2 = performance.now();
  return { episode: intent.episode, variant: intent.variant, written, seconds: { search: +((tSearch - t0) / 1000).toFixed(1), report: +((t2 - tSearch) / 1000).toFixed(1) }, shots: choices, compare };
}

/** the errors of the gates of the plan by plan name (frame and world, as plan.check counts them) and of all gates */
export function countByPlan(L: ScriptLoaded, plan: ShotsJson, labels: string[]): PlanGates {
  const ep = importShots(plan, L.words, L.ctx.episode.id, L.planPath);
  const resolved = resolveEpisode(ep, L.rules);
  const g = runGates({ ...L, plan, ctx: { ...L.ctx, episode: ep, resolved } });
  const by = new Map(findingsByPlan(g.findings.filter((f) => ['frame', 'world'].includes(f.gate))).map((p) => [p.plan, p.items]));
  const byPlan = labels.map((plan) => { const items = by.get(plan) ?? []; return { plan, errors: items.reduce((n, x) => n + x.count, 0), kinds: items.length, texts: items.map((x) => `${x.requirement} ${x.text}`) }; });
  const otherErrors: Record<string, number> = {};
  for (const f of g.findings) if (f.severity === 'error' && !['frame', 'world'].includes(f.gate)) otherErrors[`${f.gate} ${f.requirement}`] = (otherErrors[`${f.gate} ${f.requirement}`] ?? 0) + 1;
  return { byPlan, plansWithErrors: byPlan.filter((p) => p.errors).length, errors: byPlan.reduce((n, p) => n + p.errors, 0), allGateErrors: g.findings.filter((f) => f.severity === 'error').length, otherErrors };
}
