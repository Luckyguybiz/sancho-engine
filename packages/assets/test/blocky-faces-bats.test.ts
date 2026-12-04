// Decision 52 of ADR 0012: the mouths of speech of every emotion of every hero of the series move (the rule "face
// art": mouthProblems), a sick face goes green from the chin up instead of carrying a stripe (sickProblems), and the bat
// is the game's own creature: its model and the unwrap of its texture as the game's code makes them, the frames of its
// flight, a prop of a library with the game's texture (the rule "mob": mobProblems).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encodePng } from '../src/png.ts';
import { zip } from '../src/pack.ts';
import { FACE_NAMES, FACE_SIZE, MOUTH_BOX, MOUTH_MIN, blockyHeroes, faceArtProblems, heroFaces, mouthChange, mouthProblems, sickProblems, skinFront, skinHair, type BlockyFaceLook, type Bitmap } from '../src/blocky-skins.ts';
import { BAT_FLYING, BAT_FRAMES, BAT_MODEL, ENTITY_MODELS, entityMesh, isMobKind, mobModelOf, sampleAnimation } from '../src/blocky-entity.ts';
import { unpackBlockTextures, writeBlockyLibrary } from '../src/blocky-library.ts';
import { libraryFaceArtProblems, mobProblems } from '../src/blocky-checks.ts';

/** the heroes of the series as the library makes them: the painted ones, and those of skin files with the settings of
 *  the series (JJ: eyes from row 15 under a long fringe; Lily; Mina with fangs), each from a skin with hair beside the
 *  cheeks, a face of its own covered from row 12 */
function seriesHeroes(): [string, Record<string, Bitmap>, Bitmap][] {
  const painted = blockyHeroes();
  const skin = painted.find((h) => h.id === 'jj_sister')!.skin;
  const base = painted[0].look;
  const files: [string, Partial<BlockyFaceLook>][] = [
    ['jj (файл)', { iris: [98, 205, 245], irisDark: [34, 112, 196], lash: [62, 36, 28], brow: [92, 52, 43], eyeY: 15 }],
    ['lily', { iris: [186, 124, 70], irisDark: [104, 62, 30], lash: [70, 40, 22], brow: [110, 64, 34], mouth: [164, 66, 76], tongue: [240, 124, 134], blush: [250, 168, 176] }],
    ['vampire_girl', { iris: [176, 96, 236], irisDark: [96, 36, 156], lash: [30, 20, 40], brow: [40, 30, 54], mouth: [156, 46, 78], tongue: [236, 112, 142], blush: [250, 176, 204], fangs: true }],
  ];
  return [...painted.map((h) => [h.id, h.faces, h.skin] as [string, Record<string, Bitmap>, Bitmap]),
    ...files.map(([id, look]) => [id, heroFaces({ ...base, ...look, hair: skinHair(skin) }, { skin, top: 12 }), skin] as [string, Record<string, Bitmap>, Bitmap])];
}

test('face art: every hero of the series moves its mouth in every emotion (rest, .m1, .m2 pairwise apart in MOUTH_MIN)', () => {
  assert.equal(MOUTH_MIN, 0.08);
  assert.deepEqual(MOUTH_BOX, [6, 22, 20, 10]);
  let least = 1;
  for (const [id, faces] of seriesHeroes()) {
    assert.deepEqual(mouthProblems(faces), [], id);
    for (const n of FACE_NAMES) for (const [a, b] of [['', '.m1'], ['', '.m2'], ['.m1', '.m2']]) least = Math.min(least, mouthChange(faces[n + a], faces[n + b]));
    // outside the mouth's box the three mouths are the same face: the eyes and brows are the emotion's own
    for (const n of FACE_NAMES) {
      const [x0, y0, w, h] = MOUTH_BOX;
      for (let y = 0; y < FACE_SIZE; y++) for (let x = 0; x < FACE_SIZE; x++) {
        if (x >= x0 && x < x0 + w && y >= y0 && y < y0 + h) continue;
        const o = (y * FACE_SIZE + x) * 4;
        assert.deepEqual([...faces[`${n}.m2`].data.subarray(o, o + 4)], [...faces[n].data.subarray(o, o + 4)], `${id}/${n}: вне рта ${x},${y}`);
      }
    }
  }
  assert.ok(least >= 0.1, `самая близкая пара ртов ${least}`);
  // the mouths of 21 November: joy, love and wink took the open grin at rest and again as .m2: the rule catches them
  const faces = blockyHeroes()[1].faces;
  const stale = { ...faces, 'joy.m2': faces.joy, 'love.m1': faces.love };
  assert.deepEqual(mouthProblems(stale).map((p) => p.split(':')[0]), ['joy', 'love']);
  assert.match(mouthProblems(stale)[0], /различаются на 0% области рта, нужно от 8%/);
  const { 'calm.m1': _, ...missing } = faces;
  assert.match(mouthProblems(missing)[0], /^calm: нет лиц calm\.m1/);
});

