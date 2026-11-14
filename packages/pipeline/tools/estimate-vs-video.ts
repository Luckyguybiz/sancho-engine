// The model of the video's measures (gates videoModel) against media's measures of a finished draft of the same states
// (coordinator, 15 Nov: a measure the model misses by more than 15% is a defect of the model, fixed before the layer is
// chosen on it). Run it on the code and the plan the draft was built from (the latest build of a range).
//
//   node packages/pipeline/tools/estimate-vs-video.ts ID --shots 1-12 --video drafts/....mp4 [--json out.json]
import fs from 'node:fs';
import path from 'node:path';
import { videoModel, type FrameRules } from '@sancho/gates';
import { accept, mediaTools } from '@sancho/media';
import { loadConfig, loadEpisode } from '../src/load.ts';
import { loadScriptEpisode, parseScriptId } from '../src/script.ts';
import { solveEpisode } from '../src/solve.ts';
import { frameRange, referenceVideo } from '../src/build.ts';

const a = process.argv.slice(2);
const opt = (n: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
const id = a[0], range = opt('--shots'), video = opt('--video');
if (!id || !video) { console.log('нужно: ID --video файл [--shots a-b] [--json файл]'); process.exit(2); }
const cfg0 = loadConfig();
const L = fs.existsSync(`${cfg0.projectRoot}/${cfg0.productionDir}/${parseScriptId(id).base}/script.json`) ? loadScriptEpisode(id) : loadEpisode(id);
const sv = await solveEpisode(L.ctx, L.rules.frame as unknown as FrameRules, L.solveDir);
const m = range?.match(/^(\d+)-(\d+)$/);
const r = frameRange(L, m ? [Number(m[1]), Number(m[2])] : null, 60);
const t0 = r.from / r.fps, t1 = r.to / r.fps;
const model = videoModel(L.ctx, t0, t1);
const cfg = loadConfig();
const ref = referenceVideo(cfg.projectRoot);
if (!ref) { console.log('нет эталонного ролика'); process.exit(2); }
const v = await accept(mediaTools(), path.resolve(video), ref, { dur: t1 - t0 });
const ours = v.ours as Record<string, number>, sc = v.scene?.ours as Record<string, number> | undefined;
const rows: [string, number | null, number | undefined][] = [
  ['плавная камера, %/с', model.smooth, ours.camera_smooth],
  ['рывков в минуту', model.jumpsPerMin, ours.jumps_per_min],
  ['склеек в минуту', model.cutsPerMin, ours.cuts_per_min],
  ['замерло, доля', model.frozen, ours.frozen_share],
  ['герой стоит, доля', model.stillShare, sc?.still_share],
  ['самый долгий стоп, с', model.longestStill, sc?.longest_still_s],
  ['склеек и наездов за первые 10 с', model.hookCuts, sc?.hook_cuts_10s],
];
console.log(`${id} ${range ?? 'весь'} (${t0.toFixed(2)}-${t1.toFixed(2)} с) · ${path.basename(video)} · решение ${path.basename(sv.file)} (должно быть то же, что в журнале сборки черновика)`);
console.log('| замер | модель | видео | расхождение |');
const out = rows.map(([name, x, y]) => {
  // a share and a time far from zero: against the corridor's scale (a tenth of the frames, 0.3 s), not against a zero
  const floor = name.includes('доля') ? 0.1 : name.includes(', с') ? 0.3 : 1e-6;
  const d = x === null || y === undefined ? null : Math.abs(x - y) / Math.max(Math.abs(y), floor);
  console.log(`| ${name} | ${x ?? '-'} | ${y ?? '-'} | ${d === null ? '-' : `${Math.round(d * 100)}%${d > 0.15 ? ' НЕТ' : ''}`} |`);
  return { name, model: x, video: y ?? null, diff: d };
});
const j = opt('--json');
if (j) fs.writeFileSync(j, JSON.stringify({ id, range, video, model, measured: { ...ours, scene: sc }, rows: out }, null, 1));
