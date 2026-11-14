// The licensed sound catalog (library/audio/sources-catalog.json): music and effects are taken only from it, by id, and
// the file must have the sha256 the catalog records (a replaced file is not the licensed one). AI-generated entries are
// refused (requirement 3.4). Music defaults to ours, numbers-temporex-loop18 (Nikita, 7 November).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export interface CatalogAsset {
  id: string; media_kind?: string; path: string; sha256?: string; license?: string; ai_generated?: boolean;
  derived_from?: string; notes?: string; [k: string]: unknown;
}
export interface Catalog { file: string; assets: Map<string, CatalogAsset> }

export const DEFAULT_MUSIC = 'numbers-temporex-loop18';

/**
 * Tracks built as a loop: the period to look for (seconds); the exact loop is found on the file (music.ts findLoop).
 * numbers-temporex-loop18: the source looped from 2.316 s to 18.611 s on beats with 90 ms crossfades (catalog notes).
 */
export const MUSIC_LOOPS: Record<string, { periodS: number }> = {
  'numbers-temporex-loop18': { periodS: 18.611 - 2.316 - 0.09 },
};

export function loadCatalog(file: string): Catalog {
  const d = JSON.parse(fs.readFileSync(file, 'utf8')) as { assets: CatalogAsset[] };
  return { file, assets: new Map(d.assets.map((a) => [a.id, a])) };
}

const shaCache = new Map<string, string>();
function fileSha(p: string): string {
  const st = fs.statSync(p);
  const k = `${p}:${st.size}:${st.mtimeMs}`;
  let s = shaCache.get(k);
  if (!s) { s = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); shaCache.set(k, s); }
  return s;
}

/** the checked file of a catalog id: known id, not AI-generated, file present with the recorded sha256 */
export function catalogFile(cat: Catalog, id: string, kind?: 'sfx' | 'music'): string {
  const a = cat.assets.get(id);
  if (!a) throw new Error(`звук ${id} не найден в ${path.basename(cat.file)}: брать только библиотечные (3.4)`);
  if (a.ai_generated) throw new Error(`звук ${id} сгенерирован ИИ: в ролик не идёт (3.4)`);
  if (kind && a.media_kind && a.media_kind !== kind) throw new Error(`${id} это ${a.media_kind}, а нужен ${kind}`);
  const p = path.isAbsolute(a.path) ? a.path : path.resolve(path.dirname(cat.file), '../..', a.path);
  if (!fs.existsSync(p)) throw new Error(`звук ${id}: нет файла ${p}`);
  if (a.sha256 && fileSha(p) !== a.sha256) throw new Error(`звук ${id}: файл ${path.basename(p)} не совпадает с каталогом по sha256`);
  return p;
}
