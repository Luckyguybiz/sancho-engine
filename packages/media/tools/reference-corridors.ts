// The reference's numbers measured again by the current measurer (app 15 Nov, audit K-1 and K-2):
//   node packages/media/tools/reference-corridors.ts --ref <IbGoMtWk6-0.mp4> [--other <0qXh-DmUzYU.mp4> ...] [--out <file>]
// Writes measurer, reference, spans (hook 0-18.8 s, 10, 20, 30 and 60 s from the start and the whole video) and the
// other videos of the channel style (their hook and first minute); the hand-written corridors and their basis stay as
// they are in the file. Heavy: run it through the machine's queue of heavy tasks.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { acceptNumbers, sceneMotion, mediaTools, probe, MW, MH, SCENE_ZONE, STILL_THR, CAPTION_BAND, type MediaTools } from '../src/index.ts';
import { CORRIDORS_FILE, MEASURER_FILES, measurerSha256, type ReferenceCorridors, type ReferenceSpan } from '../src/corridors.ts';

const argv = process.argv.slice(2);
const opt = (k: string, d?: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const all = (k: string) => argv.flatMap((a, i) => (a === `--${k}` && argv[i + 1] ? [argv[i + 1]] : []));
const ref = opt('ref');
if (!ref) { console.error('нужен --ref: файл образца (Gneef IbGoMtWk6-0)'); process.exit(2); }
const out = opt('out', CORRIDORS_FILE)!;
const prev = JSON.parse(fs.readFileSync(out, 'utf8')) as ReferenceCorridors; // the corridors and their basis are kept
const tools = mediaTools();

const ACCEPT_KEYS = ['camera_smooth', 'camera_pan', 'camera_zoom', 'camera_speed', 'jumps_per_min', 'cuts_per_min', 'shots', 'shot_len_median', 'frozen_share', 'motion_mean', 'saturation', 'contrast', 'detail'];
const SCENE_KEYS = ['scene_median', 'scene_p90', 'still_share', 'longest_still_s', 'still_shot_share', 'hook_cuts_10s'];

async function span(t: MediaTools, file: string, dur: number): Promise<ReferenceSpan> {
  const a = await acceptNumbers(t, file, { start: 0, dur });
  const s = (await sceneMotion(t, file, { start: 0, dur })).summary as unknown as Record<string, number>;
  const numbers: Record<string, number> = {};
  for (const k of ACCEPT_KEYS) if (Number.isFinite(a[k])) numbers[k] = a[k];
  for (const k of SCENE_KEYS) if (Number.isFinite(s[k])) numbers[k] = s[k];
  console.error(`${path.basename(file)} 0-${dur}: камера ${numbers.camera_smooth}, рывков ${numbers.jumps_per_min}/мин, склеек ${numbers.cuts_per_min}/мин, герои ${numbers.scene_median}`);
  return { start: 0, dur, numbers };
}

const sha = (f: string) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const idOf = (f: string) => path.basename(f).replace(/\.[^.]+$/, '');
const durOf = (f: string) => Number(probe(tools, f, false).durationS.toFixed(3));

const bm = /y=ih\*([\d.]+).*h=ih\*([\d.]+)/.exec(CAPTION_BAND);
if (!bm) throw new Error('полоса титров измерителя не разобрана');
const band = [Number(bm[1]), Number((Number(bm[1]) + Number(bm[2])).toFixed(4))];
const dur = durOf(ref);
const hook = await span(tools, ref, 18.8);
const by_length: ReferenceSpan[] = [];
for (const d of [10, 20, 30, 60]) if (d < dur) by_length.push(await span(tools, ref, d));
const whole = await span(tools, ref, dur);
const others: ReferenceCorridors['others'] = [];
for (const f of all('other')) {
  const spans = [await span(tools, f, 18.8)];
  if (durOf(f) > 60) spans.push(await span(tools, f, 60));
  others.push({ id: idOf(f), file_sha256: sha(f), spans });
}

const rc: ReferenceCorridors = {
  version: 1,
  measurer: { sha256: measurerSha256(), files: MEASURER_FILES.map((f) => `packages/media/src/${f}`), ffmpeg: tools.ffmpegVersion(),
    // what the numbers were measured with, for a model of them before a render (no copies of these in other packages)
    params: { grid: [MW, MH], scene_zone: SCENE_ZONE, caption_band: band, still_thr: STILL_THR, camera_window_s: 1 / 3, camera_fps: 30, scene_fps: 30 } },
  reference: { id: idOf(ref), file_sha256: sha(ref), dur },
  spans: { hook, whole, by_length },
  others,
  corridors: prev.corridors,
  basis: prev.basis,
};
fs.writeFileSync(out, `${JSON.stringify(rc, null, 1)}\n`);
console.log(`таблица образца: ${out}`);
