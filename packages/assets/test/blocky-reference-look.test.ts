// The look of the reference cartoons made from skins of the game (Takuto, «Dark JJ Sister Is Marrying JJ?!»): a body with
// slim arms keeps its sleeves where the skin draws them, a skin of the old 64x32 kind is read as the game reads it, the
// flat faces are squares (a white box, a square iris, a bar of the lower lid; no lashes), a hero without a mouth on its
// skin shows one only when it speaks, the white day keeps the colours of a skin, the head's second layer may stand on
// the head as blocks (a hood with a rim). The first films' look does not change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PLAYER_PX, PLAYER_SIZE, SKIN_PX, SKIN_SIZE, playerMotors, playerPivot, playerPx, playerRest, playerRigMetrics, playerSize, shellMesh, skinBox, skinModel, skinRect, skinShellCells } from '../src/blocky-player.ts';
import { EMOTE_ICONS, EMOTE_SIZE, FACE_SIZE, STICKER_SIZE, faceArtProblems, faceKeys, heroFaces, legacySkin, paintEmote, paintFace, paintSticker, skinFront, type Bitmap, type BlockyFaceLook } from '../src/blocky-skins.ts';
import { BLOCKY_DAY, BLOCKY_PLAIN, writeBlockyLibrary } from '../src/blocky-library.ts';
import { decodePng, encodePng } from '../src/png.ts';

const bitmap = (w: number, h: number): Bitmap => ({ width: w, height: h, data: new Uint8Array(w * h * 4) });
const fill = (b: Bitmap, x: number, y: number, w: number, h: number, c: number[]) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) b.data.set([...c, 255], (j * b.width + i) * 4); };
const at = (b: Bitmap, x: number, y: number) => [...b.data.subarray((y * b.width + x) * 4, (y * b.width + x) * 4 + 4)];
const SKIN = [255, 188, 153], HAIR = [92, 52, 43], WHITE = [255, 255, 255], IRIS = [58, 168, 243], LID = [224, 150, 105];

/** a skin: a head of hair with a face of skin under a fringe, eyes of a white and a blue pixel at rows 4-5, a body */
function skin(arms: 'wide' | 'slim'): Bitmap {
  const s = bitmap(SKIN_SIZE, SKIN_SIZE);
  fill(s, 0, 0, 32, 16, HAIR); fill(s, 8, 12, 8, 4, SKIN);                       // the head, the face under the fringe
  fill(s, 9, 12, 1, 2, WHITE); fill(s, 10, 12, 1, 2, IRIS); fill(s, 13, 12, 1, 2, IRIS); fill(s, 14, 12, 1, 2, WHITE);
  fill(s, 16, 16, 24, 16, [170, 0, 0]); fill(s, 0, 16, 16, 16, [20, 20, 20]); fill(s, 16, 48, 16, 16, [20, 20, 20]); // torso, legs
  const w = arms === 'slim' ? 14 : 16;
  fill(s, 40, 16, w, 16, [170, 0, 0]); fill(s, 32, 48, w, 16, [170, 0, 0]);       // the arms' islands: 14 wide for slim arms
  return s;
}
const LOOK: BlockyFaceLook = { iris: IRIS as never, irisDark: IRIS as never, lash: HAIR as never, brow: HAIR as never, mouth: [112, 44, 40], tongue: [232, 112, 112], blush: [240, 160, 150], white: WHITE as never };
const FLAT: BlockyFaceLook = { ...LOOK, style: 'flat', eyes: { x: [1, 5], y: 4 }, lid: LID as never, brows: false, restMouth: 'none' };

const RED = [170, 0, 0], RIM = [3, 15, 17];
/** a skin with a hood on the head's second layer: both sides and the top from the back to a black rim two pixels from
 *  the front, the whole back; the front is clear */
function hooded(): Bitmap {
  const s = skin('wide');
  fill(s, 32, 8, 5, 8, RED); fill(s, 37, 8, 1, 8, RIM);   // the right side: from the back (its left column) to the rim
  fill(s, 51, 8, 5, 8, RED); fill(s, 50, 8, 1, 8, RIM);   // the left side: the rim, then to the back
  fill(s, 56, 8, 8, 8, RED);                              // the back
  fill(s, 40, 0, 8, 5, RED); fill(s, 40, 5, 8, 1, RIM);   // the top: from the back (its top row) to the rim
  return s;
}

