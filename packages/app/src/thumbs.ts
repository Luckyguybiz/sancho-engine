// The hook frame of an episode for the list of videos: the middle of the first shot, cut from the newest video that
// begins with that shot. Cut once per video by the program's own ffmpeg (platform: the bundled one in the installed
// program), kept in the cache of the working folder; the list itself only names the video, so it stays instant.

import fs from 'node:fs';
import path from 'node:path';
import { spawnProgram } from '@sancho/platform';
import { buildDirOf, hookSource, videosOf } from './videos.ts';
import { reportOf } from './watch.ts';

/** the video a variant's hook frame is cut from and the key of that frame, or null while there is none */
export function hookVideo(ws: string, id: string): { file: string; key: string; at: string } | null {
  const dir = buildDirOf(ws, id);
  return dir ? hookSource(videosOf(dir)) : null;
}

/** the second of the video in the middle of its first shot: half way to the second shot by the report of the gates,
 *  one second in when there is no report of this very file */
function hookTime(file: string, buildDir: string): number {
  const r = reportOf(file, buildDir)?.report;
  const per = r?.path?.perShot, fps = r?.range?.fps ?? 0;
  if (!per || per.length < 2 || !fps || !(per[1].t0 > per[0].t0)) return 1;
  return Math.max(0, (per[0].t0 + per[1].t0) / 2 - (r!.range!.from / fps));
}

const making = new Map<string, Promise<string>>();

/** the picture file of a variant's hook frame, made on the first ask; null when the variant has no video for it */
export async function hookFrame(ws: string, id: string): Promise<string | null> {
  const src = hookVideo(ws, id);
  const dir = buildDirOf(ws, id);
  if (!src || !dir) return null;
  const out = path.join(ws, 'cache', 'thumbs', `${src.key}.jpg`);
  if (fs.existsSync(out)) return out;
  let job = making.get(out);
  if (!job) {
    job = new Promise<string>((resolve, reject) => {
      fs.mkdirSync(path.dirname(out), { recursive: true });
      const tmp = `${out}.tmp-${process.pid}.jpg`;
      const p = spawnProgram('ffmpeg', ['-v', 'error', '-ss', hookTime(src.file, dir).toFixed(3), '-i', src.file, '-frames:v', '1', '-vf', 'scale=270:-2', '-q:v', '4', '-y', tmp], { stdio: ['ignore', 'ignore', 'pipe'] });
      let err = '';
      p.stderr?.on('data', (c: Buffer) => { err += String(c); });
      p.on('error', (e) => reject(new Error(`кадр хука: ${e.message}`)));
      p.on('close', (code) => {
        if (code === 0 && fs.existsSync(tmp)) { fs.renameSync(tmp, out); resolve(out); }
        else { fs.rmSync(tmp, { force: true }); reject(new Error(`кадр хука: ffmpeg завершился с кодом ${code}: ${err.slice(-300)}`)); }
      });
    }).finally(() => making.delete(out));
    making.set(out, job);
  }
  return job;
}
