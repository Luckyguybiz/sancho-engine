// An item is held and worn as the block game holds and wears it (ADR 0014; the owner of 25 Nov 2026: «Лопату и все
// предметы должны держать как в майнкрафте»). The numbers are the game's (version 26.3), worked out from its bytecode
// and models: a shovel's handle pixel in the fist and its blade forward, an apple flat before the hand, a block turned
// on the palm, the arm raised 18 degrees.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { GAME_DISPLAY, ITEM_ARM, at, evaluate, gameHead, gameHold, gameSize, importShots, inv, itemArm, mul, point, resolveEpisode, toolTip, tuckedHand, type PoseLibrary, type RigMetrics, type Rules, type ShotsJson, type WarehouseProp } from '@sancho/core';
import type { CFrame, Vec3, Word } from '@sancho/schema';

/** a pixel of the player's skin, studs (assets blocky-player SKIN_PX) */
const PX = 5 / 32;
const I: CFrame = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];
/** a pixel (u, v) of a 16 px item picture in the item's mesh (its middle at zero, studs at scale 1) */
const texel = (u: number, v: number): Vec3 => [(u + 0.5 - 8) * PX, (15.5 - v - 8) * PX, 0];
/** where a point of the item's mesh lands in the arm's own frame, pixels of the player */
const inArm = (h: { cf: CFrame; scale: number }, p: Vec3): Vec3 => point(h.cf, [p[0] * h.scale, p[1] * h.scale, p[2] * h.scale]).map((v) => v / PX) as unknown as Vec3;
const near = (got: Vec3, want: Vec3, tol = 0.02) => assert.ok(got.every((v, i) => Math.abs(v - want[i]) < tol), `${got.map((v) => v.toFixed(2))} != ${want}`);

test('a shovel in the hand: its handle pixel in the fist, its blade forward, 13.6 px, in both hands', () => {
  for (const side of ['Right', 'Left'] as const) {
    const h = gameHold(I, side, GAME_DISPLAY.handheld, 12 * PX, 1);
    near(inArm(h, texel(3, 13)), [0, -3.86, -0.19]);
    near(inArm(h, texel(12, 5)), [0, -5.05, -10.35]);
    near(inArm(h, [0, 0, 0]), [0, -5.5, -6]);
  }
  assert.ok(Math.abs(gameSize(GAME_DISPLAY.handheld) - 13.6) < 1e-9 && Math.abs(gameSize(GAME_DISPLAY.generated) - 8.8) < 1e-9 && Math.abs(gameSize(GAME_DISPLAY.block) - 6) < 1e-9);
});

test('a flat thing lies before the hand, a block stands turned on it; a bigger actor holds a bigger one in the same place', () => {
  near(inArm(gameHold(I, 'Right', GAME_DISPLAY.generated, 12 * PX, 1), [0, 0, 0]), [0, -5, -5]);
  near(inArm(gameHold(I, 'Right', GAME_DISPLAY.block, 12 * PX, 1), [0, 0, 0]), [0, -6, -4.5]);
  // an actor twice as big: the place and the size go with it
  const big = gameHold(I, 'Right', GAME_DISPLAY.handheld, 24 * PX, 2);
  assert.equal(big.scale, 1.7);
  near(inArm(big, texel(3, 13)), [0, -7.72, -0.38], 0.04);
  // the arm's frame is followed: the forearm turned and moved, the item with it
  const arm = mul(at([3, 4, 5]), [0, 0, 0, 0, 0, 1, 0, 1, 0, -1, 0, 0] as CFrame);
  const h = gameHold(arm, 'Right', GAME_DISPLAY.handheld, 12 * PX, 1), rel = mul(inv(arm), h.cf);
  near(point(rel, [0, 0, 0]).map((v) => v / PX) as unknown as Vec3, [0, -5.5, -6]);
  // a turn of the plan turns it further in its own frame
  const turned = gameHold(I, 'Right', GAME_DISPLAY.handheld, 12 * PX, 1, { turn: [0, 0, 90], size: 1.5 });
  assert.equal(turned.scale, 0.85 * 1.5);
  near(inArm(turned, [0, 0, 0]), [0, -5.5, -6]);
});