test('the second layer of a head as blocks: a hood is one shell with a rim, open where the skin is clear, no face against the head', () => {
  const s = hooded(), cells = skinShellCells(s, 'Head');
  const cell = (x: number, y: number, z: number) => cells.find((c) => c.x === x && c.y === y && c.z === z);
  const colour = (x: number, y: number, z: number) => { const c = cell(x, y, z)!; return at(s, c.u, c.v).slice(0, 3); };
  // a side: from the back (z 7) to the rim (z 2), the two pixels at the front open; the same on the other side
  assert.deepEqual(colour(8, 3, 7), RED); assert.deepEqual(colour(8, 3, 2), RIM); assert.equal(cell(8, 3, 1), undefined);
  assert.deepEqual(colour(-1, 3, 2), RIM); assert.deepEqual(colour(-1, 3, 5), RED); assert.equal(cell(-1, 3, 0), undefined);
  // the top and the edges between it and the sides: one shell, the rim goes over the top, an edge has its side's pixel
  assert.deepEqual(colour(3, 8, 2), RIM); assert.deepEqual(colour(8, 8, 4), RED); assert.deepEqual(colour(8, 8, 2), RIM); assert.equal(cell(8, 8, 1), undefined);
  // the back, its edges and its upper corners; nothing on the face
  assert.deepEqual(colour(3, 3, 8), RED); assert.ok(cell(8, 3, 8) && cell(3, 8, 8) && cell(8, 8, 8) && cell(-1, 8, 8));
  assert.equal(cells.filter((c) => c.z === -1).length, 0);
  // a skin without a second layer on its head has no cells
  assert.deepEqual(skinShellCells(skin('wide'), 'Head'), []);
  // the mesh: a pixel thick round the head, open at the front, no face turned to the head it stands on
  const m = shellMesh(cells, 'Head', 1), n = m.positions.length / 3, px = (v: number) => Math.round((v / SKIN_PX) * 1000) / 1000;
  const xs = [], ys = [], zs = [];
  for (let i = 0; i < n; i++) { xs.push(px(m.positions[i * 3])); ys.push(px(m.positions[i * 3 + 1])); zs.push(px(m.positions[i * 3 + 2])); }
  assert.deepEqual([Math.min(...xs), Math.max(...xs), Math.max(...ys), Math.min(...zs), Math.max(...zs)], [-5, 5, 5, -2, 5]);
  for (let i = 0; i < n; i += 4) {
    const nx = m.normals[i * 3], ny = m.normals[i * 3 + 1], nz = m.normals[i * 3 + 2];
    assert.ok(!(nx === -1 && xs[i] === 4) && !(nx === 1 && xs[i] === -4) && !(ny === -1 && ys[i] === 4) && !(nz === -1 && zs[i] === 4), `грань к голове: ${[nx, ny, nz, xs[i], ys[i], zs[i]]}`);
  }
  assert.equal(m.indices.length, (n / 4) * 6); assert.equal(m.uvs.length, n * 2);
  // twice as thick: the same cells, the shell two pixels out
  assert.equal(Math.max(...shellMesh(cells, 'Head', 2).positions) / SKIN_PX, 6);
});

