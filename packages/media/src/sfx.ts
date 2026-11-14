// Catalog sounds on the frame of their action (3.4): each cue names a catalog id and a time; the sound starts on the frame
// that contains the time (frame grid of the video), peak at -12 dBFS plus gain_db, a 3 ms fade in, an optional cut at
// max_s with an 80 ms fade out (as finish/audio/master.py place_sfx).

export interface SfxCue { id: string; t: number; gain_db?: number; max_s?: number }

export interface PlacedSfx { id: string; t: number; frame: number }

/** cues from a sfx-cues.json document ({cues: [...]} or a bare list) */
export function readCues(doc: unknown): SfxCue[] {
  const list = Array.isArray(doc) ? doc : (doc as { cues?: unknown[] })?.cues;
  if (!Array.isArray(list)) throw new Error('sfx-cues: нет списка cues');
  return list.map((c, k) => {
    const x = c as Record<string, unknown>;
    if (typeof x.id !== 'string' || typeof x.t !== 'number') throw new Error(`sfx-cues: метка ${k} без id или t`);
    return { id: x.id, t: x.t, gain_db: typeof x.gain_db === 'number' ? x.gain_db : undefined, max_s: typeof x.max_s === 'number' ? x.max_s : undefined };
  });
}

/** the sample a cue starts at: the first sample of its frame, relative to the clip start */
export function cueSample(t: number, start: number, fps: number, rate: number): { frame: number; sample: number } {
  const frame = Math.floor((t - start) * fps + 1e-6);
  return { frame, sample: Math.round((frame / fps) * rate) };
}

/** prepare one sound: cut, normalise to its peak, fades */
export function shapeSfx(x: Float32Array, rate: number, cue: SfxCue): Float32Array {
  let s = Float32Array.from(x);
  if (cue.max_s) {
    s = s.slice(0, Math.round(cue.max_s * rate));
    const f = Math.min(Math.round(0.08 * rate), s.length);
    for (let i = 0; i < f; i++) s[s.length - f + i] *= 1 - (f > 1 ? i / (f - 1) : 1);
  }
  let pk = 0;
  for (let i = 0; i < s.length; i++) pk = Math.max(pk, Math.abs(s[i]));
  const g = 10 ** ((-12 + (cue.gain_db ?? 0)) / 20) / (pk || 1);
  for (let i = 0; i < s.length; i++) s[i] *= g;
  const f = Math.min(Math.round(0.003 * rate), s.length);
  for (let i = 0; i < f; i++) s[i] *= f > 1 ? i / (f - 1) : 0;
  return s;
}

/** add shaped sounds into a stereo bed of n samples; sounds outside the clip are skipped */
export function placeSfx(n: number, rate: number, fps: number, start: number, cues: SfxCue[], load: (id: string) => Float32Array): { bed: Float32Array[]; placed: PlacedSfx[] } {
  const L = new Float32Array(n), R = new Float32Array(n);
  const placed: PlacedSfx[] = [];
  for (const c of cues) {
    const s = shapeSfx(load(c.id), rate, c);
    const { frame, sample: a } = cueSample(c.t, start, fps, rate);
    if (a + s.length <= 0 || a >= n) continue;
    for (let i = Math.max(0, -a); i < s.length && a + i < n; i++) { L[a + i] += s[i]; R[a + i] += s[i]; }
    placed.push({ id: c.id, t: c.t, frame });
  }
  return { bed: [L, R], placed };
}
