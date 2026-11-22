// The mouth of a hero who speaks (ADR 0012, decision 53; the owner's words of 22 Nov 2026: «когда говорит некто иногда
// персонажей, рот не двигается почему-то»). A face has three mouths for every emotion: its own and two of speech
// (`.m1` half open, `.m2` open), but in the library of the second film the open mouth of most emotions was the very
// picture of the shut one, so a loud take showed a shut mouth. The mouth is chosen by the pictures, not by the names:
// open on a loud step, half open on a quieter one, shut in a gap, a picture that is the same as the one before is not a
// change, and a mouth that has not changed for a while in a voiced stretch flaps once. The rule `mouth` counts the
// changes of the picture on a face in the frame. Pure: loudness and the sameness of pictures in, mouths out.

export type Mouth = '' | '.m1' | '.m2';
/** the loudness that opens a mouth: half (quieter steps) and whole (loud ones), shares of the take's peak */
export const MOUTH_LOUD = { half: 0.12, open: 0.42 };
/** how many steps a voiced mouth may stay one picture before it flaps */
const HOLD = 3;

/** The mouths of a stretch of a take, one for every step (0.1 s: two loudness samples of 0.05 s each). `same(a, b)`
 *  tells whether two mouths are drawn with one picture for the emotion. A voiced step always shows a mouth that is not
 *  the shut one when the face has such a picture; a voiced mouth that stays one picture for `HOLD` steps changes to the
 *  other open one (or shuts for a step). */
export function mouthSteps(loud: readonly number[], same: (a: Mouth, b: Mouth) => boolean): Mouth[] {
  // the open mouths that are drawn otherwise than the shut one, the widest first
  const open = (['.m2', '.m1'] as const).filter((m) => !same(m, ''));
  const out: Mouth[] = [];
  let run = 0;
  for (let k = 0; 2 * k < loud.length; k++) {
    const v = Math.max(loud[2 * k] ?? 0, loud[2 * k + 1] ?? 0);
    let m: Mouth = v > MOUTH_LOUD.open ? '.m2' : v > MOUTH_LOUD.half ? '.m1' : '';
    // a voiced step shows a mouth drawn open: its own when it is, the other open one when it is not
    if (m && same(m, '') && open.length) m = open[0];
    const prev = out[out.length - 1];
    run = prev !== undefined && same(prev, m) ? run + 1 : 0;
    if (m && run >= HOLD) { m = open.find((x) => !same(x, prev!)) ?? ''; run = 0; }
    out.push(m);
  }
  return out;
}

/** The pictures of a face on the frames of a line: the picture's key, or null where the face is not seen (out of the
 *  frame, turned away). The windows of a second of speech (the last one from half a second on, held to its share), how
 *  many times the picture changed in each, and the ones under the norm: `least` changes a second. A window where the
 *  face is seen less than half of its frames, or the take is mostly silent (`voiced` under 0.6), is not counted. */
export function mouthWindows(pics: readonly (string | null)[], fps: number, least: number, voiced?: (from: number, to: number) => number): { from: number; len: number; changes: number; need: number }[] {
  const out: { from: number; len: number; changes: number; need: number }[] = [];
  for (let f0 = 0; f0 < pics.length; f0 += fps) {
    const f1 = Math.min(pics.length, f0 + fps), len = (f1 - f0) / fps;
    if (len < 0.5 - 1e-9) break;
    const seen = pics.slice(f0, f1).filter((p): p is string => p !== null);
    if (seen.length < (f1 - f0) / 2 || (voiced && voiced(f0 / fps, f1 / fps) < 0.6)) continue;
    let changes = 0;
    for (let i = 1; i < seen.length; i++) if (seen[i] !== seen[i - 1]) changes++;
    const need = Math.floor(least * len + 1e-9);
    out.push({ from: f0 / fps, len, changes, need });
  }
  return out;
}