test('a body with slim arms: three pixels wide, the inner side at the torso, half a pixel lower; the wide body as it was', () => {
  assert.equal(playerPx('wide'), PLAYER_PX);
  assert.equal(playerSize(), PLAYER_SIZE);
  assert.deepEqual(playerPx('slim')['Right Arm'], [3, 12, 4]);
  assert.deepEqual(playerPx('slim')['Left Leg'], PLAYER_PX['Left Leg']);
  // the pictures of a slim arm: the same corner of the skin, a face three wide, the back one pixel nearer
  assert.deepEqual(skinRect('Right Arm', 'front', 'base', 'slim'), [44, 20, 3, 12]);
  assert.deepEqual(skinRect('Right Arm', 'back', 'base', 'slim'), [51, 20, 3, 12]);
  assert.deepEqual(skinRect('Right Arm', 'back'), [52, 20, 4, 12]);
  assert.deepEqual(skinRect('Left Arm', 'front', 'over', 'slim'), [52, 52, 3, 12]);
  // no face of a slim arm reads the columns a slim skin leaves clear (x 54-55 of the right arm, 46-47 of the left)
  const us = skinBox('Right Arm', 'base', 0, 'slim').uvs.filter((_, i) => i % 2 === 0).map((u) => u * SKIN_SIZE);
  assert.ok(Math.max(...us) <= 54, `правая рука читает столбец ${Math.max(...us)}`);
  const xs = skinBox('Right Arm', 'base', 0, 'slim').positions.filter((_, i) => i % 3 === 0);
  assert.ok(Math.abs(Math.max(...xs) - Math.min(...xs) - 3 * SKIN_PX) < 1e-9);
  // the arm hangs against the torso (4 pixels from the middle) and half a pixel under the shoulder line
  const rest = playerRest('slim')['Right Arm'], pivot = playerPivot('slim')['Right Arm'];
  assert.ok(Math.abs(rest[0] - 1.5 * SKIN_PX - 4 * SKIN_PX) < 1e-9 && Math.abs(rest[1] + 0.5 * SKIN_PX) < 1e-9);
  assert.ok(Math.abs(pivot[0] - rest[0]) < 1e-9 && Math.abs(pivot[1] - (rest[1] + 4 * SKIN_PX)) < 1e-9, 'плечо в середине руки, два пикселя под её верхом');
  assert.notDeepEqual(playerMotors('slim')['Right Shoulder'], playerMotors()['Right Shoulder']);
  assert.deepEqual(playerMotors('slim')['Right Hip'], playerMotors()['Right Hip']);
  assert.deepEqual(playerRigMetrics('slim').arm_size, [3 * SKIN_PX, 12 * SKIN_PX, 4 * SKIN_PX]);
});

test('a skin says its body: clear columns beside the arm are slim arms, a drawn back there is wide ones', () => {
  assert.equal(skinModel(skin('wide')), 'wide');
  assert.equal(skinModel(skin('slim')), 'slim');
  assert.equal(skinModel(bitmap(SKIN_SIZE, SKIN_SIZE)), 'wide', 'пустой скин ничего не говорит');
});

test('an old skin (64x32) as the game reads it: the left limbs are the right ones mirrored, the new layers stay clear', () => {
  const old = bitmap(64, 32);
  fill(old, 0, 0, 64, 32, [9, 9, 9]);
  // the right leg (island at 0,16): its outer side red, its front green with a white pixel in its top left, its inner side blue
  fill(old, 0, 20, 4, 12, [200, 0, 0]); fill(old, 4, 20, 4, 12, [0, 200, 0]); fill(old, 8, 20, 4, 12, [0, 0, 200]); fill(old, 4, 20, 1, 1, WHITE);
  const s = legacySkin(old);
  assert.deepEqual([s.width, s.height], [64, 64]);
  assert.deepEqual([...s.data.subarray(0, 64 * 32 * 4)], [...old.data], 'верхняя половина та же');
  // the left leg (island at 16,48): the front flipped, the sides changed places
  assert.deepEqual(at(s, 23, 52), [...WHITE, 255]);
  assert.deepEqual(at(s, 20, 52), [0, 200, 0, 255]);
  assert.deepEqual(at(s, 16, 60), [0, 0, 200, 255]);
  assert.deepEqual(at(s, 24, 60), [200, 0, 0, 255]);
  assert.equal(at(s, 4, 40)[3], 0, 'второй слой ноги пуст');
  assert.equal(at(s, 52, 56)[3], 0, 'второй слой левой руки пуст');
  assert.throws(() => legacySkin(bitmap(64, 64)), /64x32/);
});

