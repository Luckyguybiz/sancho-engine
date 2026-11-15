// The voice step of an episode from the command line: the operations of src/voice-ops.ts (the same ones the window's
// «Голос» screen and an agent call), one per stage.
//   node packages/media/tools/voice-episode.ts --episode <episode dir> --stage state|plan|gen|build|check|report|ear|approve
//     [--out <voice dir>] [--budget <characters>] [--retake Q,L] [--old <previous voice dir>] [--by <name>]
// state:   what the voice has (blocks, track, check, spend, what to do next). Nothing is spent.
// plan:    the same with the text's gate 3.1 and what the account has left. Nothing is generated.
// gen:     «записать» (and with --retake «повторить блок»): gate 3.1, then the blocks that are not recorded, within the
//          budget of characters kept in spend.json.
// build:   «выровнять темп»: the track and word map from the takes, the pauses trimmed, gate 3.2.
// check:   «сверить слова»: the recogniser against the words of the map, the report; report: the report again.
// ear:     what an ear would catch: loudness by block, joins of lines, the longest pauses.
// approve: «утвердить» by --by, with --basis (why: what was checked and how).
// The key is read from the system key store at the moment of a request and is never printed or written.
import path from 'node:path';
import { keychainStore } from '@sancho/platform';
import { ElevenLabs } from '../src/voice.ts';
import { voiceState, voiceRecord, voicePace, voiceCheck, voiceApprove, earCheck, VOICE_DIR } from '../src/voice-ops.ts';