test('on the head: a flat thing over the top and back, its picture forward; a block a 10 px cube round the head', () => {
  const h = gameHead(I, GAME_DISPLAY.generated, 8 * PX, 1);
  near(point(h.cf, [0, 0, 0]).map((v) => v / PX) as unknown as Vec3, [0, 8.125, 4.375]);
  assert.equal(h.scale, 0.625);
  // the front of the picture (+z of the item) looks forward (-z of the head)
  assert.ok(Math.abs(h.cf[11] + 1) < 1e-9);
  const b = gameHead(I, GAME_DISPLAY.block, 8 * PX, 1);
  assert.deepEqual(point(b.cf, [0, 0, 0]), [0, 0, 0]);
  assert.equal(16 * b.scale, 10);
});

test('the arm that holds an item: half its own angle and 18 degrees forward, blended in', () => {
  assert.equal(itemArm(0), ITEM_ARM);
  assert.equal(itemArm(40), 38);
  assert.equal(itemArm(-30), 3);
  assert.equal(itemArm(40, 0), 40);
  assert.equal(itemArm(0, 0.5), 9);
});

// the evaluate: the R6 fixture of the gates (the core is the same for a body of blocks)
const read = (p: string) => JSON.parse(fs.readFileSync(new URL(p, import.meta.url), 'utf8'));
const fx = read('../../gates/test/fixtures/full-70s-frame-check.json');
const poses: PoseLibrary = read('fixtures/lib/poses-2026-11-13.json');
const rigs: Record<string, RigMetrics> = read('../../backends/studio/data/rigs-hub-v003.json').actors;
const words: Word[] = fx.words.map((w: Word, i: number) => ({ ...w, i }));

test('evaluate: an item of the game in the hand where the game holds it, and the arm raised as the game raises it', () => {
  const plan = structuredClone(fx.plan) as ShotsJson;
  const s0 = plan.shots[0], who = (s0.cam as { on: string }).on;
  const shovel: WarehouseProp = { scale: 1, box_center: [0, 0, 0], box_size: [2.5, 2.5, 0.16], grip: null, hold: true, display: GAME_DISPLAY.handheld };
  const ep = importShots(plan, words, 't/hold');
  const R = fx.rules as Rules, F = R.frame;
  const ctx = (props?: unknown[]) => {
    const e = structuredClone(ep);
    // (the subject stands in the rest pose with nothing to do: its arm hangs free)
    const sp = e.shots[0].actors[who] as { props?: unknown[]; pose?: string; act?: unknown[] };
    sp.pose = 'rest'; sp.act = [];
    if (props) sp.props = props;
    return { episode: e, resolved: resolveEpisode(e, R), poses, rigs, whProps: { spade: shovel }, frame: { top: F.safe.top, head_target: F.head_target, hero_target: F.hero_target, head_min: F.head_min_auto ?? F.head_min } };
  };
  const c1 = ctx([{ kind: 'spade', hand: 'Right', scale: 0.03 }]), t = c1.resolved.shots[0].t0 + 0.2; // (before the act the rules add on its word)
  const st = evaluate(c1, t), a = st.actors.find((x) => x.id === who)!;
  const p = st.props.find((x) => x.asset === 'wh:spade')!;
  const k = ep.cast[who].scale ?? 1, arm = a.parts!['Right Arm'] as CFrame, bend = (a as { bend?: Record<string, number> }).bend?.['Right Arm'] ?? 0;
  assert.ok(!bend, 'the fixture arm is straight');
  // the arm length of the rig is its own (an R6 arm is 2 studs): the item stands where gameHold puts it on this arm,
  // at the game's size (the plan's scale of a cell prop is not used for an item)
  const armY = rigs[`${ep.cast[who].role}__${ep.cast[who].outfit ?? 1}`].arm_size[1] * k, want = gameHold(arm, 'Right', GAME_DISPLAY.handheld, armY, k);
  assert.ok(p.cf.every((v, i) => Math.abs(v - want.cf[i]) < 1e-9));
  assert.equal(p.scale, 0.85 * k);
  // the arm: raised 18 degrees more than without the item (the fixture's pose leaves the arm free)
  const st0 = evaluate(ctx(), t), arm0 = st0.actors.find((x) => x.id === who)!.parts!['Right Arm'] as CFrame;
  const torso = a.parts!.Torso as CFrame, down = (c: CFrame) => { const v = mul(inv(torso), c); return (Math.atan2(v[10], v[7]) * 180) / Math.PI; };
  const rest = ((poses.rest?.rshoulder as number[] | undefined) ?? [0, 0, 0])[0];
  assert.ok(Math.abs(down(arm) - down(arm0) - (itemArm(rest) - rest)) < 0.6, `${down(arm)} vs ${down(arm0)} (rest ${rest})`);
  // pose false keeps the plan's arm
  const st2 = evaluate(ctx([{ kind: 'spade', hand: 'Right', pose: false }]), t), arm2 = st2.actors.find((x) => x.id === who)!.parts!['Right Arm'] as CFrame;
  assert.ok(Math.abs(down(arm2) - down(arm0)) < 1e-6);
});