/** a face as it is seen: its pixels where it is drawn, the skin's own face where it is clear */
const seenFace = (face: Bitmap, skin: Bitmap): Bitmap => {
  const under = skinFront(skin), data = Uint8Array.from(face.data);
  for (let i = 0; i < FACE_SIZE * FACE_SIZE; i++) if (data[i * 4 + 3] <= 127) data.set([...under.data.subarray(i * 4, i * 4 + 3), 255], i * 4);
  return { width: FACE_SIZE, height: FACE_SIZE, data };
};
const rgb = (b: Bitmap, x: number, y: number) => [...b.data.subarray((y * FACE_SIZE + x) * 4, (y * FACE_SIZE + x) * 4 + 3)];
const apart = (a: number[], b: number[]) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);

test('face art: the sick face has no border of the tone across the face; the whole skin goes green evenly', () => {
  for (const [id, faces, skin] of seriesHeroes()) {
    assert.deepEqual(faceArtProblems(faces, skin), [], id);
    // seen over the skin: between no two rows of the face (eyes aside) does the colour of the skin jump on half of its width or
    // more where the calm face does not jump; the cheeks and the shadow under the eyes are patches, not rows
    const sick = seenFace(faces.sick, skin), calm = seenFace(faces.calm, skin);
    // the eyes and the brows over them (a sick face frowns) are not the skin
    const eye = (x: number, y: number) => y >= 6 && y < 26 && [4, 20].some((e) => x >= e - 1 && x <= e + 8);
    // the skin: what the calm face shows near its middle colour (hair, a mouth, a turtle's spots are not)
    const lower = Array.from({ length: 20 * FACE_SIZE }, (_, i) => rgb(calm, i % FACE_SIZE, 12 + Math.floor(i / FACE_SIZE)));
    const med = [0, 1, 2].map((c) => lower.map((p) => p[c]).sort((a, b) => a - b)[lower.length >> 1]);
    const skinAt = (x: number, y: number) => !eye(x, y) && apart(rgb(calm, x, y), med) <= 60;
    for (let y = 0; y < FACE_SIZE - 1; y++) {
      const cols = Array.from({ length: FACE_SIZE }, (_, x) => x).filter((x) => skinAt(x, y) && skinAt(x, y + 1));
      if (cols.length < 8) continue;
      const jumps = cols.filter((x) => apart(rgb(sick, x, y), rgb(sick, x, y + 1)) > apart(rgb(calm, x, y), rgb(calm, x, y + 1)) + 24);
      assert.ok(jumps.length < cols.length / 2, `${id}: граница тона между рядами ${y} и ${y + 1}: ${jumps.length} из ${cols.length}`);
    }
    // the forehead under the cover, the side of the face and the chin change alike
    if (id !== 'mikey') assert.ok(apart(rgb(sick, 16, 13), rgb(calm, 16, 13)) > 30 && apart(rgb(sick, 16, 13), rgb(sick, 16, 31)) <= 40, `${id}: лоб и подбородок одного тона`);
  }
  // the stripe of 21 November (a band of one green across the cheeks and over the mouth, rows 23 to 28, a dotted row
  // over it) and the green lower half of 22 November (rows 24 down, a checkered edge over it) both fail
  // on a skin whose cheeks are plain skin (the painted JJ covered from row 12 as the JJ of the series is): the sister's
  // skin of the heroes above has her white hood beside the face, and what is measured there is the cheeks alone
  const skin = blockyHeroes()[0].skin, faces = heroFaces({ ...blockyHeroes()[0].look, eyeY: 15 }, { skin, top: 12 });
  assert.deepEqual(faceArtProblems(faces, skin), []);
  const paint = (rows: (y: number, x: number) => number[] | null) => {
    const b = { width: FACE_SIZE, height: FACE_SIZE, data: Uint8Array.from(faces.calm.data) };
    for (let y = 0; y < FACE_SIZE; y++) for (let x = 0; x < FACE_SIZE; x++) { const c = rows(y, x); if (c) b.data.set([...c, 255], (y * FACE_SIZE + x) * 4); }
    return b;
  };
  const stripe = paint((y, x) => (x >= 1 && x < 31 && ((y >= 23 && y < 29) || (y === 22 && x % 2)) ? [122, 184, 78] : null));
  const half = paint((y, x) => (y >= 24 || (y >= 20 && (x + y) % 2 === 0) ? [150, 186, 96] : null));
  for (const [name, bad] of [['полоса 21.11', stripe], ['низ лица 22.11', half]] as const) {
    const p = sickProblems({ ...faces, sick: bad }, skin);
    assert.ok(p.some((x) => /граница тона поперёк лица/.test(x)) && p.some((x) => /нужно от 80%/.test(x)), `${name}: ${p.join('; ')}`);
  }
  assert.deepEqual(sickProblems({ calm: faces.calm }), ['sick: нет лица sick или calm']);
});

