// Where the eyes are on a face picture (ADR 0008, eyes): the pair of blobs left and right of the middle at one height;
// brows and the mouth are not eyes, sunglasses are no pair, tears do not stretch the lid down the cheek.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { eyeBoxes } from '../src/face-eyes.ts';
import { libraryDir } from '../src/library-dir.ts';
import { decodePng } from '../src/png.ts';

const W = 200, H = 200;
function picture(draw: (ink: (x0: number, y0: number, x1: number, y1: number) => void) => void): Uint8Array {
  const px = new Uint8Array(W * H * 4);
  draw((x0, y0, x1, y1) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) px[(y * W + x) * 4 + 3] = 255; });
  return px;
}

test('eyes of a drawn face: the pair under the brows, left one first; brows and mouth are left alone', () => {
  const px = picture((ink) => {
    ink(55, 50, 85, 56); ink(115, 50, 145, 56);      // brows
    ink(60, 75, 80, 100); ink(120, 75, 140, 100);    // eyes
    ink(70, 140, 130, 155);                           // mouth
  });
  const e = eyeBoxes(px, W, H);
  assert.equal(e.length, 2);
  assert.deepEqual(e.map((b) => [b.x0, b.y0, b.x1, b.y1].map((v) => Math.round(v * W))), [[60, 75, 80, 100], [120, 75, 140, 100]]);
});

test('no pair of eyes: sunglasses in one piece, one eye, an empty picture', () => {
  assert.deepEqual(eyeBoxes(picture((ink) => { ink(40, 70, 160, 100); ink(70, 140, 130, 155); }), W, H), [], 'очки одной полосой');
  assert.deepEqual(eyeBoxes(picture((ink) => { ink(60, 75, 80, 100); ink(70, 140, 130, 155); }), W, H), [], 'один глаз');
  assert.deepEqual(eyeBoxes(picture(() => undefined), W, H), []);
});

test('a tear that runs down from the eye does not stretch the lid: the eye is not much taller than wide', () => {
  const e = eyeBoxes(picture((ink) => { ink(60, 75, 80, 95); ink(66, 95, 74, 150); ink(120, 75, 140, 95); ink(126, 95, 134, 150); ink(80, 165, 120, 175); }), W, H);
  assert.equal(e.length, 2);
  for (const b of e) assert.ok((b.y1 - b.y0) * H <= 20 * 1.25 + 1e-9, `веко высотой ${(b.y1 - b.y0) * H}`);
});

const lib = (() => { try { const d = libraryDir(); return fs.existsSync(path.join(d, 'faces.json')) ? d : null; } catch { return null; } })();
test('faces of the locked library: the heroes’ emotions have eyes to close, sunglasses have none', { skip: lib ? false : 'нет библиотеки по замку' }, () => {
  const faces = JSON.parse(fs.readFileSync(path.join(lib!, 'faces.json'), 'utf8')) as Record<string, string>;
  const eyes = (key: string) => { const img = decodePng(fs.readFileSync(path.join(lib!, 'images', `${faces[key].replace(/^\D+/, '')}.png`))); return eyeBoxes(img.data, img.width, img.height); };
  for (const key of ['w_joyful_smile', 'w_super_happy_joy', 'w_tiger_chase_fear_face', 'w_drill_sergeant', 'w_crybaby', 'w_uh_oh', 'w_hold_it_in', 'tired', 'w_existential_angst', 'neutral', 'scream']) {
    const e = eyes(key);
    assert.equal(e.length, 2, key);
    assert.ok(e[0].x1 <= 0.5 && e[1].x0 >= 0.5, `${key}: левый и правый`);
    assert.ok(e.every((b) => b.y0 > 0.1 && b.y1 < 0.7 && b.y1 - b.y0 < 0.24), `${key}: в верхней середине лица`);
  }
  assert.deepEqual(eyes('w_chill_mccool'), [], 'очки');
  const withEyes = Object.keys(faces).filter((k) => eyes(k).length === 2).length;
  assert.ok(withEyes >= Object.keys(faces).length * 0.88, `глаза найдены у ${withEyes} из ${Object.keys(faces).length}`);
});
