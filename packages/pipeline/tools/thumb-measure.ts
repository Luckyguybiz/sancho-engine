// Media's own measures on a small render (coordinator, 15 Nov): a set of the camera's layer is judged by accept on a
// picture drawn at 270 x 480 (refkit shrinks every frame to 108 x 192 and 216 x 384 anyway), finished as a draft (the
// finish scales it to 1080 x 1920 and lays the captions, the look and the sound), so a check costs seconds of drawing
// instead of a full render. The small segments have their own cache key (the size is in it). With --full, the same
// measures of a full-size draft of the same states, side by side: every measure within 5%, or that measure needs
// another size or the full frame.
//
//   node packages/pipeline/tools/thumb-measure.ts ID --shots a-b [--size 270x480] [--full draft.mp4] [--json out.json]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { accept, finish, mediaTools, type AcceptResult } from '@sancho/media';
import { requireLibrary } from '@sancho/assets/library-dir';
import type { FrameRules } from '@sancho/gates';
import { loadConfig, loadEpisode } from '../src/load.ts';
import { loadScriptEpisode, parseScriptId } from '../src/script.ts';
import { solveEpisode } from '../src/solve.ts';
import { frameRange, pictureJob, finishInput, referenceVideo } from '../src/build.ts';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const a = process.argv.slice(2);
const opt = (n: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
const id = a[0], m = (opt('--shots') ?? '').match(/^(\d+)-(\d+)$/);
const [w, h] = (opt('--size') ?? '270x480').split('x').map(Number);
if (!id || !m || !(w > 0 && h > 0)) { console.log('нужно: ID --shots a-b [--size 270x480] [--full черновик.mp4] [--json файл]'); process.exit(2); }
const cfg = loadConfig();
const L = fs.existsSync(`${cfg.projectRoot}/${cfg.productionDir}/${parseScriptId(id).base}/script.json`) ? loadScriptEpisode(id) : loadEpisode(id);
await solveEpisode(L.ctx, L.rules.frame as unknown as FrameRules, L.solveDir);
const r = frameRange(L, [Number(m[1]), Number(m[2])], 60);
const job = pictureJob(L, r);
const work = path.join(REPO, '.cache', 'thumb-measure', crypto.createHash('sha256').update(`${id}|${m[0]}`).digest('hex').slice(0, 12));
fs.mkdirSync(work, { recursive: true });
const t0 = Date.now();
const { renderVideo, segmentsDir } = await import('@sancho/backend-own/video');
const picture = path.join(work, `picture-${w}x${h}.mp4`);
const res = await renderVideo({ library: requireLibrary(), hide: L.ctx.episode.hide, frames: job.frames, fps: job.fps, state: job.state, shots: job.shots, out: picture, cacheDir: segmentsDir(), quality: 'draft', mode: 'final', width: w, height: h });
const tPic = (Date.now() - t0) / 1000;
const inp = finishInput(L, r, picture, cfg.projectRoot, { draft: true });
const final = path.join(work, `final-${w}x${h}.mp4`);
finish({ ...inp, out: final, work: path.join(work, 'finish-work') });
const tFin = (Date.now() - t0) / 1000 - tPic;
const ref = referenceVideo(cfg.projectRoot);
if (!ref) { console.log('нет эталонного ролика'); process.exit(2); }
const dur = (r.to - r.from) / r.fps, tools = mediaTools();
const small = await accept(tools, final, ref, { dur });
const fullFile = opt('--full');
const full: AcceptResult | null = fullFile ? await accept(tools, path.resolve(fullFile), ref, { dur }) : null;
const nums = (x: AcceptResult) => ({ ...(x.ours as Record<string, number>), ...((x.scene?.ours ?? {}) as unknown as Record<string, number>) });
const S = nums(small), Fu = full ? nums(full) : null;
const KEYS: [string, string][] = [['camera_smooth', 'плавная камера, %/с'], ['jumps_per_min', 'рывков в минуту'], ['motion_mean', 'движение в кадре'], ['frozen_share', 'замерло, доля'], ['cuts_per_min', 'склеек в минуту'], ['saturation', 'насыщенность'], ['contrast', 'контраст'],
  ['scene_median', 'движение героев, медиана'], ['scene_p90', 'движение героев, p90'], ['still_share', 'герой стоит, доля'], ['longest_still_s', 'самый долгий стоп, с'], ['still_shot_share', 'планы со стоящим героем'], ['hook_cuts_10s', 'склеек за первые 10 с']];
console.log(`${id} ${m[0]} · ${w}x${h}: картинка ${tPic.toFixed(0)} с (нарисовано ${res.shots.filter((s) => !s.cached).length}, из кэша ${res.shots.filter((s) => s.cached).length}), финиш ${tFin.toFixed(0)} с${fullFile ? ` · против ${path.basename(fullFile)}` : ''}`);
console.log(`| замер | ${w}x${h} |${Fu ? ' полный | расхождение |' : ''}`);
const rows = KEYS.map(([k, name]) => {
  const x = S[k], y = Fu?.[k];
  // a share or a time near zero: against the corridor's scale (a tenth, 0.3 s)
  const floor = /share/.test(k) ? 0.1 : k === 'longest_still_s' ? 0.3 : 1e-6;
  const d = y === undefined || !Number.isFinite(x) || !Number.isFinite(y) ? null : Math.abs(x - y) / Math.max(Math.abs(y), floor);
  console.log(`| ${name} | ${x ?? '-'} |${Fu ? ` ${y ?? '-'} | ${d === null ? '-' : `${Math.round(d * 100)}%${d > 0.05 ? ' НЕТ' : ''}`} |` : ''}`);
  return { key: k, small: x ?? null, full: y ?? null, diff: d };
});
const j = opt('--json');
if (j) fs.writeFileSync(j, JSON.stringify({ id, shots: m[0], size: [w, h], seconds: { picture: tPic, finish: tFin }, rows }, null, 1));
