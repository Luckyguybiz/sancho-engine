// One music track for the whole video, from the first frame, never cut short (C7). A looped track (numbers-temporex-
// loop18 is the source looped on beats) is extended at its own sample rate by stepping back whole periods inside the
// span where the file repeats itself sample for sample, so the seam is the file's own; the loop is found on the file,
// not trusted from notes (the catalog says 2.316-18.611 s, the file repeats every 714646 samples at 44.1 kHz from 2.406 s
// because of its 90 ms crossfades). Any other track repeats whole with an equal-power crossfade.
import type { Pcm } from './audio.ts';

export interface Loop { start: number; end: number; period: number } // samples: x[i] == x[i + period] for start <= i < end - period

/**
 * The exact loop of a track near `guessS` seconds (searched within +-searchS): the period where a 0.1 s window repeats
 * sample for sample, then the whole span where it holds. Null when the track does not repeat exactly.
 */
export function findLoop(p: Pcm, guessS: number, searchS = 0.5, probeS = 30): Loop | null {
  const x = p.ch[0], R = p.rate;
  const a = Math.min(Math.round(probeS * R), Math.floor(x.length / 3));
  const win = Math.round(0.1 * R);
  const lo = Math.max(1, Math.round((guessS - searchS) * R)), hi = Math.round((guessS + searchS) * R);
  let period = 0;
  for (let L = lo; L <= hi && a + L + win <= x.length; L++) {
    let ok = true;
    for (let i = 0; i < win; i++) if (x[a + i] !== x[a + L + i]) { ok = false; break; }
    if (ok) { period = L; break; }
  }
  if (!period) return null;
  const same = (i: number) => p.ch.every((c) => c[i] === c[i + period]);
  let s = a; while (s > 0 && same(s - 1)) s--;
  let e = a; while (e + period < x.length && same(e)) e++;
  return { start: s, end: e + period, period };
}

/** n samples of music at the track's own rate */
export function extendMusic(m: Pcm, n: number, loop: Loop | null, o: { xfadeS?: number } = {}): Pcm {
  const len = m.ch[0].length;
  const limit = loop ? loop.end : len;
  if (n <= limit) return { rate: m.rate, ch: m.ch.map((c) => c.slice(0, n)) };
  if (loop) {
    if (loop.end - loop.start < 2 * loop.period) throw new Error('музыка: петля короче двух периодов');
    const ch = m.ch.map((c) => {
      const y = new Float32Array(n);
      y.set(c.subarray(0, loop.end));
      for (let i = loop.end; i < n; i++) y[i] = c[i - Math.ceil((i - loop.end + 1) / loop.period) * loop.period];
      return y;
    });
    return { rate: m.rate, ch };
  }
  const xf = Math.min(Math.round((o.xfadeS ?? 1) * m.rate), len >> 1);
  const ch = m.ch.map((c) => {
    const y = new Float32Array(n);
    for (let pos = 0; pos < n; pos += len - xf) {
      for (let i = 0; i < len && pos + i < n; i++) {
        let v = c[i];
        if (pos > 0 && i < xf) { const t = i / xf; v = v * Math.sqrt(t) + c[len - xf + i] * Math.sqrt(1 - t); }
        y[pos + i] = v;
      }
    }
    return y;
  });
  return { rate: m.rate, ch };
}