const argv = process.argv.slice(2);
const opt = (k: string, d?: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const episode = opt('episode'), stage = opt('stage', 'state')!;
if (!episode) { console.error('нужна --episode: папка эпизода'); process.exit(2); }
const voiceDir = opt('out') ?? path.join(episode, VOICE_DIR);
const budget = opt('budget') ? Number(opt('budget')) : undefined;
const retake = (opt('retake') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const by = opt('by') ?? 'командная строка';
const keys = { get: async (n: string) => keychainStore().get(n) };
const say = (f: { requirement?: string; severity: string; text: string }) => console.log(`ворота ${f.requirement ?? ''} ${f.severity}: ${f.text}`);

try {
  if (stage === 'state' || stage === 'plan') {
    const s = await voiceState(episode, { keys, voiceDir });
    console.log(`утверждённый текст ${s.locked.file}, sha256 ${s.locked.sha256.slice(0, 12)} сходится`);
    console.log(`голос ${s.voice.voiceId}, модель ${s.voice.model}, stability ${s.voice.stability}, similarity ${s.voice.similarity}, скорость ${s.voice.speed}`);
    console.log(`блоков ${s.blocks.length}, символов всего ${s.chars.all}; записано ${s.blocks.filter((b) => b.recorded).length}, записать ещё ${s.chars.todo} символов`);
    s.findings.forEach(say);
    if (!s.findings.length) console.log('ворота 3.1: без находок');
    console.log(`отправлено по этому ролику ${s.spend.total} символов из ${budget ?? s.spend.budget}, запросов ${s.spend.requests}, повторов ${s.spend.retakes}`);
    if (s.track) console.log(`дорожка ${s.track.pacedS} с${s.track.fresh ? '' : ' (старше дублей)'}, ${s.track.wpm} слов в минуту, тишина ${Math.round(s.track.silenceShare * 1000) / 10}%, самая долгая пауза ${s.track.silenceMaxMs} мс`);
    if (s.check) console.log(`сверка${s.check.fresh ? '' : ' (старой дорожки)'}: расхождение ${(s.check.wer * 100).toFixed(2)}%, ${s.check.mismatches.length} слов`);
    if (s.approved) console.log(`утверждён: ${s.approved.by}, ${s.approved.at}`);
    console.log(`ключ ElevenLabs в хранилище: ${s.key ? 'есть' : 'нет'}; состояние: ${s.step}; дальше: ${s.next}`);
    if (stage === 'plan' && s.key) { const left = await new ElevenLabs(keys).remaining(); console.log(`на счёте ElevenLabs осталось ${left.chars} символов${left.tier ? `, тариф ${left.tier}` : ''}`); }
    process.exit(s.findings.some((f) => f.severity === 'error') ? 1 : 0);
  }
  if (stage === 'gen') {
    const r = await voiceRecord(episode, { keys, budget, retake, by, voiceDir, onBlock: (n, c, sec) => console.log(`en-${n} ${c} символов ${sec.toFixed(2)} с`) });
    r.findings.forEach(say);
    if (r.findings.some((f) => f.severity === 'error')) { console.error('ворота 3.1 не пройдены: ничего не записано'); process.exit(1); }
    console.log(`записано блоков ${r.generated.length}, из кэша ${r.cached.length}, символов этим запуском ${r.chars}; всего по ролику ${r.spend.total} из ${r.spend.budget}`);
    if (r.stopped) { console.error(r.stopped); process.exit(1); }
    process.exit(0);
  }
  if (stage === 'build') {
    const r = voicePace(episode, { by, voiceDir });
    for (const f of r.movedCuts) console.log(`граница фраз ${f.before}|${f.after} (блок ${f.block}): времена сервиса ставили разрез в звук (${f.cutS} с, ${f.cutDb} дБ), разрез перенесён в тишину (${f.quietS} с, ${f.quietDb} дБ)`);
    console.log(`собрано ${r.assembledS} с, после темпа ${r.pacedS} с (${r.edits} правок пауз); слов ${r.words}`);
    console.log(`темп ${r.stats.wpm} слов в минуту, тишина ${Math.round(r.stats.silenceShare * 1000) / 10}%, самая долгая пауза ${r.stats.silenceMaxMs} мс`);
    r.gates.forEach(say);
    if (!r.gates.length) console.log('ворота 3.2: без находок');
    process.exit(0);
  }
  if (stage === 'check' || stage === 'report') {
    const c = voiceCheck(episode, { by, voiceDir, again: stage === 'report', against: opt('old') });
    console.log(`сверка: слов ${c.words}, услышано ${c.heard}, расхождение ${(c.wer * 100).toFixed(2)}%`);
    for (const m of c.mismatches) console.log(`  ${m.t} с, строка ${m.line}, блок ${m.block}: ${m.text}`);
    console.log(`время слов против распознавателя: дальше 0,3 с ${c.word_times_off.length}`);
    for (const m of c.word_times_off) console.log(`  ${m.t} с, строка ${m.line}, блок ${m.block}: «${m.word}» в карте ${m.map_minus_heard_s > 0 ? 'позже' : 'раньше'} на ${Math.abs(m.map_minus_heard_s)} с`);
    process.exit(0);
  }
  if (stage === 'ear') {
    const r = earCheck(episode, { voiceDir });
    console.log(`громкость речи по блокам, дБ: ${r.blocks.map((b) => `${b.name} ${b.db}`).join(', ')}`);
    console.log(r.loudOff.length ? `блоки громче или тише соседей больше чем на 2 дБ: ${r.loudOff.map((b) => `${b.name} (${b.step > 0 ? '+' : ''}${b.step})`).join(', ')}` : 'блоков громче или тише соседей больше чем на 2 дБ нет');
    console.log(r.joins.length ? `стыки фраз со звуком: ${r.joins.map((j) => `после фразы ${j.after} на ${j.t} с: ${j.kind}, ${j.detail}`).join('; ')}` : 'стыки фраз чистые: обрывов слов и щелчков нет');
    console.log(`самые долгие паузы: ${r.longest.map((p) => `${p.ms} мс после «${p.after}» на ${p.t} с`).join('; ')}`);
    process.exit(0);
  }
  if (stage === 'approve') {
    const a = await voiceApprove(episode, { by, basis: opt('basis'), voiceDir });
    console.log(`голос утверждён: ${a.by}, ${a.at}${a.basis ? `; основание: ${a.basis}` : ''}`);
    process.exit(0);
  }
  console.error(`неизвестный этап ${stage}`);
  process.exit(2);
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