/** the faces of a model's frame: [first u, first v] of each quad's texture rectangle in pixels of the texture */
const corner = (m: { uvs: number[] }, q: number) => [Math.round(Math.min(m.uvs[q * 8], m.uvs[q * 8 + 2], m.uvs[q * 8 + 4]) * 32), Math.round(Math.min(m.uvs[q * 8 + 1], m.uvs[q * 8 + 3], m.uvs[q * 8 + 5]) * 32)];
const quadOf = (m: { uvs: number[]; quads: number }, u: number, v: number) => { for (let q = 0; q < m.quads; q++) { const [a, b] = corner(m, q); if (a === u && b === v) return q; } return -1; };
const quadPoints = (m: { positions: number[] }, q: number) => [0, 1, 2, 3].map((i) => m.positions.slice((q * 4 + i) * 3, (q * 4 + i) * 3 + 3));

test('the bat of the game: its parts, the unwrap of its texture as the game\'s cube makes it, faces wound outwards', () => {
  const m = entityMesh(BAT_MODEL, {}, { scale: 1, origin: 'ground' });
  // a body and a head of six faces, two ears, four planes of the wings and the feet with their two sides each
  assert.equal(m.quads, 6 + 6 + 2 * 2 + 4 * 2 + 2);
  // the islands: the body's front at (2, 2) 3x5, the head's front at (2, 9) 4x3 with the eyes, a wing tip's front at
  // (16, 0) and its back beside it at (22, 0), the feet at (16, 16)
  for (const [u, v] of [[2, 2], [2, 9], [16, 0], [22, 0], [12, 0], [14, 0], [16, 16], [19, 16], [1, 15], [4, 15], [8, 15]]) assert.ok(quadOf(m, u, v) >= 0, `остров ${u},${v}`);
  const front = quadOf(m, 2, 2), pts = quadPoints(m, front);
  // the body's front looks to -z, the picture's left column on the creature's right (+x), its top row up
  assert.deepEqual(m.normals.slice(front * 12, front * 12 + 3), [0, 0, -1]);
  const uvAt = (q: number, i: number) => [m.uvs[(q * 4 + i) * 2] * 32, m.uvs[(q * 4 + i) * 2 + 1] * 32];
  const left = [0, 1, 2, 3].reduce((b, i) => (uvAt(front, i)[0] < uvAt(front, b)[0] || (uvAt(front, i)[0] === uvAt(front, b)[0] && uvAt(front, i)[1] < uvAt(front, b)[1]) ? i : b), 0);
  assert.deepEqual(uvAt(front, left), [2, 2]);
  assert.ok(pts[left][0] > 0 && pts[left][1] === Math.max(...pts.map((p) => p[1])), 'верхний левый угол картинки у правого плеча мыши');
  // the body: 3 wide, 5 tall, 2 deep, its top 7 pixels over the ground point (the model's pivot at y 17)
  assert.deepEqual([Math.max(...pts.map((p) => p[0])) - Math.min(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1])) - Math.min(...pts.map((p) => p[1]))], [3, 5]);
  assert.equal(Math.max(...pts.map((p) => p[1])), 7);
  // every face goes round counter-clockwise seen from outside (three.js draws the front of a face), in every frame
  for (const [name, f] of Object.entries(BAT_FRAMES)) {
    const fm = entityMesh(BAT_MODEL, f.pose, { scale: 1, origin: f.origin });
    for (let q = 0; q < fm.quads; q++) {
      const [a, b, c] = quadPoints(fm, q), u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const n = fm.normals.slice(q * 12, q * 12 + 3), cr = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      assert.ok(cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2] > 0, `${name}: грань ${q} вывернута`);
    }
  }
  assert.ok(isMobKind('bat') && isMobKind('bat_hang') && !isMobKind('battery') && !isMobKind('cake'));
  assert.deepEqual(Object.keys(ENTITY_MODELS), ['bat', 'villager', 'villager_seller', 'wolf', 'wolf_black', 'wolf_ashen', 'chicken', 'panda', 'panda_baby', 'panda_brown', 'turtle', 'turtle_baby', 'parrot', 'parrot_bonnet']);
  assert.ok(!isMobKind('turtle_eggs') && !isMobKind('turtle_nest_empty') && isMobKind('turtle_step1') && isMobKind('turtle_baby'));
  assert.equal(mobModelOf('wolf_black_snarl'), 'wolf_black');
  assert.equal(mobModelOf('wolf_pale_stand'), 'wolf');
});

