// The operations of the step «Сценарий» (docs/APP.md): the text by phrases, the gates of the script with the check of
// originality against the reference videos, the approval of the text. An approved text is a file beside the script,
// script-locked-vN.md with its .sha256: the only source of the voice text. Registered in ops.ts.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { GateFinding } from '@sancho/schema';
import { loadScriptEpisode, scriptStageGates, loadLocked, parseScriptId } from './script.ts';
import type { Operation } from './ops.ts';

const obj = (x: unknown, op: string): Record<string, unknown> => { if (!x || typeof x !== 'object' || Array.isArray(x)) throw new Error(`${op}: вход должен быть объектом с полями`); return x as Record<string, unknown>; };
const idOf = (o: Record<string, unknown>, op: string): string => { if (typeof o.id !== 'string' || !o.id.trim()) throw new Error(`${op}: нет поля id`); return parseScriptId(o.id.trim()).base; };

export interface ScriptView {
  id: string; title: string;
  phrases: { n: number; text: string; key: string | null; words: number; zone: string | null; actors: string[] }[];
  words: number;
  /** the approved text: its file and sum, and whether the script still says the same words */
  locked: { file: string; sha256: string; same: boolean } | null;
  lockError: string | null;
}
type RawPhrase = { n?: number; text: string; key?: string | string[]; zone?: string; actors?: { role?: string; name?: string }[] };
const wordsOf = (t: string) => t.split(/\s+/).filter(Boolean).length;

export const scriptRead: Operation<{ id: string }, ScriptView> = {
  name: 'script.read', title: 'Текст сценария по фразам', step: 'script', writes: false, input: 'id: эпизод',
  check: (x) => ({ id: idOf(obj(x, 'script.read'), 'script.read') }),
  run: (i) => {
    const S = loadScriptEpisode(i.id);
    const raw = S.script.phrases as unknown as RawPhrase[];
    const phrases = raw.map((p, k) => ({ n: p.n ?? k + 1, text: p.text, key: Array.isArray(p.key) ? p.key.join(', ') : p.key ?? null, words: wordsOf(p.text), zone: p.zone ?? null, actors: (p.actors ?? []).map((a) => a.role ?? a.name ?? '').filter(Boolean) }));
    const lk = loadLocked(path.dirname(S.scriptPath));
    const same = lk && 'text' in lk ? lk.phrases.length === phrases.length && lk.phrases.every((p, k) => p.text === phrases[k].text.trim()) : false;
    return { id: i.id, title: S.script.title ?? i.id, phrases, words: phrases.reduce((n, p) => n + p.words, 0),
      locked: lk && 'text' in lk ? { file: lk.file, sha256: lk.sha256, same } : null, lockError: lk && 'error' in lk ? lk.error : null };
  },
};

export interface ScriptCheck { pass: boolean; errors: number; notes: number; refs: number; findings: { requirement: string; severity: GateFinding['severity']; gate: string; text: string }[] }
/** the gates of the script; without an approved text 3.1 says so, which is not a fault of the text itself */
function check(id: string): { out: ScriptCheck; ofText: GateFinding[] } {
  const S = loadScriptEpisode(id);
  const g = scriptStageGates(S);
  const findings = g.findings.map((f) => ({ requirement: f.requirement, severity: f.severity, gate: f.gate, text: f.text }));
  const errors = findings.filter((f) => f.severity === 'error').length;
  return { out: { pass: errors === 0, errors, notes: findings.filter((f) => f.severity === 'warning').length, refs: g.refs, findings }, ofText: g.findings.filter((f) => f.severity === 'error' && f.gate !== 'voice') };
}

export const scriptCheck: Operation<{ id: string }, ScriptCheck> = {
  name: 'script.check', title: 'Ворота сценария', step: 'script', writes: false, input: 'id: эпизод. Проверки 2.1-2.8 (длина, слова, действия и предметы из каталога, оригинальность против образцов) и 3.1 (утверждённый текст)',
  check: (x) => ({ id: idOf(obj(x, 'script.check'), 'script.check') }),
  run: (i) => check(i.id).out,
};

export const scriptApprove: Operation<{ id: string }, { file: string; sha256: string; version: number; phrases: number; words: number; already: boolean }> = {
  name: 'script.approve', title: 'Утвердить текст', step: 'script', writes: true,
  input: 'id: эпизод. Пишет script-locked-vN.md с суммой рядом со сценарием; только если ворота сценария без ошибок',
  check: (x) => ({ id: idOf(obj(x, 'script.approve'), 'script.approve') }),
  episode: (i) => i.id,
  run: (i) => {
    const S = loadScriptEpisode(i.id);
    const dir = path.dirname(S.scriptPath);
    const raw = S.script.phrases as unknown as RawPhrase[];
    const texts = raw.map((p) => p.text.trim());
    const lk = loadLocked(dir);
    if (lk && 'text' in lk && lk.phrases.length === texts.length && lk.phrases.every((p, k) => p.text === texts[k])) {
      return { file: lk.file, sha256: lk.sha256, version: Number(/v(\d+)/.exec(lk.file)![1]), phrases: texts.length, words: texts.reduce((n, t) => n + wordsOf(t), 0), already: true };
    }
    const bad = check(i.id).ofText;
    if (bad.length) throw new Error(`текст не утверждён: ворота сценария с ошибками (${bad.length}): ${bad.slice(0, 5).map((f) => `${f.requirement} ${f.text}`).join('; ')}`);
    const n = fs.readdirSync(dir).map((f) => Number(/^script-locked-v(\d+)\.md$/.exec(f)?.[1] ?? 0)).reduce((a, b) => Math.max(a, b), 0) + 1;
    const words = texts.reduce((k, t) => k + wordsOf(t), 0);
    const slug = path.basename(dir);
    const date = new Date().toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }).replace(' г.', '');
    const body = [`# ${slug} · locked v${n} · ${date}`, '', `Название: ${S.script.title ?? slug}`, `Слов: ${words}`, `Фраз: ${texts.length}`, '',
      'Текст озвучки по фразам (одна фраза это один план; ключевые слова размечены только в script.json):', '', ...texts.map((t, k) => `${k + 1}. ${t}`), ''].join('\n');
    const file = `script-locked-v${n}.md`;
    const sha256 = crypto.createHash('sha256').update(body).digest('hex');
    fs.writeFileSync(path.join(dir, file), body);
    fs.writeFileSync(path.join(dir, file.replace(/\.md$/, '.sha256')), `${sha256}  ${file}\n`);
    return { file, sha256, version: n, phrases: texts.length, words, already: false };
  },
  summary: (o) => (o.already ? `текст уже утверждён: ${o.file}` : `текст утверждён: ${o.file} (фраз ${o.phrases}, слов ${o.words}, sha256 ${o.sha256.slice(0, 12)})`),
};

export const SCRIPT_OPERATIONS = [scriptRead, scriptCheck, scriptApprove];
