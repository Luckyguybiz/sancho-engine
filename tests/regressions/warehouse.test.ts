// Data of the Warehouse screen (night plan 15 Nov): every kind of thing an episode is made of comes as items with a
// title, a searchable text and a way to its picture; the search finds by Russian and English words in any order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { libraryDir } from '@sancho/assets/library-dir';
import { previewState, searchWarehouse, warehouse } from '@sancho/backend-own/warehouse';

function tinyLibrary(): string {
  const lib = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-wh-'));
  const w = (p: string, v: unknown) => { fs.mkdirSync(path.dirname(path.join(lib, p)), { recursive: true }); fs.writeFileSync(path.join(lib, p), typeof v === 'string' ? v : JSON.stringify(v)); };
  w('library.json', { zoneIndex: 'zones/index-hub.json', lighting: 'lighting/hub.json' });
  w('lighting/hub.json', { preset: 'test', sunDirection: [0, 1, 0] });
  w('zones/index-hub.json', [
    { id: 'kitchen', ru: 'кухня', kind: 'interior', light: 'warm', parts: 10, cams: { main: { pos: [0, 5, -20], look: [0, 4, 0], fov: 45 }, low: { pos: [0, 1, -7], look: [0, 5, 0], fov: 50 } }, marks: { center: {}, table: {} } },
    { id: 'old-chunk', parts: 5 },
  ]);
  w('characters/grandma.json', { id: 'grandma', name: 'grandma', faces: { calm: 'rbxassetid://1', joy: 'rbxassetid://2' }, defaultFace: 'calm', outfits: { '1': {}, '2': {} }, bodySizes: { Torso: [2, 2, 1] } });
  w('characters/baker.json', { id: 'baker', name: 'baker', faces: { calm: 'rbxassetid://1' }, defaultFace: 'calm', outfits: { '1': {} } });
  w('cast/characters.json', { characters: { grandma: { name: 'Granny Rose', ru: 'бабушка Роуз', personality: 'sweet', outfits: { '1': { ru: 'бордовый свитер' }, '2': { ru: 'голубой кардиган' } } } } });
  w('cast/emotions.json', { calm: { face: 'w_smile' }, emotions: { fear: { ru: 'испуг', face: 'w_fear' } } });
  w('faces.json', { w_fear: 'rbxassetid://5', w_smile: 'rbxassetid://6', roar: 'rbxassetid://7' });
  for (const n of [5, 6]) w(`images/${n}.png`, 'png');
  w('poses/poses.json', { _doc: 'x', cheer_arms_up: { rshoulder: [10, 160, 0], lshoulder: [10, 160, 0], group: 'joy', use: 'обе руки вверх: радость', face: 'happy' } });
  w('poses/engine-poses.json', { _doc: 'x', lean_in: { torso: [8, 0, 0] } });
  w('audio/sources-catalog.json', { assets: [{ id: 'boom', media_kind: 'sfx', title: 'Boom', path: 'sources/boom.ogg', license: 'CC0-1.0', author: 'Kenney' }, { id: 'theme', media_kind: 'music', title: 'Theme', path: 'sources/theme.ogg', license: 'CC0-1.0' }] });
  w('luts/own-look-v2.cube', 'LUT');
  return lib;
}

