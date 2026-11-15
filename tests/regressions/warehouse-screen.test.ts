// The requests of the Warehouse screen (docs/APP.md, step 8): the list by sections with the addresses of the pictures,
// the search, a picture of the library and nothing else of it, clear answers for what cannot be done.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { libraryDir } from '@sancho/assets/library-dir';
import type { StudioContext } from '@sancho/app';
import { handle } from '@sancho/app/screens/warehouse';

const lib = (() => { try { const d = libraryDir(); return fs.existsSync(path.join(d, 'faces.json')) ? d : null; } catch { return null; } })();
const ctx = { workspace: () => null } as unknown as StudioContext;
const get = (route: string, query = '') => handle(new Request(`http://app/api/app/warehouse/${route}${query}`), route, ctx);

test('the warehouse screen: sections with pictures, search, library pictures only', { skip: lib ? false : 'нет библиотеки по замку' }, async () => {
  const all = await (await get('list')).json() as { library: string; total: number; sections: { kind: string; title: string; count: number; items: { id: string; title: string; image: string | null }[] }[] };
  assert.equal(all.library, path.basename(lib!));
  assert.deepEqual(all.sections.map((s) => s.title), ['Места', 'Герои', 'Образы', 'Лица', 'Позы', 'Действия', 'Эффекты', 'Звуки', 'Музыка', 'Виды']);
  assert.equal(all.total, all.sections.reduce((n, s) => n + s.count, 0));
  const of = (k: string) => all.sections.find((s) => s.kind === k)!;
  assert.match(of('face').items[0].image!, /^\/api\/app\/warehouse\/file\?p=images%2F/);
  assert.match(of('place').items[0].image!, /^\/api\/app\/warehouse\/still\?kind=place&id=/);
  assert.equal(of('sound').items[0].image, null);
  const found = await (await get('list', '?q=' + encodeURIComponent('бабушка'))).json() as typeof all;
  assert.deepEqual(found.sections.find((s) => s.kind === 'hero')!.items.map((i) => i.id), ['grandma']);
  assert.equal(found.sections.find((s) => s.kind === 'place')!.count, 0);
  // a picture of the library, and nothing else of it
  const face = of('face').items[0].image!;
  const pic = await get('file', face.slice(face.indexOf('?')));
  assert.equal(pic.status, 200);
  assert.equal(pic.headers.get('content-type'), 'image/png');
  for (const p of ['manifest.json', '../x.png', 'images/../manifest.json', 'audio/sources-catalog.json']) assert.equal((await get('file', '?p=' + encodeURIComponent(p))).status, 404, p);
  // what cannot be done says why
  assert.equal((await get('still', '?kind=face&id=roar')).status, 404);
  assert.equal((await get('still', '?kind=nothing&id=x')).status, 400);
  assert.equal((await get('check', '?id=x')).status, 409);
  assert.match(((await (await get('check', '?id=x')).json()) as { error: string }).error, /рабочую папку/);
  assert.equal((await handle(new Request('http://app/api/app/warehouse/list', { method: 'POST' }), 'list', ctx)).status, 405);
  assert.equal((await get('nope')).status, 404);
});