test('the flat faces: a white box with a square iris over a bar of the lid, a small pupil when wide, no lashes; a mouth only in speech', () => {
  const sk = skin('wide'), faces = heroFaces(FLAT, { skin: sk, top: FACE_SIZE });
  // every face, and the stickers of the emotions that wear one (`<face>!`: fright and worry a drop of sweat, anger its sign)
  assert.deepEqual(Object.keys(faces).filter((x) => !x.endsWith('!')).sort(), faceKeys().sort());
  assert.ok(faces['fear!'] && faces['fear.m2!'] && faces['worry.blink!'] && faces['anger!'] && !faces['calm!'] && !faces['joy!']);
  const calm = faces.calm!, eye = (b: Bitmap, x: number, y: number) => at(b, 4 + x, 16 + y).slice(0, 3);
  // the viewer's left eye: 8 by 8 from (4, 16); the white on the outer half, the iris on the inner, the lid under them
  assert.deepEqual(eye(calm, 0, 0), WHITE); assert.deepEqual(eye(calm, 3, 5), WHITE);
  assert.deepEqual(eye(calm, 4, 0), IRIS); assert.deepEqual(eye(calm, 7, 5), IRIS);
  assert.deepEqual(eye(calm, 0, 6), LID); assert.deepEqual(eye(calm, 7, 7), LID);
  const colours = new Set<string>();
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) colours.add(eye(calm, x, y).join(','));
  assert.deepEqual([...colours].sort(), [IRIS, LID, WHITE].map((c) => c.join(',')).sort(), 'в глазу только белок, радужка и веко');
  // the right eye is its mirror: the iris towards the nose
  assert.deepEqual(at(calm, 20, 16).slice(0, 3), IRIS); assert.deepEqual(at(calm, 27, 16).slice(0, 3), WHITE);
  // nothing else of the face is drawn: the skin's own face is there (no cover, no brows, no mouth at rest), the picture
  // opaque all over so nothing of the skin under it peeks out at the edge of a drawn eye (24.11)
  const own = skinFront(sk);
  let drawn = 0;
  for (let i = 0; i < FACE_SIZE * FACE_SIZE; i++) {
    assert.equal(calm.data[i * 4 + 3], 255, 'лицо непрозрачное');
    if ([0, 1, 2].some((c) => calm.data[i * 4 + c] !== own.data[i * 4 + c])) drawn++;
  }
  assert.ok(drawn <= 2 * 64, `нарисованы только глаза: ${drawn}`);
  // shut: the bar of the lid alone on the skin's tone
  const shut = faces['calm.blink']!;
  assert.deepEqual(eye(shut, 3, 0), SKIN); assert.deepEqual(eye(shut, 3, 5), LID); assert.deepEqual(eye(shut, 3, 7), SKIN);
  // wide: the white a row taller above and below, a pupil of two by two in its middle, no lid
  const wide = faces.surprise!;
  assert.deepEqual(eye(wide, 0, -1), WHITE); assert.deepEqual(eye(wide, 7, 8), WHITE); assert.deepEqual(eye(wide, 3, 3), IRIS); assert.deepEqual(eye(wide, 4, 4), IRIS); assert.deepEqual(eye(wide, 2, 3), WHITE);
  // joy: the open eyes of the look (a grin under them); with `sparkle` a large iris with a glint of two by two and one
  // of a pixel, the lid under the white
  assert.deepEqual(eye(faces.joy!, 4, 0), IRIS); assert.deepEqual(eye(faces.joy!, 0, 0), WHITE);
  const joy = heroFaces({ ...FLAT, sparkle: true }, { skin: sk, top: FACE_SIZE }).joy!;
  assert.deepEqual(eye(joy, 0, -1), WHITE); assert.deepEqual(eye(joy, 2, 2), IRIS); assert.deepEqual(eye(joy, 3, 3), WHITE); assert.deepEqual(eye(joy, 6, 6), WHITE); assert.deepEqual(eye(joy, 0, 8), LID);
  // tears: a stream from under the outer half of an eye to the chin, dark at its edges and light in its middle, wider
  // on the second face, the eyes open over them
  assert.deepEqual(eye(faces.cry!, 0, 8), [0, 150, 255]); assert.deepEqual(eye(faces.cry!, 3, 15), [0, 150, 255]); assert.deepEqual(eye(faces.cry!, 2, 14), [110, 196, 255]);
  assert.deepEqual(at(faces.cry!, 4 + 4, 16 + 12), at(skinFront(sk), 4 + 4, 16 + 12)); assert.deepEqual(eye(faces.cry2!, 5, 12), [0, 150, 255]);
  assert.deepEqual(eye(faces.cry!, 0, 0), WHITE);
  // a mouth (under the eyes' lids, rows 24 down): none at rest, one in speech; the three mouths of every emotion still
  // differ (the rule «face art»)
  // (a mouth's pixel: one that is not the skin's own face there)
  const bare = skinFront(sk), mouthPixels = (b: Bitmap) => { let n = 0; for (let y = 24; y < 32; y++) for (let x = 6; x < 26; x++) { const o = (y * FACE_SIZE + x) * 4; if ([0, 1, 2].some((c) => b.data[o + c] !== bare.data[o + c])) n++; } return n; };
  assert.equal(mouthPixels(calm), 0); assert.ok(mouthPixels(faces['calm.m1']!) > 8 && mouthPixels(faces['calm.m2']!) > mouthPixels(faces['calm.m1']!));
  assert.deepEqual(faceArtProblems(faces, sk), []);
});

