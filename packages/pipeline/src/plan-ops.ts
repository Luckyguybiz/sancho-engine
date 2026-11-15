// The operations of the step «План» that came from the director's scripts of granny-loud (engine/direct: fit.ts, check.ts,
// frame.ts, where.ts; docs/APP.md: no scripts beside an episode): fit the frame of plans to their intent, the findings of
// the gates by plan before the solver, the boxes of a frame in numbers, where everybody stands. Registered in ops.ts.
import fs from 'node:fs';
import path from 'node:path';
import { resolveEpisode, shotLabel, type ShotsJson } from '@sancho/core';
import type { FrameRules } from '@sancho/gates';
import { loadScriptEpisode, type ScriptLoaded } from './script.ts';
import { loadWorldFor, runGates } from './gates.ts';
import { findingsByPlan } from './report.ts';
import { fitShot, frameBoxes, whereAll, type FitResult, type Wish } from './fit.ts';
import type { Operation } from './ops.ts';

const obj = (x: unknown, op: string): Record<string, unknown> => { if (!x || typeof x !== 'object' || Array.isArray(x)) throw new Error(`${op}: вход должен быть объектом с полями`); return x as Record<string, unknown>; };
const idOf = (o: Record<string, unknown>, op: string): string => { if (typeof o.id !== 'string' || !o.id.trim()) throw new Error(`${op}: нет поля id`); return o.id.trim(); };
/** plan names: "2b,18a", ["2b", "18a"], or none */
const labelsOf = (o: Record<string, unknown>, op: string): string[] => {
  const v = o.shots;
  if (v === undefined || v === null || v === '') return [];
  const list = Array.isArray(v) ? v.map(String) : String(v).split(',');
  const out = list.map((x) => x.trim()).filter(Boolean);
  for (const x of out) if (!/^\d+[a-z]?$/.test(x)) throw new Error(`${op}: план «${x}»: нужно имя плана вроде 18 или 18a`);
  return out;
};
const share01 = (o: Record<string, unknown>, k: string, op: string, def: number): number => { const x = o[k] === undefined ? def : Number(o[k]); if (!(x >= 0 && x <= 1)) throw new Error(`${op}: ${k} от 0 до 1`); return x; };

/** the plan as written (its shots resolved afresh, no solved version over them), with the labels of its shots */
function openPlan(id: string): { L: ScriptLoaded; labels: string[] } {
  const L = loadScriptEpisode(id);
  L.ctx.resolved = resolveEpisode(L.ctx.episode, L.rules);
  const shots = L.ctx.resolved.shots;
  const raw = (L.plan as ShotsJson).shots;
  if (shots.length !== raw.length) throw new Error(`план ${id}: ${raw.length} планов в файле, после правил ${shots.length}`);
  return { L, labels: shots.map((s, i) => shotLabel(s, i)) };
}
const picked = (labels: string[], want: string[]) => (lab: string) => !want.length || want.includes(lab) || want.includes(String(parseInt(lab, 10)));

