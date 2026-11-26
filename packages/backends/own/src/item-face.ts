// A flat item of the game in a hand is seen by its face, not by its edge (26 Nov 2026: the sheets of the draft of
// episode 1, about forty shots: «книга висит над кулаком или торчит из предплечья», «в руке не понятно что»; the owner's
// notes #259, #265). The game holds a flat item (a book, a letter, a flower, a potion, an ingot: the kind `generated`)
// with its plane along the arm: a player seen from the front holds a sliver one pixel thick. A film is shot from the
// front. The item keeps its place in the fist and its own upright, and turns about that upright until its face looks at
// the lens: always the same face, so the turn goes smoothly with the lens and the arm and never flips. A plan or a
// library that turns the item itself (`turn`) is left its turn. Pure: the state in, a state out.
import { fromAxisAngle, mul } from '@sancho/core';
import type { CFrame, SceneState, Vec3 } from '@sancho/schema';

export function itemsToLens(s: SceneState, flat: (propId: string) => boolean): SceneState {
  const eye: Vec3 = [s.camera.cf[0], s.camera.cf[1], s.camera.cf[2]];
  let changed = false;
  const props = s.props.map((q) => {
    if (!q.visible || !flat(q.id)) return q;
    const c = q.cf, up: Vec3 = [c[4], c[7], c[10]], face: Vec3 = [c[5], c[8], c[11]];
    const to: Vec3 = [eye[0] - c[0], eye[1] - c[1], eye[2] - c[2]], along = to[0] * up[0] + to[1] * up[1] + to[2] * up[2];
    // (the way to the lens without what goes along the item's upright: what the item can turn to)
    const flatTo: Vec3 = [to[0] - along * up[0], to[1] - along * up[1], to[2] - along * up[2]], len = Math.hypot(flatTo[0], flatTo[1], flatTo[2]);
    if (len < 1e-3) return q;
    const cos = (face[0] * flatTo[0] + face[1] * flatTo[1] + face[2] * flatTo[2]) / len;
    const cr: Vec3 = [face[1] * flatTo[2] - face[2] * flatTo[1], face[2] * flatTo[0] - face[0] * flatTo[2], face[0] * flatTo[1] - face[1] * flatTo[0]];
    const sin = (cr[0] * up[0] + cr[1] * up[1] + cr[2] * up[2]) / len, by = Math.atan2(sin, cos);
    if (Math.abs(by) < 1e-4) return q;
    const turned = mul(fromAxisAngle(up, by), [0, 0, 0, c[3], c[4], c[5], c[6], c[7], c[8], c[9], c[10], c[11]] as unknown as CFrame);
    changed = true;
    return { ...q, cf: [c[0], c[1], c[2], turned[3], turned[4], turned[5], turned[6], turned[7], turned[8], turned[9], turned[10], turned[11]] as unknown as CFrame };
  });
  return changed ? { ...s, props } : s;
}