test('the looks of a flat face: a small pupil, a full white, the skin\'s own mouth kept; the first films\' faces as they were', () => {
  const sk = skin('wide');
  const turtle = heroFaces({ ...FLAT, eyes: { x: [0, 6], y: 3 }, irisBox: [0.5, 0.5], lower: 0, restMouth: 'skin', mouthClear: [[2, 5, 4, 1]] }, { skin: sk, top: FACE_SIZE });
  const eye = (b: Bitmap, x: number, y: number) => at(b, x, 12 + y).slice(0, 3);
  assert.deepEqual(eye(turtle.calm!, 0, 7), WHITE, 'белок до низа глаза');
  let pupil = 0;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) if (eye(turtle.calm!, x, y).join() === IRIS.join()) pupil++;
  assert.equal(pupil, 4);
  // the skin's mouth stays under a face at rest in every emotion; speech clears it and draws its own
  const own = skinFront(sk);
  for (const n of ['calm', 'joy', 'shout', 'cry']) assert.deepEqual(at(turtle[n]!, 10, 22), at(own, 10, 22), n);
  assert.deepEqual(at(turtle['calm.m1']!, 8, 20).slice(0, 3), SKIN);
  // the girl of the reference: a wider eye, its iris in the lower inner corner, the white above it and on its outer side
  const girl = heroFaces({ ...FLAT, eyes: { x: [0.75, 4.75], y: 5, w: 2.5 }, irisBox: [1.375, 1.5], irisLow: true, lower: 0 }, { skin: sk, top: FACE_SIZE }).calm!;
  const g = (x: number, y: number) => at(girl, x, y).slice(0, 3);
  // the viewer's left eye: x 3..12, y 20..27; the iris 6 wide and 6 tall at its inner (right) lower corner
  assert.deepEqual(g(3, 20), WHITE); assert.deepEqual(g(12, 20), WHITE); assert.deepEqual(g(3, 27), WHITE);
  assert.deepEqual(g(7, 22), IRIS); assert.deepEqual(g(12, 27), IRIS); assert.deepEqual(g(6, 27), WHITE); assert.deepEqual(g(7, 21), WHITE);
  // and the right one its mirror
  assert.deepEqual(g(19, 27), IRIS); assert.deepEqual(g(24, 22), IRIS); assert.deepEqual(g(25, 27), WHITE);
  // a look without a style draws the lashes and the shaded iris of the first films
  assert.deepEqual(paintFace('calm', LOOK), paintFace('calm', { ...LOOK, style: 'drawn' }));
  assert.deepEqual(at(paintFace('calm', LOOK), 4, 14).slice(0, 3), HAIR, 'ресница над глазом');
  assert.notDeepEqual(paintFace('calm', LOOK), paintFace('calm', FLAT));
});

