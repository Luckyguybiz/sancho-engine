// The assets of a whole plan before the render (coordinator, 15 Nov: the first full episode must not stop on a missing
// asset in the middle of the picture). The renderer itself says what a frame lacks, so the check draws small preview
// frames of every shot (its start, middle, end, the key word, every action and effect) and lists what is missing by plan.
// One command (`sancho assets ID`) and a stage of the build before the picture; a gap stops the build with the whole list.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { evaluate, shotLabel } from '@sancho/core';
import type { GateFinding, ResolvedShot } from '@sancho/schema';
import { requireLibrary } from '@sancho/assets/library-dir';
import type { Loaded } from './load.ts';
import type { FrameRange } from './build.ts';

export interface AssetGap { plan: string; shot: number; missing: string[] }
/** frames: the frames drawn (one for every new thing the plan shows); shots: the plans of the range; a gap is named at
 *  the first plan that shows the missing thing */
export interface AssetsCheck { key: string; frames: number; shots: number; gaps: AssetGap[]; seconds: number; cached: boolean }

/** the moments of a shot the check draws: its edges and middle, the key word, every action and effect (clip seconds) */
export function preflightTimes(s: ResolvedShot): number[] {
  const dur = s.t1 - s.t0;
  const ts = [0.04, dur / 2, dur - 0.04];
  if (s.cam.punch_t !== undefined) ts.push(s.cam.punch_t + 0.1);
  for (const a of Object.values(s.actors)) {
    for (const x of a.act ?? []) { const t = (x as { t?: number }).t ?? 0, d = Math.min(0.3, ((x as { dur?: number }).dur ?? 0.2)); ts.push(t + d, t + d + 0.3); }
    for (const p of a.props ?? []) { const q = p as { t0?: number; t1?: number }; if (q.t0 !== undefined) ts.push(q.t0 + 0.05); if (q.t1 !== undefined) ts.push(q.t1 - 0.05); }
  }
  for (const e of s.fx ?? []) { const t = (e as { t?: number }).t ?? 0; ts.push(t + 0.05, t + 0.25); }
  const seen = new Set<number>();
  return ts.filter((t) => t > 0.02 && t < dur - 0.02).map((t) => Math.round(t * 30) / 30).filter((t) => (seen.has(t) ? false : (seen.add(t), true))).sort((a, b) => a - b).map((t) => +(s.t0 + t).toFixed(4));
}

/** the picks of a range: every shot of it at its moments */
export function preflightPicks(L: Pick<Loaded, 'ctx'>, r: FrameRange): { name: string; label: string; plan: string; shot: number; t: number }[] {
  const out: { name: string; label: string; plan: string; shot: number; t: number }[] = [];
  const t0 = r.from / r.fps, t1 = r.to / r.fps;
  L.ctx.resolved.shots.forEach((s, i) => {
    if (s.t1 <= t0 + 1e-6 || s.t0 >= t1 - 1e-6) return;
    const plan = shotLabel(s, i);
    preflightTimes(s).forEach((t, k) => out.push({ name: `s${String(i + 1).padStart(3, '0')}-${k}`, label: `${plan} · ${t.toFixed(2)} с`, plan, shot: i + 1, t }));
  });
  return out;
}

/** the gaps as findings of 4.2, one per plan */
export const assetFindings = (gaps: AssetGap[]): GateFinding[] => gaps.map((g) => ({ gate: 'assets', requirement: '4.2', severity: 'error', shot: g.shot, plan: g.plan, text: `в плане ${g.plan} нет ассетов (${g.missing.length}): ${g.missing.slice(0, 8).join(', ')}${g.missing.length > 8 ? ', ...' : ''}` }));

/**
 * Draw the picks as small previews and collect what the renderer misses. The result is kept in `cacheFile` under the key
 * of the states and the library, so a build whose plan and library did not change does not draw them again.
 */
export async function assetsPreflight(L: Pick<Loaded, 'ctx'>, r: FrameRange, o: { cacheFile?: string; onProgress?: (done: number, total: number) => void } = {}): Promise<AssetsCheck> {
  const t0 = Date.now();
  const library = requireLibrary();
  // a frame is drawn only when it shows something no earlier frame showed: the assets of a frame are its place, its
  // visible characters with their outfits and faces, its props, its effects and its labels (the first run on granny-loud
  // drew all 800 moments in 500 s; most repeat the same hero with the same face)
  const all = preflightPicks(L, r);
  const seen = new Set<string>();
  const picks: typeof all = [], states: ReturnType<typeof evaluate>[] = [];
  for (const p of all) {
    const st = evaluate(L.ctx, p.t);
    const things = [`zone ${st.zone}`, ...st.actors.filter((x) => x.visible).flatMap((x) => [`body ${x.character}/${x.outfit}`, `face ${x.character}/${x.outfit}/${x.face}`]),
      ...(st.props ?? []).map((x) => `prop ${x.asset}${x.asset === 'part' ? JSON.stringify(x.part ?? {}) : ''}`), ...(st.fx ?? []).map((x) => `fx ${x.kind}`), ...(st.labels ?? []).map((x) => `label ${JSON.stringify(x.style ?? {})}`)];
    if (things.every((k) => seen.has(k))) continue;
    for (const k of things) seen.add(k);
    picks.push(p); states.push(st);
  }
  const manifest = path.join(library, 'manifest.json');
  const h = crypto.createHash('sha256');
  h.update(fs.existsSync(manifest) ? fs.readFileSync(manifest) : library);
  h.update(JSON.stringify(L.ctx.episode.hide ?? []));
  for (const st of states) h.update(JSON.stringify(st));
  const key = h.digest('hex');
  if (o.cacheFile && fs.existsSync(o.cacheFile)) {
    try { const c = JSON.parse(fs.readFileSync(o.cacheFile, 'utf8')) as AssetsCheck; if (c.key === key) return { ...c, cached: true, seconds: (Date.now() - t0) / 1000 }; } catch { /* drawn again */ }
  }
  const { renderStills } = await import('@sancho/backend-own');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-assets-'));
  const missing = new Map<string, { shot: number; names: Set<string> }>();
  try {
    // in parts, so that the progress shows (every part starts the renderer once)
    const PART = 120;
    for (let i = 0; i < picks.length; i += PART) {
      const part = picks.slice(i, i + PART);
      const res = await renderStills(part.map((p, k) => ({ name: p.name, label: p.label, state: states[i + k] })), dir, { library, preview: true, width: 135, height: 240, hide: L.ctx.episode.hide });
      for (const p of part) {
        const m = res.missing[p.name];
        if (m?.length) { const e = missing.get(p.plan) ?? { shot: p.shot, names: new Set<string>() }; for (const x of m) e.names.add(x); missing.set(p.plan, e); }
      }
      for (const f of res.files) fs.rmSync(f, { force: true });
      o.onProgress?.(Math.min(picks.length, i + PART), picks.length);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const gaps = [...missing].map(([plan, e]) => ({ plan, shot: e.shot, missing: [...e.names].sort() })).sort((a, b) => a.shot - b.shot);
  const out: AssetsCheck = { key, frames: picks.length, shots: new Set(all.map((p) => p.plan)).size, gaps, seconds: (Date.now() - t0) / 1000, cached: false };
  if (o.cacheFile) { fs.mkdirSync(path.dirname(o.cacheFile), { recursive: true }); fs.writeFileSync(o.cacheFile, JSON.stringify(out, null, 1)); }
  return out;
}