test('the wolf and the chicken of the game 26.3: every frame stands on the ground, none sinks under it', () => {
  for (const id of ['wolf', 'wolf_black', 'chicken', 'panda', 'panda_baby', 'turtle', 'turtle_baby', 'parrot', 'parrot_bonnet']) {
    const { model, frames } = ENTITY_MODELS[id];
    for (const [name, f] of Object.entries(frames)) {
      const m = entityMesh(model, f.pose, { scale: 1, origin: 'ground', root: f.root, settle: f.settle }), ys = m.positions.filter((_, i) => i % 3 === 1);
      // (the sitting body of the game's wolf dips about a pixel into the ground, as in the game)
      assert.ok(Math.min(...ys) > -1.2, `${id} ${name}: ниже земли на ${(-Math.min(...ys)).toFixed(2)} px`);
      assert.ok(Math.min(...ys) < 1.1, `${id} ${name}: висит над землёй на ${Math.min(...ys).toFixed(2)} px`);
    }
  }
  // the standing wolf of the game: the tips of its ears 15.5 px over the ground
  const w = entityMesh(ENTITY_MODELS.wolf.model, {}, { scale: 1, origin: 'ground' }).positions.filter((_, i) => i % 3 === 1);
  assert.equal(Math.max(...w), 15.5);
  assert.equal(ENTITY_MODELS.wolf_black.frames.snarl.texture, 'wolf/wolf_black_angry');
});

