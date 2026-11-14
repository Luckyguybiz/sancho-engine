// Is the bundled vendor folder whole: every file its vendor.json lists, with the same SHA256 (tools/vendor.ts writes it
// when it fetches; the installer copies the folder unchanged). A changed or missing file fails the self-test.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export function checkVendor(dir: string): string[] {
  const f = path.join(dir, 'vendor.json');
  if (!fs.existsSync(f)) return [`нет ${f}`];
  const v = JSON.parse(fs.readFileSync(f, 'utf8')) as { items: { id: string; files: Record<string, string> }[] };
  const bad: string[] = [];
  for (const it of v.items) for (const [rel, sha] of Object.entries(it.files)) {
    const p = path.join(dir, rel);
    if (!fs.existsSync(p)) bad.push(`нет ${rel}`);
    else if (createHash('sha256').update(fs.readFileSync(p)).digest('hex') !== sha) bad.push(`изменён ${rel}`);
  }
  return bad;
}