test('a library with a slim skin, an old skin and the white day: the body goes with its hero, the light is named', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sancho-ref-look-'));
  try {
    const tex = path.join(tmp, 'block'), skins = path.join(tmp, 'skins'), out = path.join(tmp, 'lib');
    fs.mkdirSync(tex); fs.mkdirSync(skins);
    const tile = (c: number[]) => { const b = bitmap(16, 16); fill(b, 0, 0, 16, 16, c); return encodePng({ width: 16, height: 16, channels: 4, data: b.data }); };
    for (const n of ['dirt', 'grass_block_top', 'grass_block_side', 'grass_block_side_overlay', 'cake_top', 'cake_side', 'cake_bottom', 'cake_inner']) fs.writeFileSync(path.join(tex, `${n}.png`), tile([120, 120, 120]));
    const png = (b: Bitmap) => encodePng({ width: b.width, height: b.height, channels: 4, data: b.data });
    fs.writeFileSync(path.join(skins, 'jj_sister.png'), png(skin('slim')));                       // a painted hero's role, a slim skin
    // a box of her own drawn a third larger (a clip at the temple)
    const clip = bitmap(4, 2); fill(clip, 0, 0, 4, 2, [232, 25, 25]);
    fs.writeFileSync(path.join(skins, 'clip.png'), png(clip));
    fs.writeFileSync(path.join(skins, 'jj_sister.json'), JSON.stringify({ boxes: [{ name: 'clip', attach: 'Head', size: [1, 1, 1], offset: [4.5, -2, -4.7], image: 'clip.png', scale: 1.3 }] }));
    fs.writeFileSync(path.join(skins, 'jj.png'), png(hooded()));
    fs.writeFileSync(path.join(skins, 'jj.json'), JSON.stringify({ hat: 1 }));
    const old = bitmap(64, 32); fill(old, 0, 0, 64, 32, [150, 110, 90]);
    fs.writeFileSync(path.join(skins, 'villager.png'), png(old));
    fs.writeFileSync(path.join(skins, 'villager.json'), JSON.stringify({ hero: { name: 'Villager' }, look: { style: 'flat' } }));
    const scenes = [{ id: 'yard', steps: [{ ground: { area: [-2, -2, 2, 2] as [number, number, number, number] } }] }];
    writeBlockyLibrary({ out, textures: tex, skins, scenes, lighting: 'blocky-plain', tune: { toneMapping: 'none' } });
    const read = (f: string) => JSON.parse(fs.readFileSync(path.join(out, f), 'utf8'));
    const sis = read('characters/jj_sister.json'), jj = read('characters/jj.json'), vil = read('characters/villager.json');
    assert.equal(sis.skin.model, 'slim'); assert.deepEqual(sis.bodySizes['Right Arm'], playerSize('slim')['Right Arm']);
    assert.deepEqual(sis.extras.map((e: { name: string; scale?: number }) => [e.name, e.scale]), [['clip', 1.3]]);
    assert.equal(jj.extras.every((e: { scale?: number }) => e.scale === undefined), true);
    assert.deepEqual(sis.motors, JSON.parse(JSON.stringify(playerMotors('slim'))));
    assert.deepEqual(read('rigs.json').actors.jj_sister__1.arm_size, playerSize('slim')['Right Arm']);
    assert.equal(jj.skin.model, undefined); assert.deepEqual(jj.bodySizes, JSON.parse(JSON.stringify(PLAYER_SIZE)));
    // the hood as blocks: rows of five numbers, none of them under the head; a hero that did not ask has the thin sheet
    assert.equal(jj.skin.hat.thick, 1); assert.equal(jj.skin.hat.cells.length % 5, 0); assert.ok(jj.skin.hat.cells.length > 5 * 150);
    for (let i = 1; i < jj.skin.hat.cells.length; i += 5) assert.ok(jj.skin.hat.cells[i] >= 0);
    assert.equal(sis.skin.hat, undefined);
    fs.writeFileSync(path.join(skins, 'jj.json'), JSON.stringify({ hat: 3 }));
    assert.throws(() => writeBlockyLibrary({ out: path.join(tmp, 'lib2'), textures: tex, skins, scenes }), /толщина второго слоя/);
    fs.writeFileSync(path.join(skins, 'jj.json'), JSON.stringify({ hat: 1 }));
    // the old skin went in as a skin of today
    const manifest = read('manifest.json'), file = (id: string) => { const e = (manifest.entries ?? manifest.files ?? []).find((x: { id?: string }) => x.id === id); return e?.path ?? e?.file; };
    const image = file(vil.skin.image) ?? fs.readdirSync(path.join(out, 'images')).map((f) => `images/${f}`).find((f) => { const i = decodePng(fs.readFileSync(path.join(out, f))); return i.width === 64 && i.height === 64 && i.data[0] === 150 && i.data[1] === 110; });
    assert.ok(image, 'скин жителя в библиотеке, 64x64');
    // the white day: named as the library's light, white in both its ambients, no grade; the day itself did not change
    const lib = read('library.json');
    assert.equal(lib.lighting, 'lighting/blocky-plain.json'); assert.equal(lib.look.tune.toneMapping, 'none'); assert.equal(lib.look.tune.sun, 2);
    assert.deepEqual(read('lighting/blocky-plain.json').ambient, [255, 255, 255]);
    assert.deepEqual(BLOCKY_PLAIN.sunDirection, BLOCKY_DAY.sunDirection); assert.deepEqual(BLOCKY_DAY.ambient, [216, 222, 232]);
    assert.throws(() => writeBlockyLibrary({ out, textures: tex, scenes, lighting: 'blocky-nowhere' }), /такого нет/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('the signs of the reference: a sticker over the hair for fright and anger, a bubble with a sign over a head', () => {
  // the drop of sweat at the upper corner on the viewer's right, half off the head (the head is 8..39 of the picture)
  const drop = paintSticker('fear', FLAT)!, opaque = (b: Bitmap) => { const xs: number[] = [], ys: number[] = []; for (let i = 0; i < b.width * b.height; i++) if (b.data[i * 4 + 3] > 127) { xs.push(i % b.width); ys.push(Math.floor(i / b.width)); } return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys), n: xs.length }; };
  assert.equal(drop.width, STICKER_SIZE);
  const d = opaque(drop);
  assert.ok(d.x0 < 40 && d.x1 >= 40 && d.y1 < 24 && d.n > 40, `капля ${JSON.stringify(d)}`);
  // the sign of anger at the other upper corner, red
  const vein = paintSticker('anger', FLAT)!, v = opaque(vein);
  assert.ok(v.x1 < 20 && v.y1 < 20 && v.n > 30, `злость ${JSON.stringify(v)}`);
  assert.ok(vein.data[(4 * STICKER_SIZE + 7) * 4] > 200, 'красная');
  // no sticker for a calm face, nor for the first films' look
  assert.equal(paintSticker('calm', FLAT), null); assert.equal(paintSticker('fear', LOOK), null);
  // every emote: smooth, in a white bubble with a dark rim (a tail at its lower left), its coloured sign in the middle;
  // an unknown one is an error
  for (const icon of Object.keys(EMOTE_ICONS)) {
    const e = paintEmote(icon), px = (x: number, y: number) => [...e.data.subarray((y * EMOTE_SIZE + x) * 4, (y * EMOTE_SIZE + x) * 4 + 4)];
    assert.deepEqual([e.width, e.height], [EMOTE_SIZE, EMOTE_SIZE]);
    assert.deepEqual(px(32, 2), [30, 30, 36, 255], `${icon}: обвод сверху`); assert.deepEqual(px(10, 24), [255, 255, 255, 255], `${icon}: бумага слева`);
    assert.equal(px(60, 60)[3], 0, `${icon}: угол прозрачный`);
    let sign = 0, soft = 0;
    for (let y = 6; y < 42; y++) for (let x = 14; x < 50; x++) { const c = px(x, y); if (!(c[0] === 255 && c[1] === 255 && c[2] === 255) && !(c[0] === 30 && c[1] === 30 && c[2] === 36)) sign++; }
    for (let i = 0; i < EMOTE_SIZE * EMOTE_SIZE; i++) if (e.data[i * 4 + 3] > 0 && e.data[i * 4 + 3] < 255) soft++;
    assert.ok(sign >= 150, `${icon}: знак ${sign} пикселей`); assert.ok(soft > 20, `${icon}: края гладкие`);
  }
  assert.throws(() => paintEmote('wink'), /такого нет/);
});


test('a hero\'s own emotions (the reference\'s Mikey): the skin\'s dot eyes when calm, white eyes in a fright, a drop of a tear, his own mouth in speech', () => {
  const GREEN = [83, 178, 55], DOT = [5, 5, 5], TONGUE = [235, 9, 0];
  // a turtle's face: dots at the edges of row 4, an open mouth with a tongue in rows 5-6
  const s = bitmap(SKIN_SIZE, SKIN_SIZE);
  fill(s, 8, 8, 8, 8, GREEN); fill(s, 8, 12, 1, 1, DOT); fill(s, 15, 12, 1, 1, DOT);
  fill(s, 10, 13, 4, 1, DOT); fill(s, 11, 14, 1, 1, DOT); fill(s, 12, 14, 2, 1, TONGUE);
  const look: BlockyFaceLook = {
    ...LOOK, style: 'flat', eyes: { x: [0, 6], y: 3 }, iris: DOT as never, irisDark: DOT as never, irisBox: [0.5, 0.5], lower: 0, lid: [0, 88, 0], brows: false,
    restMouth: 'skin', blush: null, mouthClear: [[2, 5, 4, 1], [3, 6, 3, 1]], tearDrop: true, glints: 'inner', shutRow: 2, talkMouth: 'skin',
    eyesOf: { calm: 'skin', sad: 'skinLow', cry: 'skinLow', cry2: 'open', fear: 'open', anger: 'open', joy: 'sparkle', laugh: 'closed' },
  };
  const faces = heroFaces(look, { skin: s, top: 32 });
  const a = (f: string, x: number, y: number) => at(faces[f], x, y);
  // calm: nothing drawn over the skin's dots (the eye's box stays clear)
  const own = skinFront(s);
  for (const [x, y] of [[1, 17], [29, 17], [4, 13]]) assert.deepEqual(a('calm', x, y), at(own, x, y), `спокойный: точка скина (${x},${y})`);
  // a blink of the calm face: a dark green bar in the lower half of the dot's row
  assert.deepEqual(a('calm.blink', 2, 18).slice(0, 3), [0, 88, 0]); assert.notDeepEqual(a('calm.blink', 2, 16).slice(0, 3), [0, 88, 0]);
  // fear and anger: white boxes of two skin pixels at the edges, a pupil of half a pixel off the inner edge, no brow
  for (const f of ['fear', 'anger']) {
    assert.deepEqual(a(f, 1, 13).slice(0, 3), WHITE); assert.deepEqual(a(f, 4, 15).slice(0, 3), DOT); assert.deepEqual(a(f, 26, 15).slice(0, 3), DOT);
    assert.deepEqual(a(f, 6, 12).slice(0, 3), WHITE, `${f}: без брови`);
  }
  // cry: the dot pressed to its lower half, a drop of one skin pixel under it; cry2: the white eyes over the drop
  assert.deepEqual(a('cry', 1, 19).slice(0, 3), DOT); assert.notDeepEqual(a('cry', 1, 16).slice(0, 3), DOT);
  for (const f of ['cry', 'cry2']) for (const x of [1, 30]) assert.deepEqual(a(f, x, 21).slice(0, 3), [0, 150, 255], `${f}: капля под глазом`);
  assert.deepEqual(a('cry', 6, 22), at(own, 6, 22), 'не ручей: рядом с каплей лицо скина');
  // joy: shining eyes, the iris from the inner edge, the large pale glint at its inner top, the small one at its outer bottom
  assert.deepEqual(a('joy', 7, 15).slice(0, 3), DOT); assert.deepEqual(a('joy', 5, 15).slice(0, 3), [224, 228, 240]); assert.deepEqual(a('joy', 3, 18).slice(0, 3), [224, 228, 240]);
  assert.deepEqual(a('joy', 0, 15).slice(0, 3), WHITE, 'белое снаружи от зрачка');
  // laugh: the shut bars; no blush (the look has none)
  assert.deepEqual(a('laugh', 2, 19).slice(0, 3), [0, 88, 0]);
  // speech: his own mouth, squeezed (the tongue right under a thin black bar) and stretched (a taller black)
  assert.deepEqual(a('calm.m1', 12, 20).slice(0, 3), DOT); assert.deepEqual(a('calm.m1', 18, 22).slice(0, 3), TONGUE); assert.notDeepEqual(a('calm.m1', 18, 26).slice(0, 3), TONGUE);
  assert.deepEqual(a('calm.m2', 12, 25).slice(0, 3), DOT); assert.deepEqual(a('calm.m2', 18, 28).slice(0, 3), TONGUE);
});

test('the reference\'s girls: a small mouth right under the eyes, no mouth at rest, fangs at a narrow mouth\'s corners', () => {
  const look: BlockyFaceLook = { ...FLAT, eyes: { x: [1, 5], y: 5 }, mouthTop: 28, restMouth: 'none', fangs: true,
    mouthOf: { joy: 'smile', surprise: 'flat', laugh: 'smileOpen' }, talkMouths: ['cute', 'oBig'] };
  const faces = heroFaces(look);
  const drawn = (f: string, y0: number, y1: number) => { let n = 0; for (let y = y0; y < y1; y++) for (let x = 12; x < 20; x++) if (at(faces[f], x, y)[3] > 0) n++; return n; }; // between the eyes
  // at rest: no mouth in joy and in a fright (shut mouths are not drawn); in a laugh the open one, from row 28
  assert.equal(drawn('joy', 24, 32), 0); assert.equal(drawn('surprise', 24, 32), 0);
  assert.ok(drawn('laugh', 28, 32) > 10 && drawn('laugh', 24, 28) === 0, 'смех: рот с ряда 28');
  // speech: the small mouth (6 wide) and the big one, both under the eyes, the fangs white at the small one's corners
  assert.ok(drawn('calm.m1', 28, 32) > 6 && drawn('calm.m1', 24, 28) === 0);
  assert.deepEqual(at(faces['calm.m1'], 14, 29).slice(0, 3), [250, 250, 250], 'клык у угла маленького рта');
  assert.ok(drawn('calm.m2', 28, 32) > drawn('calm.m1', 28, 32), 'второй рот речи больше');
});