test('the bat\'s flight: the game\'s keys, a beat of half a second, wings up, down and between; asleep upside down', () => {
  // the keys as the game's BatAnimation has them, linear between, looping
  assert.deepEqual(sampleAnimation(BAT_FLYING, 0.125).right_wing.rot, [0, -55, 0]);
  assert.deepEqual(sampleAnimation(BAT_FLYING, 0.0625).right_wing.rot, [0, 15, 0]);
  assert.deepEqual(sampleAnimation(BAT_FLYING, 0.5), sampleAnimation(BAT_FLYING, 0));
  assert.deepEqual(sampleAnimation(BAT_FLYING, 0.125).body.pos, [0, 2, 0]);
  const tips = (frame: string) => {
    const f = BAT_FRAMES[frame], m = entityMesh(BAT_MODEL, f.pose, { scale: 1, origin: f.origin });
    const pts = [...quadPoints(m, quadOf(m, 16, 0)), ...quadPoints(m, quadOf(m, 16, 8))];
    const body = quadPoints(m, quadOf(m, 2, 2));
    return { y: Math.max(...pts.map((p) => p[1])), low: Math.min(...pts.map((p) => p[1])), z: Math.min(...pts.map((p) => p[2])), span: Math.max(...pts.map((p) => Math.abs(p[0]))), top: Math.max(...body.map((p) => p[1])) };
  };
  const spread = tips('spread'), up = tips('up'), mid = tips('mid'), down = tips('down'), rise = tips('rise');
  assert.ok(spread.span > 9 && spread.span > up.span && spread.span > down.span, `раскрыты шире всех ${spread.span}`);
  assert.ok(up.y > up.top + 5, 'вверху: концы крыльев выше плеч');
  assert.ok(down.low < down.top - 4 && down.z < -4, 'внизу: концы крыльев ниже плеч и впереди');
  assert.ok(mid.y < up.y && mid.low > down.low, 'между верхом и низом');
  assert.ok(rise.span > up.span && rise.low > down.low, 'поднимаются');
  // asleep: the whole bat hangs under the frame's point, the head at the bottom
  const f = BAT_FRAMES.hang, m = entityMesh(BAT_MODEL, f.pose, { scale: 1, origin: 'top' });
  const ys = m.positions.filter((_, i) => i % 3 === 1);
  assert.equal(Math.max(...ys), 0);
  const head = quadPoints(m, quadOf(m, 2, 9)), feet = quadPoints(m, quadOf(m, 16, 16));
  assert.ok(Math.max(...head.map((p) => p[1])) < Math.min(...feet.map((p) => p[1])), 'голова внизу, лапки вверху');
});

