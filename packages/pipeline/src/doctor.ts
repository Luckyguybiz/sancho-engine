// sancho doctor (DEFECTS E12): is this machine ready to build, and is what it has cached whole. Environment and versions,
// the engine's data and the asset library, free resources, the Studio instance the backend owns, and every stage output
// under the production folder against its manifest. Never prints a key: only whether the keychain has one.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { loadConfig } from './load.ts';
import { stageDone } from './stage.ts';

export interface DoctorRow { area: string; name: string; state: 'ok' | 'warn' | 'fail'; text: string }

const version = (cmd: string, args: string[], re: RegExp): string | null => {
  const r = spawnSync(cmd, args, { encoding: 'utf8' });
  if (r.status !== 0 && !r.stdout) return null;
  const m = re.exec(`${r.stdout}\n${r.stderr}`);
  return m ? m[1] : 'есть';
};

export function doctor(o: { cache?: boolean } = {}): DoctorRow[] {
  const rows: DoctorRow[] = [];
  const add = (area: string, name: string, state: DoctorRow['state'], text: string) => rows.push({ area, name, state, text });
  // environment
  const node = process.versions.node;
  add('окружение', 'Node', Number(node.split('.')[0]) >= 24 ? 'ok' : 'fail', `${node} (нужен 24 и выше: типы TS без сборки, node:sqlite)`);
  for (const [name, cmd, args, re] of [['ffmpeg', 'ffmpeg', ['-version'], /ffmpeg version (\S+)/], ['ffprobe', 'ffprobe', ['-version'], /ffprobe version (\S+)/], ['python3', 'python3', ['--version'], /Python (\S+)/], ['git', 'git', ['--version'], /git version (\S+)/]] as [string, string, string[], RegExp][]) {
    const v = version(cmd, args, re);
    add('окружение', name, v ? 'ok' : 'fail', v ?? 'не найден');
  }
  let cfg: ReturnType<typeof loadConfig> | null = null;
  try { cfg = loadConfig(); add('окружение', 'config.json', fs.existsSync(cfg.projectRoot) ? 'ok' : 'fail', cfg.projectRoot); } catch (e) { add('окружение', 'config.json', 'fail', String((e as Error).message)); }
  if (cfg) {
    const root = cfg.projectRoot;
    for (const [name, p] of [['venv финиша', 'orchestration/sancho-engine/tools/refkit/.venv/bin/python'], ['venv распознавания', 'work/pause-asr-venv/bin/python'], ['модели распознавания', 'work/pause-asr-models'],
      ['очередь тяжёлых задач', '/Users/lucky/Documents/Workspace/bin/workspace.py'], ['studio-rec', 'orchestration/sancho-engine/tools/studio-rec/studio_rec.py'], ['финиш', 'orchestration/sancho-engine/tools/finish/finish.py']] as [string, string][]) {
      const abs = path.isAbsolute(p) ? p : path.join(root, p);
      add('окружение', name, fs.existsSync(abs) ? 'ok' : 'fail', abs);
    }
    // the library the build reads
    for (const p of ['library/warehouse/catalog.json', 'library/cast/emotions.json', 'library/cast/characters.json', 'library/scene/hub-v003.rbxl', 'library/audio/sources-catalog.json', 'orchestration/sancho-engine/tools/shots/rules.json', 'orchestration/sancho-engine/tools/warehouse/faces-extra.json']) {
      const abs = path.join(root, p);
      add('библиотека', p, fs.existsSync(abs) ? 'ok' : 'fail', fs.existsSync(abs) ? `${(fs.statSync(abs).size / 1024).toFixed(0)} КБ` : 'нет файла');
    }
    // free resources (the heavy queue's own measure)
    const r = spawnSync('python3', ['/Users/lucky/Documents/Workspace/bin/workspace.py', 'resources'], { encoding: 'utf8' });
    try {
      const d = JSON.parse(r.stdout);
      add('ресурсы', 'диск', d.free_disk_GB >= 10 ? 'ok' : d.free_disk_GB >= 8 ? 'warn' : 'fail', `свободно ${d.free_disk_GB} ГБ (запись берёт до 4 ГБ, очередь требует 10)`);
      add('ресурсы', 'память', d.memory_pressure === 'normal' ? 'ok' : 'warn', d.memory_pressure);
      add('ресурсы', 'очередь', d.heavy_queue?.busy ? 'warn' : 'ok', d.heavy_queue?.busy ? `занята: ${d.heavy_queue.executable} в ${d.heavy_queue.cwd}` : 'свободна');
    } catch { add('ресурсы', 'замер', 'warn', 'workspace.py resources не ответил'); }
    // the Studio instance the backend owns
    const state = path.join(process.env.HOME ?? '', '.cache/studio-app/state.json');
    if (fs.existsSync(state)) {
      const s = JSON.parse(fs.readFileSync(state, 'utf8'));
      const alive = s.pid && spawnSync('kill', ['-0', String(s.pid)]).status === 0;
      const lib = path.join(root, 'library/scene/hub-v003.rbxl');
      const same = s.place && fs.existsSync(s.place) && fs.existsSync(lib) && crypto.createHash('sha256').update(fs.readFileSync(s.place)).digest('hex') === crypto.createHash('sha256').update(fs.readFileSync(lib)).digest('hex');
      add('studio', 'свой экземпляр', alive ? 'ok' : 'warn', `${alive ? 'открыт' : 'закрыт'}, ${path.basename(s.place ?? '?')}${same ? ', сцена совпадает с библиотекой' : ', сцена отличается от library/scene/hub-v003.rbxl'}`);
    } else add('studio', 'свой экземпляр', 'warn', 'не открывался (нет файла состояния)');
    const key = spawnSync('security', ['find-generic-password', '-s', 'elevenlabs-api-key'], { encoding: 'utf8' }).status === 0;
    add('ключи', 'ElevenLabs', key ? 'ok' : 'warn', key ? 'есть в связке ключей (значение не выводится)' : 'нет в связке ключей');
    // every stage output under production/*/engine against its manifest
    if (o.cache !== false) {
      let ok = 0, broken = 0, temps = 0;
      const walk = (d: string, depth: number) => {
        if (depth > 6 || !fs.existsSync(d)) return;
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const p = path.join(d, e.name);
          if (e.isDirectory()) { walk(p, depth + 1); continue; }
          if (/\.tmp-\d+(\.|$)/.test(e.name) || /\.failed-\d+/.test(e.name)) { temps++; continue; }
          if (!e.name.endsWith('.manifest.json')) continue;
          const out = p.slice(0, -'.manifest.json'.length);
          const m = JSON.parse(fs.readFileSync(p, 'utf8'));
          if (stageDone(out, m.key)) ok++; else { broken++; add('кэш', path.relative(root, out), 'fail', 'файл не совпадает с манифестом'); }
        }
      };
      const prod = path.join(root, cfg.productionDir);
      for (const ep of fs.existsSync(prod) ? fs.readdirSync(prod) : []) {
        walk(path.join(prod, ep, 'engine'), 0);
        for (const s of fs.existsSync(path.join(prod, ep)) && fs.statSync(path.join(prod, ep)).isDirectory() ? fs.readdirSync(path.join(prod, ep)) : []) walk(path.join(prod, ep, s, 'engine'), 0);
      }
      add('кэш', 'этапы с манифестом', broken ? 'fail' : 'ok', `целых ${ok}, битых ${broken}${temps ? `, временных и упавших файлов ${temps}` : ''}`);
    }
  }
  return rows;
}