test('a hand the pose tucks against the body: a bent arm before the chest (#255, #288), arms crossed (#263); a hand held out, at the face, overhead is not', () => {
  // (the owner, 26 Nov 2026, eight notes: «лопата в руке, а не в кисти»)
  assert.ok(tuckedHand([30, 0, 0], 90, 'Right') > 0.9, 'a run: the elbow bent, the fist before the chest');
  assert.ok(tuckedHand([80, 0, 62], 0, 'Right') > 0.9, 'arms crossed');
  assert.ok(tuckedHand([80, 0, 62], 0, 'Left') > 0.9);
  assert.ok(tuckedHand([-18, 0, 30], 0, 'Right') > 0.9, 'a hand behind the back');
  assert.equal(tuckedHand([70, 12, 0], 0, 'Right'), 0, 'held out forward');
  assert.equal(tuckedHand([90, 0, 0], 0, 'Left'), 0, 'points forward');
  assert.equal(tuckedHand([172, 0, 0], 0, 'Right'), 0, 'held up');
  assert.equal(tuckedHand([60, 0, 0], 120, 'Right'), 0, 'at the mouth');
  assert.equal(tuckedHand([0, 90, 0], 0, 'Right'), 0, 'out to a side');
});

test("evaluate: an arm the pose tucks takes the arm of the game with an item in its hand (#255, #261-#263, #267, #288): straight, no turn; pose false and an empty hand keep the pose", () => {
  const plan = structuredClone(fx.plan) as ShotsJson;
  const s0 = plan.shots[0], who = (s0.cam as { on: string }).on;
  const shovel: WarehouseProp = { scale: 1, box_center: [0, 0, 0], box_size: [2.5, 2.5, 0.16], grip: null, hold: true, display: GAME_DISPLAY.handheld };
  const ep = importShots(plan, words, 't/tuck');
  const R = fx.rules as Rules, F = R.frame;
  // a pose of the test: the right arm crossed over the chest with its elbow bent
  const lib: PoseLibrary = { ...poses, tucked_test: { ...(poses.rest as object), rshoulder: [80, 0, 62], relbow: 40 } } as PoseLibrary;
  const ctx = (props?: unknown[]) => {
    const e = structuredClone(ep);
    const sp = e.shots[0].actors[who] as { props?: unknown[]; pose?: string; act?: unknown[] };
    sp.pose = 'tucked_test'; sp.act = [];
    if (props) sp.props = props;
    return { episode: e, resolved: resolveEpisode(e, R), poses: lib, rigs, whProps: { spade: shovel }, frame: { top: F.safe.top, head_target: F.head_target, hero_target: F.hero_target, head_min: F.head_min_auto ?? F.head_min } };
  };
  const c1 = ctx([{ kind: 'spade', hand: 'Right' }]), t = c1.resolved.shots[0].t0 + 0.2;
  const of = (c: ReturnType<typeof ctx>) => {
    const a = evaluate(c, t).actors.find((x) => x.id === who)!, torso = a.parts!.Torso as CFrame, arm = mul(inv(torso), a.parts!['Right Arm'] as CFrame);
    // the arm's own down axis in the torso's frame: forward (-z) and across the body (-x for the right arm)
    return { bend: (a as { bend?: Record<string, number> }).bend?.['Right Arm'] ?? 0, forward: (Math.atan2(arm[10], arm[7]) * 180) / Math.PI, across: arm[4] };
  };
  const held = of(c1), empty = of(ctx()), kept = of(ctx([{ kind: 'spade', hand: 'Right', pose: false }]));
  assert.ok(empty.bend > 30 && Math.abs(empty.across) > 0.3, `the pose bends and crosses the arm: ${JSON.stringify(empty)}`);
  assert.ok(Math.abs(held.bend) < 1e-6, `no elbow with an item: ${held.bend}`);
  assert.ok(Math.abs(held.across) < 0.02, `no turn across the body: ${held.across}`);
  assert.ok(Math.abs(held.forward - itemArm(80)) < 1, `the game's angle of the arm: ${held.forward}`);
  assert.deepEqual(kept, empty, 'pose false keeps the arm of the plan');
});