test('a library makes the game\'s bat a prop: its texture from the game, a mesh a frame, the rule "mob" holds it', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-bat-'));
  try {
    const flat = (w: number, h: number, c: number[]) => { const d = new Uint8Array(w * h * 4); for (let i = 0; i < w * h; i++) d.set([...c, 255], i * 4); return encodePng({ width: w, height: h, channels: 4, data: d }); };
    const jar = path.join(tmp, 'game.jar');
    fs.writeFileSync(jar, zip([
      { name: 'assets/minecraft/textures/block/dirt.png', data: flat(16, 16, [134, 96, 67]) },
      { name: 'assets/minecraft/textures/block/grass_block_top.png', data: flat(16, 16, [150, 150, 150]) },
      { name: 'assets/minecraft/textures/block/grass_block_side.png', data: flat(16, 16, [134, 96, 67]) },
      { name: 'assets/minecraft/textures/block/grass_block_side_overlay.png', data: flat(16, 16, [150, 150, 150]) },
      { name: 'assets/minecraft/textures/block/red_wool.png', data: flat(16, 16, [170, 40, 40]) },
      { name: 'assets/minecraft/textures/block/cake_top.png', data: flat(16, 16, [250, 250, 250]) },
      { name: 'assets/minecraft/textures/block/cake_side.png', data: flat(16, 16, [180, 90, 40]) },
      { name: 'assets/minecraft/textures/block/cake_bottom.png', data: flat(16, 16, [150, 70, 30]) },
      { name: 'assets/minecraft/textures/block/cake_inner.png', data: flat(16, 16, [200, 110, 60]) },
      { name: 'assets/minecraft/textures/entity/bat.png', data: flat(32, 32, [80, 60, 50]) },
      { name: 'assets/minecraft/textures/entity/pig/pig.png', data: flat(64, 64, [240, 160, 160]) },
    ]));
    const cache = path.join(tmp, 'cache');
    // a cache unpacked by the builder before decision 52 (no creatures): the next build adds the bat and does not
    // write again what is there
    const tex = unpackBlockTextures(jar, cache);
    fs.rmSync(path.join(cache, 'entity'), { recursive: true });
    fs.writeFileSync(path.join(cache, 'source.txt'), fs.readFileSync(path.join(cache, 'source.txt'), 'utf8').replace(/\|\d+$/, '|3'));
    const stamp = fs.statSync(path.join(tex, 'dirt.png')).mtimeMs;
    unpackBlockTextures(jar, cache);
    assert.deepEqual(fs.readdirSync(path.join(cache, 'entity')), ['bat.png'], 'только мышь');
    assert.equal(fs.statSync(path.join(tex, 'dirt.png')).mtimeMs, stamp, 'лежащее не переписано');

    const out = path.join(tmp, 'lib');
    const frames = Object.keys(BAT_FRAMES);
    const props = { ...Object.fromEntries(frames.map((f) => [f === 'spread' ? 'bat' : `bat_${f}`, { entity: 'bat', frame: f }])), bat_old: { cells: [[0, 0, 0, 'red_wool']] as [number, number, number, string][] } };
    const s = writeBlockyLibrary({ out, textures: tex, scenes: [{ id: 'yard', steps: [{ ground: { area: [-2, -2, 2, 2] } }], props }] });
    assert.ok(['bat', 'bat_up', 'bat_mid', 'bat_down', 'bat_rise', 'bat_hang', 'bat_old', 'cake'].every((p) => s.props.includes(p)), s.props.join(','));
    const up = JSON.parse(fs.readFileSync(path.join(out, 'props', 'bat_up.json'), 'utf8'));
    assert.deepEqual(up.entity, { model: 'bat', frame: 'up', texture: 'blocky/entity/bat' });
    assert.equal(up.parts[0].textureId, 'blocky/entity/bat');
    const mesh = JSON.parse(fs.readFileSync(path.join(out, 'meshes', 'blocky_prop-bat_up.json'), 'utf8'));
    assert.equal(mesh.indices.length, 26 * 6);
    // a pixel of the model is a cell of a prop: the body 3 pixels wide is 7.5 studs at scale 1
    const xs = mesh.positions.filter((_: number, i: number) => i % 3 === 0);
    assert.ok(Math.max(...xs) <= 10 * 2.5 && Math.max(...xs) >= 1.5 * 2.5);
    assert.deepEqual(fs.readFileSync(path.join(out, 'images', 'blocky_entity_bat.png')), fs.readFileSync(path.join(cache, 'entity', 'bat.png')), 'текстура игры как есть');
    const manifest = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8')) as { entries: { path: string; source?: string }[] };
    assert.match(manifest.entries.find((e) => e.path === 'images/blocky_entity_bat.png')!.source!, /^textures\/entity of the user's own copy of the game/);
    // the rule "mob": the creatures are the game's model; a bat of blocks is not
    assert.deepEqual(mobProblems(out, ['bat', 'bat_up', 'bat_hang', 'cake']), []);
    assert.deepEqual(mobProblems(out), ['mob bat_old: существо сложено из блоков, а не моделью игры (сцена должна назвать { entity, frame })']);
    assert.match(mobProblems(out, ['bat_wing'])[0], /нет предмета/);
    // the rule "face art" on the library: the painted heroes pass
    assert.deepEqual(libraryFaceArtProblems(out), []);
    // words for a scene that names what is not there
    assert.throws(() => writeBlockyLibrary({ out, textures: tex, scenes: [{ id: 'yard', steps: [{ ground: { area: [-2, -2, 2, 2] } }], props: { bat: { entity: 'bat', frame: 'loop' } } }] }), /нет кадра «loop»/);
    assert.throws(() => writeBlockyLibrary({ out, textures: tex, scenes: [{ id: 'yard', steps: [{ ground: { area: [-2, -2, 2, 2] } }], props: { pig: { entity: 'pig', frame: 'up' } } }] }), /нет модели существа «pig»/);
    fs.rmSync(path.join(cache, 'entity', 'bat.png'));
    assert.throws(() => writeBlockyLibrary({ out, textures: tex, scenes: [{ id: 'yard', steps: [{ ground: { area: [-2, -2, 2, 2] } }], props: { bat: { entity: 'bat', frame: 'up' } } }] }), /нет textures\/entity\/bat\.png/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
