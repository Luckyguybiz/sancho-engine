// sancho doctor (DEFECTS E12): is this machine ready to build, and is what it has cached whole. Environment and versions
// (the bundled programs through @sancho/platform: where each one comes from), the engine's data and the asset library,
// free resources (the machine profile), the key store, and every stage output under the production folder against its
// manifest. Never prints a key: only whether the store has one. Studio is not part of a video's path (it is the asset
// factory and the reference): its instance is checked by the Studio backend's tools, not here.
import fs from 'node:fs';
import path from 'node:path';
import { locate, ffmpegVersion, machineProfile, keychainStore, MissingProgramError, type Program } from '@sancho/platform';
import { whisperModelPath } from '@sancho/media';
import { libraryDir } from '@sancho/assets/library-dir';
import { loadConfig } from './load.ts';
import { dataFile, DATA_FILES, type DataKey } from './data.ts';
import { stageDone } from './stage.ts';

export interface DoctorRow { area: string; name: string; state: 'ok' | 'warn' | 'fail'; text: string }

const SOURCE = { env: 'задан в настройках', bundled: 'из комплекта', system: 'системный (только в дереве исходников)' } as const;

export function doctor(o: { cache?: boolean } = {}): DoctorRow[] {
  const rows: DoctorRow[] = [];
  const add = (area: string, name: string, state: DoctorRow['state'], text: string) => rows.push({ area, name, state, text });
  // environment
  const node = process.versions.node;
  add('окружение', 'Node', Number(node.split('.')[0]) >= 24 ? 'ok' : 'fail', `${node} (нужен 24 и выше: типы TS без сборки, node:sqlite)`);
  for (const name of ['ffmpeg', 'ffprobe', 'whisper'] as Program[]) {
    try {
      const p = locate(name);
      add('окружение', name, p.source === 'system' ? 'warn' : 'ok', `${SOURCE[p.source]}: ${p.path}${name === 'ffmpeg' ? ` (${ffmpegVersion()})` : ''}`);
    } catch (e) { add('окружение', name, 'fail', e instanceof MissingProgramError ? e.message : String((e as Error).message)); }
  }
  const model = whisperModelPath();
  add('окружение', 'модель распознавания', model ? 'ok' : 'fail', model ?? 'нет ggml-small-q5_1.bin в комплекте');
  let cfg: ReturnType<typeof loadConfig> | null = null;
  try { cfg = loadConfig(); add('окружение', 'config.json', fs.existsSync(cfg.projectRoot) ? 'ok' : 'fail', cfg.projectRoot); } catch (e) { add('окружение', 'config.json', 'fail', String((e as Error).message)); }
  // the asset library the own renderer draws from
  const lib = libraryDir();
  add('библиотека', 'ассеты', fs.existsSync(path.join(lib, 'manifest.json')) ? 'ok' : 'fail', fs.existsSync(path.join(lib, 'manifest.json')) ? lib : `нет ${lib}`);
  if (cfg) {
    const root = cfg.projectRoot;
    // the data the build reads: from the asset library, a source tree falls back to the project (warn: the installed
    // program has only the library)
    for (const key of Object.keys(DATA_FILES) as DataKey[]) {
      try {
        const f = dataFile(key, root);
        const inLib = f.startsWith(lib);
        add('библиотека', key, inLib ? 'ok' : 'warn', `${inLib ? 'из библиотеки' : 'из папки проекта (в программе её нет)'}: ${f}`);
      } catch (e) { add('библиотека', key, 'fail', String((e as Error).message)); }
    }
    // free resources: the machine profile of platform
    const m = machineProfile({ dir: root });
    if (m.disk) add('ресурсы', 'диск', m.disk.freeGB >= 10 ? 'ok' : m.disk.freeGB >= 8 ? 'warn' : 'fail', `свободно ${m.disk.freeGB} ГБ (8 ГБ остаются свободными всегда)`);
    add('ресурсы', 'память', m.availableGB >= 4 ? 'ok' : 'warn', `свободно ${m.availableGB} из ${m.memGB} ГБ`);
    let key = false;
    try { key = keychainStore().has('elevenlabs-api-key'); } catch { key = false; }
    add('ключи', 'ElevenLabs', key ? 'ok' : 'warn', key ? 'есть в хранилище ключей (значение не выводится)' : 'нет в хранилище ключей');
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

