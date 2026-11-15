// «пересчитать» from the command line: the reference measured again by the current measurer (audit K-1 and K-2), the
// operation of src/corridors-measure.ts that the «Образцы» screen calls.
//   node packages/media/tools/reference-corridors.ts --ref <IbGoMtWk6-0.mp4> [--other <0qXh-DmUzYU.mp4> ...] [--out <file>]
// Writes measurer, reference, spans (hook 0-18.8 s, 10, 20, 30 and 60 s from the start and the whole video) and the
// other videos of the channel style (their hook and first minute); the hand-written corridors and their basis stay as
// they are in the file. Heavy: run it through the machine's queue of heavy tasks.
import { mediaTools } from '../src/tools.ts';
import { measureReference } from '../src/corridors-measure.ts';

const argv = process.argv.slice(2);
const opt = (k: string, d?: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const all = (k: string) => argv.flatMap((a, i) => (a === `--${k}` && argv[i + 1] ? [argv[i + 1]] : []));
const ref = opt('ref');
if (!ref) { console.error('нужен --ref: файл образца (Gneef IbGoMtWk6-0)'); process.exit(2); }
const others = all('other');
const rc = await measureReference(mediaTools(), { ref, ...(others.length ? { others } : {}), out: opt('out'), onSpan: (s) => console.error(`${s.n} из ${s.total}: ${s.file}, первые ${s.dur} с`) });
const h = rc.spans.hook.numbers;
console.log(`таблица образца ${rc.reference.id}: начало: камера ${h.camera_smooth} %/с, рывков ${h.jumps_per_min} и склеек ${h.cuts_per_min} в минуту, герои ${h.scene_median}`);