export interface PlanFitOutput { results: FitResult[]; changed: number; written: string | null; backup: string | null }
export const planFit: Operation<{ id: string; shots: string[]; all: boolean; apply: boolean; force: boolean }, PlanFitOutput> = {
  name: 'plan.fit', title: 'Подогнать кадр под замысел', step: 'plan', writes: true,
  input: 'id: эпизод с вариантом плана (:director); shots: «2b,18a» или all: true (все планы без keep_frame); apply: false только показать; force: true перебирать и чистый кадр плана. Замысел в плане: cam.on, cam.with, cam.scale_ref, cam.things (модели места в кадре), framed, in_frame, wish { size: close | medium | wide, angle: low | eye | high, side: градусы от взгляда героя }',
  check: (x) => {
    const o = obj(x, 'plan.fit');
    const shots = labelsOf(o, 'plan.fit');
    if (!shots.length && o.all !== true) throw new Error('plan.fit: назови планы в shots или поставь all: true');
    return { id: idOf(o, 'plan.fit'), shots, all: o.all === true, apply: o.apply !== false, force: o.force === true };
  },
  episode: (i) => i.id,
  run: (i) => {
    const { L, labels } = openPlan(i.id);
    if (!L.variant) throw new Error('plan.fit: нужен вариант плана (ID с :director): автоплан пересоздаётся из сценария');
    const world = loadWorldFor();
    const F = L.rules.frame as unknown as FrameRules;
    const raw = (L.plan as ShotsJson).shots as unknown as Record<string, unknown>[];
    const shots = L.ctx.resolved.shots;
    const want = picked(labels, i.shots);
    const missing = i.shots.filter((x) => !labels.some((l) => l === x || String(parseInt(l, 10)) === x));
    if (missing.length) throw new Error(`plan.fit: в плане нет ${missing.join(', ')}`);
    const results: FitResult[] = [];
    let changed = 0;
    shots.forEach((s, k) => {
      const lab = labels[k];
      if (!want(lab)) return;
      if (raw[k].keep_frame && !i.force) { if (i.shots.length) results.push({ plan: lab, skipped: `кадр закреплён постановщиком (keep_frame${raw[k]._keep_why ? `: ${String(raw[k]._keep_why)}` : ''})`, before: null, after: 0, changed: false, targets: [], findings: [], tried: 0 }); return; }
      const r = fitShot(L.ctx, s, world, F, (raw[k].wish as Wish | undefined) ?? {}, i.force);
      results.push(r);
      if (!r.changed || !r.cam) return;
      changed++;
      // the fitted frame into the plan: a hand camera, the plan's other camera fields kept, the rig's fields gone
      const c = { ...(raw[k].cam as Record<string, unknown>) };
      for (const key of ['rig', 'az', 'dist', 'up', 'aim', 'rig_locked', 'group', '_nofit']) delete c[key];
      raw[k].cam = { ...c, eye: r.cam.eye, look: r.cam.look, fov: r.cam.fov, _fitted: true };
      raw[k].solve = false;
    });
    let written: string | null = null, backup: string | null = null;
    if (changed && i.apply) {
      // the plan as it was stays as a version beside it
      const dir = path.join(path.dirname(L.planPath), 'plan-versions');
      fs.mkdirSync(dir, { recursive: true });
      backup = path.join(dir, `${path.basename(L.planPath, '.json')}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
      fs.copyFileSync(L.planPath, backup);
      const tmp = `${L.planPath}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify(L.plan, null, 1) + '\n');
      fs.renameSync(tmp, L.planPath);
      written = L.planPath;
    }
    return { results, changed, written, backup };
  },
  summary: (o) => `подгонка: планов ${o.results.length}, кадр изменён в ${o.changed}${o.written ? '' : ' (план не записан)'}; находок ${o.results.reduce((n, r) => n + (r.before ?? 0), 0)} → ${o.results.reduce((n, r) => n + r.after, 0)}`,
};

export interface PlanCheckOutput { plans: { plan: string; seconds: number; hero: string; errors: { requirement: string; text: string; count: number }[]; notes: number }[]; clean: number; withErrors: number }
export const planCheck: Operation<{ id: string; shots: string[]; share: number }, PlanCheckOutput> = {
  name: 'plan.check', title: 'Находки ворот по планам', step: 'plan', writes: false,
  input: 'id: эпизод; shots: «5,6b» (по умолчанию все); share: доля слоя движения камеры от 0 (базовый кадр плана) до 1 (слой целиком, по умолчанию)',
  check: (x) => { const o = obj(x, 'plan.check'); return { id: idOf(o, 'plan.check'), shots: labelsOf(o, 'plan.check'), share: share01(o, 'share', 'plan.check', 1) }; },
  run: (i) => {
    const { L, labels } = openPlan(i.id);
    // the layer of the rules at its share: 0 shows what the plan's own frame gives, 1 what the layer adds
    for (const s of L.ctx.resolved.shots) { const cam = s.cam as Record<string, unknown>; for (const k of (cam._layer as string[] | undefined) ?? []) if (typeof cam[k] === 'number') cam[k] = (cam[k] as number) * i.share; }
    const g = runGates(L);
    const want = picked(labels, i.shots);
    const by = new Map(findingsByPlan(g.findings.filter((f) => ['frame', 'world'].includes(f.gate))).map((p) => [p.plan, p.items]));
    const notes = new Map<string, number>();
    for (const f of g.findings) if (f.severity === 'warning' && f.plan) notes.set(f.plan, (notes.get(f.plan) ?? 0) + 1);
    const plans = L.ctx.resolved.shots.map((s, k) => ({ plan: labels[k], seconds: +(s.t1 - s.t0).toFixed(2), hero: s.cam.on, errors: by.get(labels[k]) ?? [], notes: notes.get(labels[k]) ?? 0 })).filter((p) => want(p.plan));
    return { plans, clean: plans.filter((p) => !p.errors.length).length, withErrors: plans.filter((p) => p.errors.length).length };
  },
};

