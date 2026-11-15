// The gates of the plan's intent (coordinator, 15 Nov, after the experiment director-solved and the full draft v1 of
// mom-shrinks): what the director asked of a frame is in it. The size of the frame is not more than one step from the
// wish (wish.size; the solver framed 4a, 46 and 50 a size or two wider than wished: a small hero and an empty half of
// the frame), and the thing of the map the phrase names is in the picture (cam.things; in 22 «than the bus» the bus
// was a corner of the frame). Both are judged over the whole shot, from the measures the frame and world gates take.
import type { GateFinding, ResolvedShot } from '@sancho/schema';
import type { FrameMeasure } from './frame.ts';
import { WORLD_RULES, type WorldMeasure } from './world.ts';
import { pastLine } from './frame.ts';

/**
 * The director's sizes (plan wish.size) as the hero's head in the frame, a share of its height: the bounds of his own 48
 * hand frames of granny-loud that he marked with a wish (15 Nov; medians: close 0.19, medium 0.18, wide 0.11). A frame
 * wider than wished has a smaller head than the smallest of his frames of that size, a closer one a bigger head than the
 * biggest; within the bounds the frame is at most a step from the wish (coordinator: «не больше ступени»). The geometric
 * noise band (GEOM_BAND) is on top.
 */
export const WISH_HEAD: Record<string, { min?: number; max?: number; ru: string }> = {
  macro: { min: 0.26, ru: 'деталь' }, close: { min: 0.17, ru: 'крупный' }, medium: { min: 0.11, max: 0.3, ru: 'средний' }, wide: { max: 0.22, ru: 'общий' },
};

export interface IntentRules {
  /** a thing of the phrase is in the picture when it covers this share of the frame in at least thing_probes of the probes */
  thing_min: number; thing_probes: number;
}
export const INTENT_RULES: IntentRules = { thing_min: 0.04, thing_probes: 0.5 };

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN; };
const list = (x: unknown): string[] => (Array.isArray(x) ? x.map(String) : typeof x === 'string' && x ? [x] : []);

/**
 * The size of the frame against the plan's wish: the hero's head in the frame (the median over the shot's probes where the
 * face is seen) within the bounds of WISH_HEAD. A hero framed in part on purpose, growing or flying off on a blow has no
 * size to judge.
 */
export function wishSizeFindings(ms: FrameMeasure[], shot: ResolvedShot): GateFinding[] {
  const wish = (shot as { wish?: { size?: string } }).wish?.size;
  const W = wish ? WISH_HEAD[wish] : undefined;
  if (!W || !ms.length) return [];
  const usable = ms.filter((m) => !m.part && !m.growing && !m.knocked && m.head[4]);
  if (usable.length < ms.length / 2) return [];
  const h = median(usable.map((m) => m.headH));
  const out: GateFinding[] = [];
  const say = (p: ReturnType<typeof pastLine>, text: string) => { if (p) out.push({ gate: 'frame', requirement: '5.3', severity: p.severity, shot: ms[0].shot, t: +ms[0].t.toFixed(3), text, over: p.over }); };
  if (W.min !== undefined) say(pastLine(h, W.min, 'min'), `крупность по замыслу: голова ${Math.round(h * 100)}% кадра, для «${W.ru}» (wish.size ${wish}) от ${Math.round(W.min * 100)}%: кадр шире замысла`);
  if (W.max !== undefined) say(pastLine(h, W.max, 'max'), `крупность по замыслу: голова ${Math.round(h * 100)}% кадра, для «${W.ru}» (wish.size ${wish}) до ${Math.round(W.max * 100)}%: кадр ближе замысла`);
  return out;
}

/**
 * The things of the map the phrase names (cam.things: names of the place's models, «Bus»): each covers thing_min of the
 * frame in at least thing_probes of the probes, by the rays of the world gates (a thing behind a wall is not seen).
 */
export function thingFindings(ws: WorldMeasure[], shot: ResolvedShot, R: IntentRules = INTENT_RULES): GateFinding[] {
  const names = list((shot.cam as { things?: unknown }).things);
  if (!names.length || !ws.length) return [];
  const out: GateFinding[] = [];
  for (const n of names) {
    const shares = ws.map((w) => w.things?.[n] ?? 0);
    const k = shares.filter((x) => x >= R.thing_min).length;
    if (k / ws.length < R.thing_probes) out.push({ gate: 'world', requirement: '2.1', severity: 'error', shot: ws[0].shot, t: +ws[0].t.toFixed(3),
      text: `предмет фразы ${n} не в кадре: от ${Math.round(R.thing_min * 100)}% кадра в ${k} из ${ws.length} проб (больше всего ${Math.round(Math.max(...shares) * 100)}%)` });
  }
  return out;
}

/**
 * The partner of the plan (cam.with) hidden behind the hero or the scene for most of the shot (the experiment
 * director-solved, 18a and 4a: the second actor stood in the middle of the frame behind the hero): its face hidden past
 * WORLD_RULES.hidden_face_max in at least half of the probes where its head is in the frame. A short pass in front of it
 * (v11 11: Max over the tiny granny for 0.17 s) is not a finding.
 */
export function partnerFindings(wms: WorldMeasure[], shot: ResolvedShot, hiddenMax = WORLD_RULES.hidden_face_max): GateFinding[] {
  const out: GateFinding[] = [];
  const who = new Set(wms.flatMap((w) => (w.withSeen ?? []).map((x) => x.who)));
  for (const n of who) {
    const xs = wms.map((w) => (w.withSeen ?? []).find((x) => x.who === n)).filter((x): x is NonNullable<typeof x> => !!x);
    const hidden = xs.filter((x) => 1 - x.seen > hiddenMax);
    if (!xs.length || hidden.length / xs.length < 0.5) continue;
    const by = hidden.map((x) => x.by).find(Boolean);
    out.push({ gate: 'world', requirement: '5.4', severity: 'error', shot: wms[0].shot, t: +wms[0].t.toFixed(3),
      text: `лицо ${n} (cam.with) закрыто${by ? `: ${by.split('.').slice(-2).join('.')}` : ''} в ${hidden.length} из ${xs.length} проб` });
  }
  return out;
}

/** the gates of the intent of one shot from the measures of its probes (frame and world) */
export function intentFindings(fms: FrameMeasure[], wms: WorldMeasure[], shot: ResolvedShot, R: IntentRules = INTENT_RULES): GateFinding[] {
  return [...wishSizeFindings(fms, shot), ...thingFindings(wms, shot, R), ...partnerFindings(wms, shot)];
}
