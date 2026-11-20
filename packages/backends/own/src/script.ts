// A script as data (ADR 0012, decision 40): the steps of a cartoon with their places, actions, lines and voiced
// reactions, the captions, the music by its seconds, what is planted and where it is answered, where every act breaks
// off. It is checked against the standard before anything is staged or voiced, and it is the one source of the lines:
// a plan takes its lines from the script by the step, and a line of the script no shot has used is found. Pure.
import { musicIssues, wordsOf } from './plan-checks.ts';
import { norm, type Measured } from './standard.ts';

export interface ScriptLine {
  who: string; text: string;
  /** a voiced reaction (a cry, a laugh, «Huh?!») rather than a line of the dialogue */
  reaction?: boolean;
  /** how it is said or where it stands, in the script's own words (a note for the staging) */
  note?: string;
  /** the words are a caption of the shot already: no words at the bottom */
  sub?: boolean;
}
export interface ScriptStep {
  id: string; seconds: number; scene: string; action: string; lines: ScriptLine[];
  captions?: string[];
  /** why this step has no voice (a silence on purpose) */
  silence?: string;
  /** what is planted here, or which plant is answered (the keys of the script's own list) */
  plant?: string; answer?: string;
}
export interface ScriptScene { id: string; title: string; act: string; seconds: number }
export interface ScriptAct { id: string; title: string; from: number; to: number; cliff?: string; hook?: boolean }
export interface Script {
  id: string; title: string; version: number;
  /** the least and the most the finished video lasts, seconds */
  length: [number, number];
  /** the speakers of the script and the hero of the series each one is */
  speakers: Record<string, string>;
  acts: ScriptAct[]; scenes: ScriptScene[]; steps: ScriptStep[];
  music: { t: number; track: string | null; what?: string }[];
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
/** What a script misses of the standard, and its measures for a report. The seconds are the script's own plan. */
export function checkScript(s: Script): { misses: string[]; measured: Measured[] } {
  const misses: string[] = [], total = s.steps.reduce((sum, x) => sum + x.seconds, 0), words = s.steps.reduce((sum, x) => sum + x.lines.reduce((w, l) => w + wordsOf(l.text), 0), 0);
  const ids = new Set<string>();
  for (const st of s.steps) {
    if (ids.has(st.id)) misses.push(`script: шаг ${st.id} записан дважды`);
    ids.add(st.id);
    if (!s.scenes.some((sc) => sc.id === st.scene)) misses.push(`script: у шага ${st.id} нет сцены «${st.scene}»`);
    for (const l of st.lines) if (!s.speakers[l.who]) misses.push(`script: в шаге ${st.id} говорит «${l.who}», а такого героя в сценарии нет`);
  }
  // the speech: the words a minute of the whole and of every act, a voice in every step
  const wpm = total ? (words / total) * 60 : 0, NW = norm('wpm').min;
  if (wpm < NW) misses.push(`wpm: ${wpm.toFixed(0)} слов в минуту по сценарию (${words} слов на ${total} с), норма от ${NW}`);
  const byAct = s.acts.map((a) => {
    const steps = s.steps.filter((x) => s.scenes.find((sc) => sc.id === x.scene)?.act === a.id), sec = steps.reduce((sum, x) => sum + x.seconds, 0), w = steps.reduce((sum, x) => sum + x.lines.reduce((q, l) => q + wordsOf(l.text), 0), 0);
    return { a, steps, sec, wpm: sec ? (w / sec) * 60 : 0 };
  });
  for (const x of byAct) if (x.sec >= 60 && x.wpm < norm('wpm minute').min) misses.push(`wpm minute: в акте «${x.a.title}» ${x.wpm.toFixed(0)} слов в минуту, норма от ${norm('wpm minute').min} в каждой минуте`);
  const mute = s.steps.filter((x) => !x.lines.length && !x.silence);
  for (const x of mute) misses.push(`script voice: шаг ${x.id} без реплики и без голосовой реакции (тишину шаг называет сам: silence)`);
  // the hook: the first act is one, it fits the first seconds and has a voice
  const first = byAct[0], NH = norm('script hook').seconds;
  const hookOk = !!first && !!first.a.hook && first.a.to - first.a.from <= NH + 1e-6 && first.steps.some((x) => x.lines.length > 0);
  if (!hookOk) misses.push(`script hook: первые ${NH} с ролика должны быть хуком с репликой (акт с пометкой hook, не длиннее ${NH} с)`);
  // every act but the last breaks off
  const noCliff = s.acts.slice(0, -1).filter((a) => !a.hook && !a.cliff);
  for (const a of noCliff) misses.push(`script cliff: у акта «${a.title}» нет обрыва в конце`);
  // the picture changes: no scene longer than the standard lets
  const NS = norm('script scene'), long = s.scenes.filter((sc) => sc.seconds > NS.max);
  for (const sc of long) misses.push(`script scene: сцена «${sc.title}» длится ${sc.seconds} с, дольше ${NS.max}`);
  const sceneMean = s.scenes.length ? s.scenes.reduce((sum, sc) => sum + sc.seconds, 0) / s.scenes.length : 0;
  // the music by its seconds
  const NM = norm('music') as { min: number; max: number }, music = musicIssues(s.music.map((m) => ({ t: m.t, file: m.track })), s.music.map((m) => m.t), total, NM, 0.05);
  for (const m of music) misses.push(`music: ${m.why}`);
  // what is planted is answered
  const plants = s.steps.filter((x) => x.plant).map((x) => x.plant!), lost = plants.filter((p) => !s.steps.some((x) => x.answer === p));
  for (const p of lost) misses.push(`script: посев «${p}» остался без ответа`);
  // the length the script plans
  if (total < s.length[0] || total > s.length[1]) misses.push(`script: шаги дают ${total} с, а ролик задуман от ${s.length[0]} до ${s.length[1]} с`);
  const measured: Measured[] = [
    { id: 'wpm', value: wpm.toFixed(0), ok: wpm >= NW },
    { id: 'wpm minute', value: `по актам от ${Math.min(...byAct.map((x) => x.wpm)).toFixed(0)} до ${Math.max(...byAct.map((x) => x.wpm)).toFixed(0)}`, ok: byAct.every((x) => x.sec < 60 || x.wpm >= norm('wpm minute').min) },
    { id: 'script voice', value: `${mute.length} шагов без голоса из ${s.steps.length}, тишина по замыслу в ${s.steps.filter((x) => x.silence).length}`, ok: mute.length === 0 },
    { id: 'script hook', value: first ? `${first.a.to - first.a.from} с, реплик ${first.steps.reduce((n, x) => n + x.lines.length, 0)}` : 'нет', ok: hookOk },
    { id: 'script cliff', value: `${s.acts.filter((a) => a.cliff).length} из ${Math.max(0, s.acts.filter((a) => !a.hook).length - 1)}`, ok: noCliff.length === 0 },
    { id: 'script scene', value: `в среднем ${sceneMean.toFixed(0)} с, самая долгая ${Math.max(0, ...s.scenes.map((sc) => sc.seconds))} с`, ok: long.length === 0 },
    { id: 'music', value: `${music.length} замечаний на ${s.music.length} кусков`, ok: music.length === 0 },
  ];
  return { misses, measured };
}

/** The lines of a script (of one act, or of all) as an order for the voices: every text of a speaker once. */
export function scriptLines(s: Script, act?: string): { who: string; text: string; step: string }[] {
  const seen = new Set<string>(), out: { who: string; text: string; step: string }[] = [];
  for (const st of s.steps) {
    if (act && s.scenes.find((sc) => sc.id === st.scene)?.act !== act) continue;
    for (const l of st.lines) { const key = `${l.who}|${l.text}`; if (!seen.has(key)) { seen.add(key); out.push({ who: l.who, text: l.text, step: st.id }); } }
  }
  return out;
}

/** The lines of a script handed to a staging by the step, and what is left: a line of the script no shot has used. */
export class ScriptReader {
  private readonly used = new Set<string>();
  readonly script: Script;
  constructor(script: Script) { this.script = script; }
  /** the k-th line of a step (from 0), as a beat of the stager takes it */
  say(step: string, k: number, o: { t?: number; over?: number } = {}): { who: string; text: string; t?: number; over?: number; sub?: boolean } {
    const st = this.script.steps.find((x) => x.id === step);
    if (!st) throw new Error(`в сценарии нет шага ${step}`);
    const l = st.lines[k];
    if (!l) throw new Error(`в шаге ${step} сценария реплик ${st.lines.length}, нет реплики ${k}`);
    if (this.used.has(`${step}#${k}`)) throw new Error(`реплика ${k} шага ${step} («${l.text}») уже стоит в плане`);
    this.used.add(`${step}#${k}`);
    return { who: l.who, text: l.text, ...(o.t !== undefined ? { t: o.t } : {}), ...(o.over !== undefined ? { over: o.over } : {}), ...(l.sub === false ? { sub: false } : {}) };
  }
  /** the lines of the given steps (or acts) the staging has not used */
  unused(o: { act?: string; steps?: string[] } = {}): string[] {
    const out: string[] = [];
    for (const st of this.script.steps) {
      if (o.act && this.script.scenes.find((sc) => sc.id === st.scene)?.act !== o.act) continue;
      if (o.steps && !o.steps.includes(st.id)) continue;
      st.lines.forEach((l, k) => { if (!this.used.has(`${st.id}#${k}`)) out.push(`${st.id}#${k} ${l.who}: «${l.text}»`); });
    }
    return out;
  }
}