export const planFrame: Operation<{ id: string; shots: string[]; at: number[] }, { plan: string; at: number; frame: ReturnType<typeof frameBoxes> }[]> = {
  name: 'plan.frame', title: 'Рамки в кадре плана', step: 'plan', writes: false,
  input: 'id: эпизод; shots: «10,11»; at: доля времени плана от 0 до 1 (по умолчанию начало, середина и конец). Рамки в долях кадра: голова с волосами и шапкой, тело, головы остальных',
  check: (x) => {
    const o = obj(x, 'plan.frame');
    const shots = labelsOf(o, 'plan.frame');
    if (!shots.length) throw new Error('plan.frame: назови планы в shots');
    return { id: idOf(o, 'plan.frame'), shots, at: o.at === undefined ? [0.05, 0.5, 0.95] : [share01(o, 'at', 'plan.frame', 0.5)] };
  },
  run: (i) => {
    const { L, labels } = openPlan(i.id);
    const want = picked(labels, i.shots);
    return L.ctx.resolved.shots.flatMap((s, k) => (want(labels[k]) ? i.at.map((at) => ({ plan: labels[k], at, frame: frameBoxes(L.ctx, s, at) })) : []));
  },
};

export const planWhere: Operation<{ id: string; shots: string[]; at: number }, { plan: string; at: number; where: ReturnType<typeof whereAll> }[]> = {
  name: 'plan.where', title: 'Где кто стоит в плане', step: 'plan', writes: false,
  input: 'id: эпизод; shots: «5,6b»; at: доля времени плана от 0 до 1 (по умолчанию 0,5). Координаты от точки места плана: объектив, головы, торсы, ступни, кисти, предметы',
  check: (x) => {
    const o = obj(x, 'plan.where');
    const shots = labelsOf(o, 'plan.where');
    if (!shots.length) throw new Error('plan.where: назови планы в shots');
    return { id: idOf(o, 'plan.where'), shots, at: share01(o, 'at', 'plan.where', 0.5) };
  },
  run: (i) => {
    const { L, labels } = openPlan(i.id);
    const want = picked(labels, i.shots);
    return L.ctx.resolved.shots.flatMap((s, k) => (want(labels[k]) ? [{ plan: labels[k], at: i.at, where: whereAll(L.ctx, s, i.at) }] : []));
  },
};

export interface PlanShotView {
  plan: string; n: number; part: string | null; t0: number; t1: number; seconds: number; hero: string; with: string[]; scale_ref: string | null;
  /** the director fixed the frame (keep_frame) and why */
  keep: boolean; keep_why: string | null;
  wish: Wish | null; fitted: boolean; rig: string | null;
  /** the words of the shot */
  phrase: string;
}
export interface PlanView { id: string; shots: PlanShotView[]; fitted: number; keep: number }
export const planRead: Operation<{ id: string }, PlanView> = {
  name: 'plan.read', title: 'Планы ролика с замыслом', step: 'plan', writes: false,
  input: 'id: эпизод (автоплан) или эпизод с вариантом плана (:director). По плану: герой, партнёр, ориентир, замысел wish, закреплён ли кадр, подогнан ли, слова',
  check: (x) => ({ id: idOf(obj(x, 'plan.read'), 'plan.read') }),
  run: (i) => {
    const { L, labels } = openPlan(i.id);
    const raw = (L.plan as ShotsJson).shots as unknown as Record<string, unknown>[];
    const ep = L.ctx.episode, e0 = ep.start ?? 0;
    const list = (x: unknown) => (Array.isArray(x) ? x.map(String) : typeof x === 'string' && x ? [x] : []);
    const shots = L.ctx.resolved.shots.map((s, k): PlanShotView => {
      const r = raw[k], cam = (r.cam ?? {}) as Record<string, unknown>;
      return {
        plan: labels[k], n: s.n ?? k + 1, part: (s.part as string | undefined) ?? null, t0: +s.t0.toFixed(3), t1: +s.t1.toFixed(3), seconds: +(s.t1 - s.t0).toFixed(2),
        hero: s.cam.on, with: list(cam.with), scale_ref: list(cam.scale_ref).join(', ') || null,
        keep: !!r.keep_frame, keep_why: r._keep_why ? String(r._keep_why) : null, wish: (r.wish as Wish | undefined) ?? null,
        fitted: !!cam._fitted, rig: typeof cam.rig === 'string' && !cam.eye ? cam.rig : null,
        phrase: (ep.words ?? []).filter((w) => w.start - e0 >= s.t0 - 1e-6 && w.start - e0 < s.t1 - 1e-6).map((w) => w.word).join(' '),
      };
    });
    return { id: i.id, shots, fitted: shots.filter((x) => x.fitted).length, keep: shots.filter((x) => x.keep).length };
  },
};

export const PLAN_OPERATIONS = [planRead, planFit, planCheck, planFrame, planWhere];
