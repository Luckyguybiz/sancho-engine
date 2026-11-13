// Ids from place files and dumps become file names in the library: only plain names, and the result must stay inside
// the library root.
import path from 'node:path';

const ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;

export function safeId(id: string, what = 'id'): string {
  if (!ID.test(id) || id.includes('..')) throw new Error(`недопустимое имя ${what}: ${JSON.stringify(id).slice(0, 80)}`);
  return id;
}

export function inside(root: string, rel: string): string {
  const r = path.resolve(root), f = path.resolve(r, rel);
  if (f !== r && !f.startsWith(r + path.sep)) throw new Error(`путь вне библиотеки: ${rel}`);
  return f;
}
