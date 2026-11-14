// DEFECTS D4 · the engine's data must carry everything the warehouse catalog has (the core session found Seat_1 of the
// bedroom missing although catalog.json has it). checkLibrary names each gap with 4.2; the asset archive refuses a
// library with a gap that is not listed with its reason in packages/assets/known-gaps.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkLibrary, type WarehouseCatalog } from '@sancho/assets/catalog-check';
import { libraryGaps, pack } from '@sancho/assets/pack';
import { writeManifest } from '@sancho/assets/manifest';
import { loadConfig, loadPoses } from '@sancho/pipeline';
import { libraryDir } from '@sancho/assets/library-dir';
import { AUDIO_CATALOG, PROJECT_DATA } from '@sancho/assets/project-data';

const write = (dir: string, rel: string, data: unknown) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof data === 'string' ? data : JSON.stringify(data)); };

const catalog: WarehouseCatalog = {
  zones: [{ id: 'bedroom', cameras: [{ id: 'main' }], marks: [{ id: 'center' }, { id: 'Seat_1' }] }],
  roles: [{ id: 'max', outfits: ['max__1', 'max__2'], faces: { calm: 'w_joyful_smile' } }],
  faces: [{ id: 'w_joyful_smile' }],
  props: [{ id: 'backpack' }],
};

function smallLibrary(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-catalog-'));
  write(d, 'library.json', { zoneIndex: 'zones/index-t.json', catalog: 'catalog/warehouse.json' });
  write(d, 'zones/index-t.json', [{ id: 'bedroom', chunk: 't-bedroom', cams: { main: {} }, marks: { center: { pos: [0, 0, 0], yaw: 0 }, Seat_1: { pos: [1, 0, 0], yaw: 0 } } }]);
  write(d, 'zones/t-bedroom.json', { id: 't-bedroom', parts: [] });
  write(d, 'faces.json', { w_joyful_smile: 'rbxassetid://209713384' });
  write(d, 'images/209713384.png', 'png');
  write(d, 'characters/max.json', { outfits: { '1': {}, '2': {} }, faces: { calm: 'rbxassetid://209713384' } });
  write(d, 'props/backpack.json', { parts: [{ mesh: { id: 'rbxassetid://5' } }] });
  write(d, 'meshes/index.json', ['5']);
  write(d, 'meshes/5.json', {});
  write(d, 'catalog/warehouse.json', catalog);
  // the project data a build reads (ADR 0009): poses, cast, faces, an empty sound catalog
  for (const [, to] of PROJECT_DATA) write(d, to, {});
  write(d, AUDIO_CATALOG, { assets: [] });
  return d;
}

test('a complete small library matches its catalog', () => {
  const d = smallLibrary();
  try { assert.deepEqual(checkLibrary(d, catalog), []); } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('each kind of gap is named: mark, camera, zone file, outfit, face, prop mesh, role, pose', () => {
  const d = smallLibrary();
  try {
    write(d, 'zones/index-t.json', [{ id: 'bedroom', chunk: 't-bedroom', cams: {}, marks: { center: { pos: [0, 0, 0], yaw: 0 } } }]);
    fs.rmSync(path.join(d, 'zones/t-bedroom.json'));
    write(d, 'characters/max.json', { outfits: { '1': {} }, faces: { calm: 'rbxassetid://1' } });
    write(d, 'meshes/index.json', []);
    const cat: WarehouseCatalog = { ...catalog, roles: [...catalog.roles, { id: 'lily' }], poses: [{ id: 'stand_neutral' }, { id: 'wave' }] };
    const p = checkLibrary(d, cat, { poses: ['stand_neutral'] });
    for (const want of ['нет метки Seat_1', 'нет камеры main', 'нет файла zones/t-bedroom.json', 'нет наряда max__2', 'лицо calm rbxassetid://1 вместо w_joyful_smile', 'предмет backpack: нет сеток 1', 'персонажа lily нет', 'позы wave нет']) {
      assert.ok(p.some((x) => x.startsWith('4.2: ') && x.includes(want)), `нет «${want}» в\n${p.join('\n')}`);
    }
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('the asset archive refuses a library with an unlisted gap', () => {
  const d = smallLibrary();
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-pack-'));
  try {
    write(d, 'zones/index-t.json', [{ id: 'bedroom', chunk: 't-bedroom', cams: { main: {} }, marks: { center: { pos: [0, 0, 0], yaw: 0 } } }]);
    writeManifest(d);
    assert.deepEqual(libraryGaps(d), ['4.2: зона bedroom: нет метки Seat_1']);
    assert.throws(() => pack(d, out), /не сходится с каталогом склада/);
    fs.rmSync(path.join(d, 'catalog/warehouse.json'));
    assert.match(libraryGaps(d)[0], /нет catalog\/warehouse\.json/);
  } finally { fs.rmSync(d, { recursive: true, force: true }); fs.rmSync(out, { recursive: true, force: true }); }
});

// the real library and the real catalog (production data on this machine; on the acceptance machine they must exist)
const lib = libraryDir();
let root = '';
try { root = loadConfig().projectRoot; } catch { root = ''; }
const catalogFile = root ? path.join(root, 'library/warehouse/catalog.json') : '';
const why = !fs.existsSync(path.join(lib, 'catalog/warehouse.json')) ? 'нет библиотеки с каталогом (.cache/library)' : !catalogFile || !fs.existsSync(catalogFile) ? 'нет каталога склада' : '';
if (why && process.env.SANCHO_ACCEPTANCE === '1') test('acceptance: library and catalog are present', () => assert.fail(why));

test('the library matches the current warehouse catalog and every catalog pose is in the engine', { skip: why || false }, () => {
  const inLib = fs.readFileSync(path.join(lib, 'catalog/warehouse.json'), 'utf8');
  const current = JSON.parse(fs.readFileSync(catalogFile, 'utf8')) as WarehouseCatalog & { version?: string };
  assert.equal((JSON.parse(inLib) as { version?: string }).version, current.version, 'каталог в библиотеке устарел: пересобери cli-hub.ts');
  assert.deepEqual(libraryGaps(lib), []);
  assert.deepEqual(checkLibrary(lib, current, { poses: Object.keys(loadPoses(root)) }).filter((p) => p.includes('позы')), []);
});
