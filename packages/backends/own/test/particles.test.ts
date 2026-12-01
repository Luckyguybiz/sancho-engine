// The game's own particles as the effects of a film (ADR 0012, decision 44): a recipe gives the same particles for the
// same shot and moment, each a picture of the game with its flight, its frames by its age and its end; the map of
// actions names the effect of an action and the check finds an action left without one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FX_KINDS, fxImages, particleParts, particles, rnd, type Body, type FxSpec, type Scene } from '../src/particles.ts';
import { autoEffects, missingEffects } from '../src/effects.ts';

const body = (x: number, z: number): Body => ({ head: [x, 4.2, z], top: [x, 5.1, z], mouth: [x, 3.9, z - 0.7], eyes: [x, 4.3, z - 0.7], chest: [x, 2.8, z], feet: [x, 0, z], hands: { Right: [x + 0.9, 2, z], Left: [x - 0.9, 2, z] }, k: 1 });
/** A walks along +X at 4 studs a second; B stands */
const scene: Scene = { bodies: (u) => ({ A: body(4 * u, 0), B: body(10, 0) }), world: (p) => [p[0] + 100, p[1], p[2]], seed: 7, right: [1, 0, 0] };
const at = (fx: FxSpec[], u: number) => particles(fx, u, scene);

test('a recipe of particles: the same for the same shot and moment, born at its moment, gone after its life', () => {
  const dust: FxSpec[] = [{ type: 'dust', on: 'A', t: 0.5, tex: 'dirt' }];
  assert.deepEqual(at(dust, 0.4), [], 'до своего момента ничего');
  const a = at(dust, 0.6), b = at(dust, 0.6);
  assert.deepEqual(a, b);
  assert.ok(a.length >= 6, 'крошки и облачко');
  assert.deepEqual(at(dust, 3), [], 'жизнь частиц кончилась');
  // crumbs of the block named (one of its four pieces), and the eight frames of the game's cloud tinted like dust
  assert.ok(a.some((p) => /^blocky\/crumb\/dirt\/[0-3]$/.test(p.image)) && a.some((p) => /^blocky\/particle\/generic_[0-7]$/.test(p.image)));
  // born where the body was at 0.5 s (x = 2), not where it is now
  assert.ok(a.every((p) => Math.abs(p.at[0] - 2) < 2.5));
  // a crumb is thrown up, falls and stays on the ground (never under it); another shot throws other crumbs
  const one = (u: number) => at([{ type: 'crumbs', at: [0, 0, 0], t: 0, tex: 'dirt', count: 1 }], u)[0];
  assert.ok(one(0.1).at[1] > 0.15 && one(0.1).at[0] > 98.5 && one(0.1).at[0] < 101.5, `в точке места, переведённой в мир: ${one(0.1).at}`);
  for (let u = 0.05; u < 1; u += 0.05) { const p = one(u); if (p) assert.ok(p.at[1] >= -1e-6); }
  assert.notDeepEqual(particles(dust, 0.6, { ...scene, seed: 8 }), a);
  // an effect that keeps its own number is the same particles in another shot (the second part of a shot cut in two)
  assert.deepEqual(particles([{ ...dust[0], seed: 99 }], 0.6, { ...scene, seed: 8 }), particles([{ ...dust[0], seed: 99 }], 0.6, scene));
});

