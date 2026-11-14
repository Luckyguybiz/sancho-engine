// Script and plan gates (requirements 2.1, 2.2, 2.3, 2.6, 2.7, 2.8, 3.3, 3.4): checked before the voice is generated and
// before anything is recorded, on the script written for the engine and on the plan. Pure: catalogs come in as data.
import type { GateFinding } from '@sancho/schema';
import type { ScriptJson } from '@sancho/core';

export interface Catalogs {
  zones: string[]; roles: string[]; poses: string[]; props: string[]; effects: string[];
  marks?: Record<string, string[]>; // zone -> its marks (an unknown mark put the actor in the middle of the zone in silence)
  sounds?: string[];        // ids of library/audio/sources-catalog.json
  music?: string[];         // allowed music files (basename), by Nikita's decisions
}
export interface ScriptRules { minSeconds: number; maxSeconds: number; rate: number; titleMax: number; minZones: number; minScaleOrFx: number; hookSeconds: number }
export const SCRIPT_RULES: ScriptRules = { minSeconds: 110, maxSeconds: 135, rate: 2.8, titleMax: 60, minZones: 3, minScaleOrFx: 2, hookSeconds: 3 };

const DASH = /[–—]/;
const PHYSICAL = new Set(['fall', 'jump', 'run', 'step', 'turn']);
const f = (requirement: string, text: string, n?: number, severity: GateFinding['severity'] = 'error'): GateFinding =>
  ({ gate: 'script', requirement, severity, shot: n, text });
const scaleOf = (x: unknown) => (typeof x === 'string' ? (x.startsWith('scale') ? 2 : 1) : ((x as { value?: number })?.value ?? 1));

export function scriptGates(s: ScriptJson & { words?: number }, cat: Catalogs, R: ScriptRules = SCRIPT_RULES): GateFinding[] {
  const out: GateFinding[] = [];
  const words = s.phrases.reduce((n, p) => n + p.text.split(/\s+/).filter(Boolean).length, 0);
  const secs = words / R.rate;
  // 2.6 length and tempo come from the text: the voice is never sped up
  if (secs < R.minSeconds || secs > R.maxSeconds) out.push(f('2.6', `${words} слов: около ${Math.round(secs)} с при темпе ${String(R.rate).replace('.', ',')} слова в секунду, цель от ${R.minSeconds} до ${R.maxSeconds} с`));
  // 2.8 English title up to 60 characters, no long or middle dashes anywhere the viewer reads
  if (!s.title) out.push(f('2.8', 'нет названия'));
  else {
    if (s.title.length > R.titleMax) out.push(f('2.8', `название ${s.title.length} знаков, больше ${R.titleMax}`));
    if (/[А-Яа-яЁё]/.test(s.title)) out.push(f('2.8', 'название не на английском'));
  }
  for (const p of s.phrases) {
    if (DASH.test(p.text)) out.push(f('2.8', `тире в тексте фразы «${p.text}»`, p.n));
    for (const a of p.actors) if (a.tag && DASH.test(a.tag)) out.push(f('2.8', `тире на табличке «${a.tag}»`, p.n));
  }
  if (s.title && DASH.test(s.title)) out.push(f('2.8', 'тире в названии'));
  // 2.1 every phrase is an action, a scale move or a change of place
  s.phrases.forEach((p, i) => {
    const acted = p.actors.some((a) => (a.act && a.act !== a.pose) || (a.move && PHYSICAL.has(a.move)));
    const moved = i > 0 && s.phrases[i - 1].zone !== p.zone;
    const fx = (p.effect ?? []).length > 0 || (p.scale ?? []).some((x) => scaleOf(x) !== 1) || p.actors.some((a) => (a.scale ?? 1) !== 1);
    if (!acted && !moved && !fx) out.push(f('2.1', `фраза «${p.text}»: никто ничего не делает, нет масштаба и смены места`, p.n));
  });
  // 2.2 the hook: in the first seconds a physical action plus an effect or a scale move
  const hook = s.phrases.filter((p) => (p.t0 ?? 0) < R.hookSeconds);
  if (hook.length && !hook.some((p) => p.actors.some((a) => (a.move && PHYSICAL.has(a.move)) || (a.act && a.act !== a.pose)))) out.push(f('2.2', 'в первые 3 с нет физического действия героя'));
  if (hook.length && !hook.some((p) => (p.effect ?? []).length || (p.scale ?? []).some((x) => scaleOf(x) !== 1))) out.push(f('2.2', 'в первые 3 с нет эффекта или приёма масштаба'));
  // 2.3 places, scale moves and effects over the video, ending on an action
  const zones = new Set(s.phrases.map((p) => p.zone));
  if (zones.size < R.minZones) out.push(f('2.3', `зон ${zones.size}, нужно не меньше ${R.minZones}`));
  const tricks = s.phrases.filter((p) => (p.effect ?? []).length || (p.scale ?? []).some((x) => scaleOf(x) !== 1) || p.actors.some((a) => (a.scale ?? 1) !== 1)).length;
  if (tricks < R.minScaleOrFx) out.push(f('2.3', `приёмов масштаба и эффектов ${tricks}, нужно не меньше ${R.minScaleOrFx}`));
  const last = s.phrases[s.phrases.length - 1];
  if (last && !last.actors.some((a) => (a.act && a.act !== a.pose) || (a.move && PHYSICAL.has(a.move)))) out.push(f('2.3', `финал «${last.text}» без действия`, last.n));
  // 2.7 only what the warehouse has
  const has = (list: string[], x?: string | null) => !x || list.includes(x);
  for (const p of s.phrases) {
    if (!has(cat.zones, p.zone)) out.push(f('2.7', `зоны ${p.zone} нет на складе`, p.n));
    for (const a of p.actors) {
      if (!has(cat.roles, a.role)) out.push(f('2.7', `роли ${a.role} нет на складе`, p.n));
      if (a.mark && cat.marks?.[p.zone] && !cat.marks[p.zone].includes(a.mark)) out.push(f('2.7', `метки ${a.mark} нет в зоне ${p.zone} (есть: ${cat.marks[p.zone].join(', ')})`, p.n));
      for (const pose of [a.pose, a.act]) if (!has(cat.poses, pose)) out.push(f('2.7', `позы ${pose} нет на складе`, p.n));
      if (!has(cat.props, a.prop)) out.push(f('2.7', `предмета ${a.prop} нет на складе`, p.n));
    }
    for (const e of p.effect ?? []) if (!has(cat.effects, e === 'sparkle' ? 'sparkles' : e) && !has(cat.effects, e)) out.push(f('2.7', `эффекта ${e} нет на складе`, p.n));
  }
  return out;
}

/** 3.3 one music track of ours from the first frame, 3.4 sounds only from the licensed catalog */
export function planAudioGates(plan: { music?: string; sfx?: { id: string; t: number }[] }, cat: Pick<Catalogs, 'sounds' | 'music'>): GateFinding[] {
  const out: GateFinding[] = [];
  const base = (p: string) => p.split(/[\\/]/).pop() ?? p;
  if (plan.music && cat.music && !cat.music.some((m) => base(plan.music as string).startsWith(m))) out.push({ gate: 'audio', requirement: '3.3', severity: 'error', text: `музыка ${base(plan.music)} не из разрешённых (${cat.music.join(', ')})` });
  for (const c of plan.sfx ?? []) if (cat.sounds && !cat.sounds.includes(c.id)) out.push({ gate: 'audio', requirement: '3.4', severity: 'error', t: c.t, text: `звука ${c.id} нет в каталоге с лицензией` });
  return out;
}
