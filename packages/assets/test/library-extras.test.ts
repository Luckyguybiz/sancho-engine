// The engine's additions to a library (coordinator 15 Nov, audit К-4): material constants into the index, new poses
// without replacing the project's, synonyms of emotion names per character and in the warehouse table, a part override
// that must hit exactly one part, and the reference with the transcripts under refs/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addLibraryExtras, REFERENCE_VIDEO } from '../src/library-extras.ts';

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-extras-'));
  const lib = path.join(root, 'lib'), project = path.join(root, 'project'), data = path.join(root, 'data'), tr = path.join(root, 'refs');
  const w = (p: string, v: unknown) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, typeof v === 'string' ? v : JSON.stringify(v)); };
  w(path.join(lib, 'materials', 'index.json'), { Grass: { studs: 8 }, Asphalt: { studs: 8 } });
  w(path.join(lib, 'poses', 'engine-poses.json'), { _doc: 'x', rest: {}, wave: { rshoulder: [1, 2, 3] } });
  w(path.join(lib, 'poses', 'poses.json'), { stand_neutral: {} });
  w(path.join(lib, 'faces.json'), { surprised: 'rbxassetid://1', roar: 'rbxassetid://2' });
  w(path.join(lib, 'characters', 'max.json'), { id: 'max', faces: { horror: 'rbxassetid://10', cry: 'rbxassetid://11', shock: 'rbxassetid://12' }, outfits: { '1': { accessories: [{ name: 'Glasses', offset: [0, 0, -0.2, 1, 0, 0, 0, 1, 0, 0, 0, 1] }, { name: 'Hat', offset: [0, 0.6, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] }] }, '2': { accessories: [{ name: 'Glasses', offset: [0, 0, -0.2, 1, 0, 0, 0, 1, 0, 0, 0, 1] }] } } });
  w(path.join(lib, 'characters', 'lily.json'), { id: 'lily', faces: { horror: 'rbxassetid://20' }, outfits: {} });
  w(path.join(lib, 'zones', 'hub-v003-city.json'), { parts: [{ path: 'Hub.City.Part', size: [350, 1, 283], material: 'SmoothPlastic', color: [40, 37, 52] }, { path: 'Hub.City.Part', size: [9, 0.1, 2], material: 'SmoothPlastic', color: [231, 231, 236] }] });
  w(path.join(project, REFERENCE_VIDEO), 'mp4');
  w(path.join(tr, 'abc.json'), { words: [] });
  w(path.join(data, 'tune.json'), { _doc: 'x', Grass: { gain: [1.2, 1.2, 1.3], contrast: 1.4 } });
  w(path.join(data, 'poses.json'), { _doc: 'x', clap_hands: { rshoulder: [78, 0, 44] }, wave: { rshoulder: [9, 9, 9] }, stand_neutral: { neck: [1, 0, 0] } });
  w(path.join(data, 'aliases.json'), { _doc: 'x', shock: 'horror', sad: 'cry', surprise: 'surprised' });
  w(path.join(data, 'zones.json'), { overrides: [{ zone: 'city', path: 'City.Part', size: [350, 1, 283], material: 'Asphalt', color: [60, 62, 66], why: 'test' }, { zone: 'city', match: { material: 'SmoothPlastic', color: [231, 231, 236] }, count: 1, color: [240, 220, 190], why: 'test' }] });
  w(path.join(data, 'acc.json'), { overrides: [{ character: 'max', accessory: 'Glasses', move: [0, 0.2, 0], why: 'test' }] });
  const files = { materialTune: path.join(data, 'tune.json'), poses: path.join(data, 'poses.json'), faceAliases: path.join(data, 'aliases.json'), zoneOverrides: path.join(data, 'zones.json'), accessoryOverrides: path.join(data, 'acc.json') };
  return { root, lib, project, tr, files, read: (p: string) => JSON.parse(fs.readFileSync(path.join(lib, p), 'utf8')) };
}

test('library extras: materials, poses, synonyms, a part override and the references', () => {
  const s = setup();
  try {
    const r = addLibraryExtras(s.lib, { project: s.project, transcripts: s.tr, data: s.files });
    assert.deepEqual(s.read('materials/index.json').Grass, { studs: 8, gain: [1.2, 1.2, 1.3], contrast: 1.4 });
    const ep = s.read('poses/engine-poses.json');
    assert.deepEqual(ep.clap_hands, { rshoulder: [78, 0, 44] });
    assert.deepEqual(ep.wave, { rshoulder: [1, 2, 3] }, 'поза проекта главнее');
    assert.equal(ep.stand_neutral, undefined, 'поза склада с тем же именем тоже главнее');
    assert.deepEqual(r.poses, ['clap_hands']);
    const max = s.read('characters/max.json').faces, lily = s.read('characters/lily.json').faces;
    assert.equal(max.shock, 'rbxassetid://12', 'своё лицо персонажа не заменяется');
    assert.equal(max.sad, 'rbxassetid://11');
    assert.equal(lily.shock, 'rbxassetid://20');
    assert.equal(lily.sad, undefined, 'нет своей эмоции: синонима нет, рендер возьмёт общее лицо или скажет о пробеле');
    assert.equal(s.read('faces.json').surprise, 'rbxassetid://1');
    const city = s.read('zones/hub-v003-city.json').parts;
    assert.deepEqual([city[0].material, city[0].color], ['Asphalt', [60, 62, 66]]);
    assert.deepEqual([city[1].material, city[1].color], ['SmoothPlastic', [240, 220, 190]], 'правка по материалу и цвету');
    assert.ok(fs.existsSync(path.join(s.lib, 'refs', 'reference.mp4')) && fs.existsSync(path.join(s.lib, 'refs', 'transcripts', 'abc.json')));
    const acc = s.read('characters/max.json').outfits;
    assert.deepEqual([acc['1'].accessories[0].offset.slice(0, 3), acc['2'].accessories[0].offset.slice(0, 3), acc['1'].accessories[1].offset.slice(0, 3)], [[0, 0.2, -0.2], [0, 0.2, -0.2], [0, 0.6, 0]], 'очки подняты во всех нарядах, шапка на месте');
    assert.deepEqual(r.accessories, ['max/Glasses: 2']);
  } finally { fs.rmSync(s.root, { recursive: true, force: true }); }
});

test('library extras stop on what does not fit: an override that misses, no reference', () => {
  const s = setup();
  try {
    fs.writeFileSync(s.files.zoneOverrides, JSON.stringify({ overrides: [{ zone: 'city', path: 'City.Part', material: 'Asphalt', why: 'без размера: две детали' }] }));
    assert.throws(() => addLibraryExtras(s.lib, { project: s.project, data: s.files }), /нашлась 2 раз/);
    fs.writeFileSync(s.files.zoneOverrides, JSON.stringify({ overrides: [{ zone: 'city', match: { material: 'SmoothPlastic', color: [40, 37, 52] }, count: 3, color: [1, 2, 3], why: 'не столько' }] }));
    assert.throws(() => addLibraryExtras(s.lib, { project: s.project, data: s.files }), /нашлась 1 раз вместо 3/);
    fs.writeFileSync(s.files.zoneOverrides, JSON.stringify({ overrides: [] }));
    fs.rmSync(path.join(s.project, REFERENCE_VIDEO));
    assert.throws(() => addLibraryExtras(s.lib, { project: s.project, data: s.files }), /нет эталона приёмки/);
  } finally { fs.rmSync(s.root, { recursive: true, force: true }); }
});