test('the kinds of effects: every one makes particles of the pictures of the game; a stream leaves its particles behind who moves', () => {
  for (const type of Object.keys(FX_KINDS)) {
    const fx: FxSpec[] = [{ type, on: 'A', to: 'B', t: 0, dur: 1, tex: 'dirt' }];
    const ps = [0.05, 0.3, 0.6, 0.9].flatMap((u) => at(fx, u));
    assert.ok(ps.length > 0, `эффект ${type} даёт частицы`);
    // the pictures of the game, but for an emote: a bubble with a sign the engine paints (the game has none)
    assert.ok(ps.every((p) => (type === 'emote' ? /^blocky\/emote\//.test(p.image) : /^blocky\/(particle|crumb)\//.test(p.image)) && p.size > 0 && p.alpha >= 0 && p.alpha <= 1 && p.at.every(Number.isFinite)), type);
    assert.ok(fxImages(fx).length > 0 && ps.every((p) => fxImages(fx).includes(p.image)), `картинки эффекта ${type} названы для проверки библиотеки`);
  }
  // an emote: one bubble of its sign beside the head (on the lens's side), over the crown, for its time; an unknown sign
  // is a like
  const em = at([{ type: 'emote', icon: 'question', on: 'B', t: 0, dur: 1 }], 0.5);
  assert.equal(em.length, 1); assert.equal(em[0].image, 'blocky/emote/question');
  // beside the head as the reference hangs it: a head and a third to the lens's right, at about the head's height
  assert.ok(em[0].at[0] - 10 > 1.2 && em[0].at[0] - 10 < 1.5 && em[0].at[1] - 4.2 > 0.2 && em[0].at[1] - 4.2 < 0.5, `облачко сбоку у головы: ${em[0].at}`);
  assert.equal(at([{ type: 'emote', icon: 'question', on: 'B', t: 0, dur: 1 }], 1.05).length, 0, 'облачко ушло');
  assert.deepEqual(fxImages([{ type: 'emote', icon: 'nope' }]), ['blocky/emote/like']);
  // the crumbs of a drag stay where they were kicked up while the body goes on
  const drag = at([{ type: 'drag', on: 'A', t: 0, dur: 2 }], 1.5).filter((p) => p.image.includes('crumb'));
  assert.ok(drag.some((p) => p.at[0] < 5.2) && drag.every((p) => p.at[0] < 8.5), 'частицы отстают от идущего');
  // a heart, a star of an idea and the storm of anger stand beside the head as the lens sees it, not over the face
  for (const type of ['hearts', 'sparkles', 'angry']) for (const p of at([{ type, on: 'B', t: 0, dur: 0.6 }], 0.3)) assert.ok(Math.abs(p.at[0] - 10) >= 0.9, `${type} сбоку от лица`);
  // a volley flies from the hand to its aim; a heart of the game the whole way
  const shot = at([{ type: 'heart_shot', on: 'A', to: 'B', t: 0, count: 1, flight: 1 }], 0.5).find((p) => p.image === 'blocky/particle/heart')!;
  assert.ok(shot.at[0] > 1 && shot.at[0] < 10);
  assert.ok(rnd(1, 2) === rnd(1, 2) && rnd(1, 2) !== rnd(2, 1) && rnd(5) >= 0 && rnd(5) < 1);
});

test('particles as parts for a renderer: a clear plate turned to the lens that carries the picture, unlit', () => {
  const [p] = particleParts([{ at: [1, 2, 3], size: 0.5, image: 'blocky/particle/heart', color: [255, 0, 0], alpha: 0.74 }], [0, 0, 10, 1, 0, 0, 0, 1, 0, 0, 0, 1]);
  assert.deepEqual([p.shape, p.transparency, p.size, p.castShadow], ['box', 1, [0.5, 0.5, 0.02], false]);
  // the lens looks along -Z: the plate's front (-Z of its own) looks back at the lens, its X is the lens's left
  assert.deepEqual(p.cf, [1, 2, 3, -1, 0, -0, -0, 1, -0, -0, 0, -1]);
  assert.deepEqual(p.decals, [{ kind: 'decal', face: 'Front', image: 'blocky/particle/heart', color: [255, 0, 0], transparency: 0.3, lit: false }]);
});

test('the map of actions: a run, a drag, a landing, a bite, a dig and a strong face name their effect and the sound of the game', () => {
  const r = autoEffects({
    A: { face: 'calm', act: [{ t: 0.2, walk: [[9, 0]], gait: 'run', dur: 1.2 }, { t: 1.6, lift: 1.8, dur: 0.5 }, { t: 2.2, face: 'anger' }, { t: 2.3, lift: 0.2, dur: 0.2 }] },
    B: { pose: 'rest', props: [{ kind: 'cake_slice' }], act: [{ t: 0.3, pose: 'eat_bite' }, { t: 0.9, pose: 'rest' }, { t: 1.2, pose: 'eat_bite' }, { t: 1.5, move: [-4, 0, 0], dur: 1 }, { t: 2.6, pose: 'dig' }, { t: 2.7, face: 'cry' }] },
    C: { act: [{ t: 0, walk: [[3, 0]], dur: 2 }, { t: 0.5, face: 'joy' }, { t: 0.6, face: 'joy' }, { t: 1, face: 'laugh' }, { t: 1.5, face: 'joy' }, { t: 9, face: 'fear' }] },
  }, 3, { ground: 'oak_planks' });
  const keys = (on: string) => r.fx.filter((f) => f.on === on).map((f) => `${f.key}:${f.type}@${f.t}`);
  // a run: the ground from under the first step, crumbs at the steps, a puff where it brakes; a jump of 1.8 lands with
  // dust and the game's sound of a fall (a spring of a gesture does not); anger over the head
  assert.deepEqual(keys('A'), ['run:crumbs@0.25', 'run:kick@0.35', 'brake:dust@1.4', 'land:land@2.1', 'face anger:angry@2.2']);
  assert.ok(r.fx.filter((f) => f.on === 'A' && ['crumbs', 'kick', 'dust', 'land'].includes(f.type)).every((f) => f.tex === 'oak_planks'), 'крошится пол сцены');
  // two bites of what is in the hand, a burp after them; a drag along the ground; a dig; tears
  assert.deepEqual(keys('B'), ['eat:eat@0.4', 'eat:eat@1.3', 'drag:drag@1.5', 'dig:crumbs@2.65', 'face cry:tears@2.7']);
  assert.equal(r.fx.find((f) => f.type === 'eat')!.tex, 'cake_side');
  assert.deepEqual(r.snd.map((x) => `${x[1]}@${x[0]} ${x[3]}`).filter((x) => /eat|burp|fall/.test(x)), ['random/eat1@0.4 B', 'random/eat2@1.3 B', 'random/burp@1.9 B', 'damage/fallsmall@2.1 A']);
  assert.ok(r.snd.some((x) => /^dig\/gravel/.test(x[1]) && x[3] === 'B'), 'волочение шуршит');
  // a walk raises nothing; joy once (a face held or a laugh between is not joy anew); what is after the shot is not named
  assert.deepEqual(keys('C'), ['face joy:sparkles@0.5']);
  // the check: a shot whose staging forgot the effects lacks them; with them (or its own of the same kind) it does not;
  // the second part of a shot cut in two does not start a meal anew
  const shot = { dur: 3, actors: { B: { pose: 'eat_bite', act: [{ t: 1, lift: 2, dur: 0.5 }] } } };
  assert.deepEqual(missingEffects(shot).map((f) => f.key), ['eat', 'land']);
  assert.deepEqual(missingEffects({ ...shot, fx: [{ type: 'eat', on: 'B', t: 0.3 }, { type: 'land', on: 'B', t: 1.5, key: 'land' }] }), []);
  assert.deepEqual(missingEffects({ ...shot, continued: true }).map((f) => f.key), ['land']);
});

test('the act dig: sand flies where the blade goes in, with the sound of sand dug in the game, and off the blade to the side of the hand', () => {
  // two strokes of 0.9 s from 0.2 s; the body looks along +X (its right is +Z)
  const r = autoEffects({ D: { place: [0, 0, -90], act: [{ t: 0.2, dig: [2, 0, 0.5], dur: 1.8, every: 0.9 }] } }, 3, { ground: 'sand' });
  assert.deepEqual(r.fx.map((f) => `${f.key}:${f.type}@${f.t}`), ['dig:crumbs@0.47', 'dig toss:crumbs@0.85', 'dig:crumbs@1.37', 'dig toss:crumbs@1.75']);
  assert.deepEqual(r.fx[0].at, [2, 0, 0.5]);
  // the throw: from the height of the throw, out to the right of the body, falling to the ground of the point
  const toss = r.fx[1] as unknown as { at: number[]; dir: number[]; fall: number };
  assert.ok(toss.at[2] > 1.4 && toss.at[1] > 1 && toss.dir[2] > 2 && Math.abs(toss.dir[0]) < 0.01 && toss.fall === toss.at[1], JSON.stringify(toss));
  assert.deepEqual(r.snd.map((x) => `${x[1]}@${x[0]}`), ['dig/sand1@0.47', 'dig/sand2@1.37']);
  // the left hand throws to the left; a staging that has the effects lacks nothing
  const left = autoEffects({ D: { place: [0, 0, -90], act: [{ t: 0.2, dig: [2, 0, -0.5], dur: 0.9, hand: 'Left' }] } }, 3).fx[1] as unknown as { dir: number[] };
  assert.ok(left.dir[2] < -2, JSON.stringify(left));
  const shot = { dur: 3, actors: { D: { place: [0, 0, -90], act: [{ t: 0.2, dig: [2, 0, 0.5], dur: 1.8, every: 0.9 }] } } };
  assert.equal(missingEffects(shot, { ground: 'sand' }).length, 4);
  assert.deepEqual(missingEffects({ ...shot, fx: r.fx }, { ground: 'sand' }), []);
  // a heap the sand goes to: thrown from over the way to it (no farther than the blade goes), towards it, and it lands
  // on the heap a moment later
  const h = autoEffects({ D: { place: [0, 0, -90], act: [{ t: 0.2, dig: [2, 0, 0.5], dur: 0.9, heap: [2, 0.5, -3.5] }] } }, 3, { ground: 'sand' });
  assert.deepEqual(h.fx.map((f) => `${f.key}@${f.t}`), ['dig@0.47', 'dig toss@0.85', 'dig heap@1.2']);
  const ht = h.fx[1] as unknown as { at: number[]; dir: number[]; fall: number };
  assert.ok(ht.at[2] < -0.9 && ht.at[2] > -1.3 && ht.dir[2] < -2 && Math.abs(ht.dir[0]) < 0.01 && Math.abs(ht.fall - 1.5) < 0.01, JSON.stringify(ht));
  assert.deepEqual(h.fx[2].at, [2, 0.5, -3.5]);
});

test('the petals of the air are not drawn near the lens: none nearer than AIR_NEAR, fainter up to AIR_FAR, the far ones as they were; an action\'s own particles are not touched (episode 1, the wedding, the sheets of 26 Nov 2026)', async () => {
  const { AIR_NEAR, AIR_FAR } = await import('../src/particles.ts');
  const air: FxSpec[] = [{ type: 'petals', on: 'B', t: 0, dur: 6, rate: 40 }];
  const eye: [number, number, number] = [10, 3.5, 4];   // a close shot of B: the lens four studs before him, inside the petals' air
  const dist = (p: { at: readonly number[] }) => Math.hypot(p.at[0] - eye[0], p.at[1] - eye[1], p.at[2] - eye[2]);
  const free = particles(air, 3, scene), kept = particles(air, 3, { ...scene, eye });
  assert.ok(free.some((p) => dist(p) < AIR_NEAR), 'без объектива лепестки есть и у самой точки');
  assert.ok(kept.length > 0 && kept.every((p) => dist(p) >= AIR_NEAR), 'у объектива ни одного');
  const alphaOf = (list: typeof free) => new Map(list.map((p) => [p.at.join(','), p.alpha]));
  const was = alphaOf(free);
  for (const p of kept) {
    const a0 = was.get(p.at.join(','))!, d = dist(p);
    if (d >= AIR_FAR) assert.equal(p.alpha, a0, 'дальний лепесток прежний');
    else assert.ok(p.alpha < a0 + 1e-12 && Math.abs(p.alpha - a0 * (d - AIR_NEAR) / (AIR_FAR - AIR_NEAR)) < 1e-9, 'ближний бледнее по расстоянию');
  }
  assert.equal(kept.length, free.filter((p) => dist(p) >= AIR_NEAR).length);
  // hearts over a head a stud from the lens stay: they are somebody's action
  const hearts: FxSpec[] = [{ type: 'hearts', on: 'B', t: 0, dur: 2 }];
  assert.deepEqual(particles(hearts, 1, { ...scene, eye: [10, 4.6, 1] }), particles(hearts, 1, scene));
});

test('a colour of the plan reaches the frame: an effect given a colour draws it on pictures of the game that are white or grey, so the colour is what is seen (video 9, 1 Dec 2026: the pink aura of JJ came out green, the glint of the game is green of its own and the colour only darkened it)', async () => {
  const fs = await import('node:fs'), path = await import('node:path'), url = await import('node:url');
  const { decodePng } = await import('../../../assets/src/png.ts');
  const here = path.dirname(url.fileURLToPath(import.meta.url));
  const dir = [path.join(here, '../../../../.cache/blocky/textures-26.3/particle'), path.join(here, '../../../../../sancho-engine/.cache/blocky/textures-26.3/particle')].find((d) => fs.existsSync(d));
  // the colour a sparkle of a plan asks for is on every one of its particles
  const pink: [number, number, number] = [255, 120, 200];
  const sp = at([{ type: 'sparkles', on: 'B', t: 0, color: pink }], 0.3);
  assert.ok(sp.length > 0 && sp.every((p) => p.image === 'blocky/particle/glow' && p.color.join() === pink.join()), 'розовые искры: белая звезда, цвет плана');
  assert.ok(at([{ type: 'sparkles', on: 'B', t: 0 }], 0.3).every((p) => p.image === 'blocky/particle/glint'), 'без цвета прежняя искра игры');
  if (!dir) return;   // the game's pictures are not on this machine: the saturation of the pictures is not checked
  // the pictures a colour shades as it is (their own colour is the look: drops of water, a bubble, a heart, a petal)
  const OWN = /^blocky\/particle\/(splash_\d|bubble|heart|cherry_\d+)$/;
  const grey = new Map<string, boolean>();
  const isGrey = (image: string): boolean => {
    if (!grey.has(image)) {
      const file = path.join(dir, image.replace(/^blocky\/particle\//, '') + '.png');
      if (!fs.existsSync(file)) { grey.set(image, true); return true; }
      const png = decodePng(fs.readFileSync(file)), c = png.channels;
      let sat = 0;
      for (let i = 0; i < png.width * png.height; i++) {
        const px = png.data.subarray(i * c, i * c + c);
        if (c === 4 && px[3] === 0) continue;
        sat = Math.max(sat, Math.max(px[0], px[1], px[2]) - Math.min(px[0], px[1], px[2]));
      }
      grey.set(image, sat <= 40);
    }
    return grey.get(image)!;
  };
  for (const type of Object.keys(FX_KINDS)) {
    const fx: FxSpec[] = [{ type, on: 'A', to: 'B', t: 0, dur: 1, tex: 'dirt', color: [255, 0, 0] }];
    for (const p of [0.05, 0.3, 0.6, 0.9].flatMap((u) => at(fx, u))) {
      if (p.color.join() !== '255,0,0' || !/^blocky\/particle\//.test(p.image) || OWN.test(p.image)) continue;
      assert.ok(isGrey(p.image), `эффект ${type} красит цветом плана цветную картинку ${p.image}: цвет в кадре не тот`);
    }
  }
});
