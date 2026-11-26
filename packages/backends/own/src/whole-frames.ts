/** A plan laid on the grid of frames.
 *
 *  A shot is shown a whole count of frames whatever its length in seconds says, and until now which count (72 or 73 for
 *  2.412 s) and where inside the first frame its time began depended on where the shot stood in the film: its start is
 *  the sum of the lengths before it, and that sum falls anywhere between two frames. A shot made longer earlier in the
 *  film (a fit to a voice take) moved that place for every shot after it, each of their frames was computed a part of
 *  a millisecond earlier or later, and the whole rest of the film was drawn anew (episode 1, 26.11.2026: of 705 shots
 *  after a shot made 7 frames longer none kept the key of its segment).
 *
 *  Here every shot gets the whole count of frames nearest to its length and starts on a frame; what the plan times in
 *  seconds of the film (lines, captions, sounds, music, the steps of the script) keeps its own place inside its shot.
 *  A shot then looks the same at the same frame of itself wherever it stands. The sum of the roundings (`drift`) is
 *  what the film is longer or shorter by: a hundredth of a second for a film whose shots were whole frames.
 *
 *  The place of a line inside its shot is taken to a millisecond. A stager writes a line's time in the seconds of the
 *  scene rounded to a millisecond, while its shots are whole frames (a third of a millisecond has no end in decimals):
 *  the same line 0.18 s into the same shot stood 0.179667 or 0.180333 s into it by where the shot began, the head that
 *  speaks it nodded a hair differently, and the shot was drawn anew after every fit before it. */
export interface TimedPlan {
  fps: number;
  shots: { dur: number }[];
  lines?: { t: number }[];
  captions?: { t0: number; t1: number }[];
  /** `music`: the pieces of the film, each from its second (or one piece for the whole film, which has no time) */
  audio?: { cues?: { t: number }[]; music?: unknown };
  _steps?: { t: number }[];
}
export interface FrameGrid {
  /** the first frame of each shot, and after the last one the count of frames of the whole plan */
  first: number[];
  /** seconds the plan became longer (shorter when negative) by the rounding of its shots to frames */
  drift: number;
}

/** Lays the plan on the grid of frames in place and tells the grid. Laying a plan that is on the grid changes nothing. */
export function wholeFrames(plan: TimedPlan): FrameGrid {
  const fps = plan.fps;
  const was: number[] = [], first: number[] = [];
  let t = 0, f = 0;
  for (const s of plan.shots) {
    was.push(t); first.push(f);
    const n = Math.max(1, Math.round(s.dur * fps));
    t += s.dur; f += n;
    s.dur = n / fps;
  }
  // a time written a rounding before the start of a shot is of that shot
  const shotAt = (x: number) => { let i = 0; while (i + 1 < was.length && x >= was[i + 1] - 0.00055) i++; return i; };
  const move = (x: number) => { const i = shotAt(x); return first[i] / fps + Math.max(0, Math.round((x - was[i]) * 1000)) / 1000; };
  for (const l of plan.lines ?? []) l.t = move(l.t);
  for (const c of plan.captions ?? []) { c.t0 = move(c.t0); c.t1 = move(c.t1); }
  for (const c of plan.audio?.cues ?? []) c.t = move(c.t);
  const music = plan.audio?.music;
  if (Array.isArray(music)) for (const m of music as { t?: unknown }[]) if (typeof m.t === 'number') m.t = move(m.t);
  for (const s of plan._steps ?? []) s.t = move(s.t);
  first.push(f);
  return { first, drift: f / fps - t };
}
