// Arms out of the torso (the owner, 24 Nov 2026: «руки сквозь тело проходит фикси везде») without a T-pose: an arm
// raised to the side stays where its pose put it (the corner at its shoulder is the joint, not a pass through the
// body), an arm whose hand sinks into the torso is turned out by the least angle.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { angles, at, mul, rad } from '@sancho/core';
import type { CFrame, R6Part, SceneState, Vec3 } from '@sancho/schema';
import { ARM_BRUSH, armDepth, armsOutOfTorso } from '../src/arms.ts';

const PX = 5 / 32, Y = 18 * PX;
const HALF: Partial<Record<R6Part, Vec3>> = { Head: [4 * PX, 4 * PX, 4 * PX], Torso: [4 * PX, 6 * PX, 2 * PX], 'Right Arm': [2 * PX, 6 * PX, 2 * PX], 'Left Arm': [2 * PX, 6 * PX, 2 * PX] };
/** the right arm turned by `deg` about the body's forward axis through its shoulder (the game's pivot: 2 px under
 *  the arm's top); a positive angle takes the hand away from the body */
const arm = (deg: number): CFrame => mul(at([6 * PX, Y + 4 * PX, 0]), mul(angles(0, 0, rad(deg)), at([0, -4 * PX, 0])));
const body = (right: CFrame) => ({ id: 'A', character: 'a', outfit: '1', root: at([0, Y, 0]), scale: 1, joints: {}, face: 'calm', visible: true,
  parts: { Torso: at([0, Y, 0]), Head: at([0, Y + 10 * PX, 0]), 'Right Arm': right, 'Left Arm': at([-6 * PX, Y, 0]) } });
const state = (right: CFrame) => ({ actors: [body(right)], props: [], camera: { cf: at([0, 0, 10]), fovY: 40 } }) as never as SceneState;
/** the angle of the arm from the body's down, degrees */
const fromDown = (c: CFrame) => (Math.acos(Math.max(-1, Math.min(1, c[7]))) * 180) / Math.PI;
/** which way a positive turn takes the hand: away from the torso (the sign of the hand's x) */
const handX = (c: CFrame) => c[0] - c[4] * 6 * PX;

test('an arm raised to the side is not a pass through the body: hands on the hips stay hands on the hips', () => {
  const out = handX(arm(46)) > handX(arm(0)) ? 1 : -1;
  for (const deg of [20, 46, 60]) {
    const c = arm(out * deg), a = body(c);
    assert.equal(armDepth(a as never, HALF, 'Right Arm'), 0, `рука в сторону на ${deg}: плечо не считается`);
    const s = state(c), r = armsOutOfTorso(s, () => HALF);
    assert.equal(r, s, `рука в сторону на ${deg} стоит как в позе`);
    assert.ok(Math.abs(fromDown((r.actors[0] as never as { parts: Record<string, CFrame> }).parts['Right Arm']) - deg) < 0.5);
  }
});

test('an arm whose hand sinks into the torso is turned out by the least angle, not to a T-pose', () => {
  const out = handX(arm(46)) > handX(arm(0)) ? 1 : -1;
  // (turned in, and a little about the side axis: the corners of the hand are then inside the torso's depth too)
  const c = mul(at([6 * PX, Y + 4 * PX, 0]), mul(mul(angles(rad(12), 0, 0), angles(0, 0, rad(-out * 25))), at([0, -4 * PX, 0]))), a = body(c);
  assert.ok(armDepth(a as never, HALF, 'Right Arm') > ARM_BRUSH, 'кисть в торсе');
  const r = armsOutOfTorso(state(c), () => HALF), turned = (r.actors[0] as never as { parts: Record<string, CFrame> }).parts['Right Arm'];
  assert.ok(armDepth({ ...a, parts: { ...a.parts, 'Right Arm': turned } } as never, HALF, 'Right Arm') <= ARM_BRUSH, 'рука вышла из торса');
  assert.ok(fromDown(turned) < 45, `рука не в стороне: ${fromDown(turned).toFixed(0)} градусов от низа`);
});