test('the warehouse lists every kind with titles, notes and pictures, and the search finds in both languages', () => {
  const lib = tinyLibrary();
  try {
    const wh = warehouse(lib);
    assert.deepEqual(wh.sections.map((s) => s.kind), ['place', 'hero', 'outfit', 'face', 'pose', 'action', 'effect', 'sound', 'music', 'look']);
    assert.deepEqual(wh.sections.map((s) => s.title), ['Места', 'Герои', 'Образы', 'Лица', 'Позы', 'Действия', 'Эффекты', 'Звуки', 'Музыка', 'Виды']);
    const of = (k: string) => wh.sections.find((s) => s.kind === k)!.items;
    assert.deepEqual(of('place').map((p) => [p.id, p.title, p.preview]), [['kitchen', 'кухня', true]], 'кусок без названия склада местом не считается');
    assert.match(of('place')[0].note, /интерьер · камер 2 · меток 2/);
    assert.deepEqual(of('hero').map((h) => [h.id, h.title]), [['grandma', 'бабушка Роуз'], ['baker', 'baker']], 'главные герои первыми');
    assert.deepEqual(of('outfit').map((o) => [o.id, o.title]), [['grandma/1', 'бордовый свитер'], ['grandma/2', 'голубой кардиган'], ['baker/1', 'baker · наряд 1']]);
    assert.deepEqual(of('face').map((f) => [f.id, f.image ?? null]), [['roar', null], ['w_fear', 'images/5.png'], ['w_smile', 'images/6.png']]);
    assert.match(of('face')[1].note, /fear \(испуг\)/);
    assert.deepEqual(of('pose').map((p) => [p.id, (p.data as { source: string }).source]), [['cheer_arms_up', 'склад'], ['lean_in', 'движок']]);
    assert.ok(of('action').some((a) => a.id === 'shout') && of('effect').some((e) => e.id === 'poof'));
    assert.deepEqual([of('sound').map((s) => s.id), of('music').map((s) => s.id), of('look').map((s) => s.id)], [['boom'], ['theme'], ['own-look-v2']]);
    assert.equal(wh.total, wh.sections.reduce((n, s) => n + s.items.length, 0));
    // search: Russian and English, any order of words, by kind
    assert.deepEqual(searchWarehouse(wh, 'бабушка').map((x) => x.id), ['grandma', 'grandma/1', 'grandma/2']);
    assert.deepEqual(searchWarehouse(wh, 'Granny', ['hero']).map((x) => x.id), ['grandma']);
    assert.deepEqual(searchWarehouse(wh, 'кардиган голубой').map((x) => x.id), ['grandma/2']);
    assert.deepEqual(searchWarehouse(wh, 'радость').map((x) => x.id), ['cheer_arms_up']);
    assert.deepEqual(searchWarehouse(wh, 'нет такого'), []);
    // pictures: a place from its main camera, a hero in an outfit; a face has its own file
    const place = previewState(lib, { kind: 'place', id: 'kitchen' })!;
    assert.equal(place.zone, 'kitchen');
    assert.deepEqual(place.camera.cf.slice(0, 3), [0, 5, -20]);
    const hero = previewState(lib, { kind: 'outfit', id: 'grandma/2' })!;
    assert.deepEqual([hero.actors[0].character, hero.actors[0].outfit, hero.actors[0].face], ['grandma', '2', 'calm']);
    assert.equal(previewState(lib, { kind: 'outfit', id: 'grandma/9' }), null);
    assert.equal(previewState(lib, { kind: 'face', id: 'roar' }), null);
    assert.equal(previewState(lib, { kind: 'hero', id: '../x' }), null);
    // a pose on a hero: the arms of «обе руки вверх» end above the torso; a name that is not a pose has no frame
    const posed = previewState(lib, { kind: 'pose', id: 'cheer_arms_up' })!;
    const parts = posed.actors[0].parts!;
    assert.ok(parts['Right Arm']![1] > parts.Torso![1] && parts['Left Arm']![1] > parts.Torso![1], 'руки подняты');
    const rest = previewState(lib, { kind: 'pose', id: 'lean_in' })!.actors[0].parts!;
    assert.ok(rest['Right Arm']![1] < rest.Torso![1] + 0.2, 'без позы рук руки у корпуса');
    assert.equal(previewState(lib, { kind: 'pose', id: 'no_such_pose' }), null);
    assert.equal(previewState(lib, { kind: 'pose', id: '_doc' }), null);
  } finally { fs.rmSync(lib, { recursive: true, force: true }); }
});

const locked = (() => { try { const d = libraryDir(); return fs.existsSync(path.join(d, 'manifest.json')) ? d : null; } catch { return null; } })();
test('the locked library fills every section and every face has its picture', { skip: locked ? false : 'нет библиотеки по замку' }, () => {
  const wh = warehouse(locked!);
  for (const s of wh.sections) assert.ok(s.items.length > 0, `раздел ${s.title} пуст`);
  const faces = wh.sections.find((s) => s.kind === 'face')!.items;
  assert.deepEqual(faces.filter((f) => !f.image).map((f) => f.id), [], 'лица без картинки');
  const ids = wh.sections.flatMap((s) => s.items.map((i) => `${i.kind}:${i.id}`));
  assert.equal(new Set(ids).size, ids.length, 'имена внутри раздела не повторяются');
  for (const p of wh.sections.find((s) => s.kind === 'place')!.items) assert.ok(previewState(locked!, p), `у места ${p.id} нет кадра`);
});