test('evaluate: a body that lies holds its tool along its arm on the ground, not up to the sky (#271)', () => {
  const plan = structuredClone(fx.plan) as ShotsJson;
  const s0 = plan.shots[0], who = (s0.cam as { on: string }).on;
  const shovel: WarehouseProp = { scale: 1, box_center: [0, 0, 0], box_size: [2.5, 2.5, 0.16], grip: null, hold: true, display: GAME_DISPLAY.handheld };
  const ep = importShots(plan, words, 't/lie');
  const R = fx.rules as Rules, F = R.frame;
  // the poses of the test: asleep on the back, the arms along the body; and the same body standing
  const lib: PoseLibrary = { ...poses, lie_test: { torso: [-90, 0, 0], rshoulder: [0, 4, 0], lshoulder: [0, 4, 0], neck: [0, 0, 0] }, stand_test: { rshoulder: [0, 4, 0], lshoulder: [0, 4, 0] } } as PoseLibrary;
  const tipOver = (pose: string) => {
    const e = structuredClone(ep);
    const sp = e.shots[0].actors[who] as { props?: unknown[]; pose?: string; act?: unknown[] };
    sp.pose = pose; sp.act = []; sp.props = [{ kind: 'spade', hand: 'Right' }];
    const c = { episode: e, resolved: resolveEpisode(e, R), poses: lib, rigs, whProps: { spade: shovel }, frame: { top: F.safe.top, head_target: F.head_target, hero_target: F.hero_target, head_min: F.head_min_auto ?? F.head_min } };
    const st = evaluate(c, c.resolved.shots[0].t0 + 0.2), a = st.actors.find((x) => x.id === who)!, p = st.props.find((x) => x.asset === 'wh:spade')!;
    const k = ep.cast[who].scale ?? 1, armY = rigs[`${ep.cast[who].role}__${ep.cast[who].outfit ?? 1}`].arm_size[1] * k, arm = a.parts!['Right Arm'] as CFrame;
    // how far the blade's tip stands over the hand, in lengths of the arm
    return (toolTip(p.cf, p.scale ?? 1, armY, k)[1] - point(arm, [0, -armY / 2, 0])[1]) / armY;
  };
  const lying = tipOver('lie_test'), standing = tipOver('stand_test');
  assert.ok(Math.abs(lying) < 0.25, `the tool of a lying body lies level with its hand: ${lying.toFixed(2)} arm lengths over it`);
  assert.ok(standing > 0.2, `a standing body holds it up and forward as the game does: ${standing.toFixed(2)}`);
});
