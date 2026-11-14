// Fast Fourier transform of any length (mixed radix 2, 3, 4, 5, others by a direct butterfly), complex in place, plus the
// real helpers the measurements use. Plans are cached per length. Pure and deterministic.

interface Plan { n: number; factors: number[]; cos: Float64Array; sin: Float64Array; oRe: Float64Array; oIm: Float64Array; tr: Float64Array; ti: Float64Array }
const plans = new Map<number, Plan>();

function factorize(n: number): number[] {
  const f: number[] = [];
  let m = n;
  for (const p of [4, 2, 3, 5]) while (m % p === 0) { f.push(p); m /= p; }
  for (let p = 7; m > 1; p += 2) while (m % p === 0) { f.push(p); m /= p; }
  return f;
}

function plan(n: number): Plan {
  let p = plans.get(n);
  if (!p) {
    const cos = new Float64Array(n), sin = new Float64Array(n);
    for (let k = 0; k < n; k++) { const a = (-2 * Math.PI * k) / n; cos[k] = Math.cos(a); sin[k] = Math.sin(a); }
    const factors = factorize(n), mx = Math.max(2, ...factors);
    p = { n, factors, cos, sin, oRe: new Float64Array(n), oIm: new Float64Array(n), tr: new Float64Array(mx), ti: new Float64Array(mx) };
    plans.set(n, p);
  }
  return p;
}

/**
 * In-place complex FFT. `inverse` uses the positive exponent and divides by n (numpy ifft convention).
 */
export function fft(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length;
  if (n <= 1) return;
  const P = plan(n);
  const oRe = P.oRe, oIm = P.oIm; // scratch of the plan: fft is not re-entrant for one length
  const sgn = inverse ? -1 : 1;
  rec(re, im, 0, 1, oRe, oIm, 0, n, 0, P, sgn);
  if (inverse) { for (let i = 0; i < n; i++) { re[i] = oRe[i] / n; im[i] = oIm[i] / n; } }
  else { re.set(oRe); im.set(oIm); }
}

function rec(iRe: Float64Array, iIm: Float64Array, iOff: number, stride: number, oRe: Float64Array, oIm: Float64Array, oOff: number,
  n: number, fi: number, P: Plan, sgn: number): void {
  if (n === 1) { oRe[oOff] = iRe[iOff]; oIm[oOff] = iIm[iOff]; return; }
  const p = P.factors[fi];
  const m = n / p;
  for (let q = 0; q < p; q++) rec(iRe, iIm, iOff + q * stride, stride * p, oRe, oIm, oOff + q * m, m, fi + 1, P, sgn);
  const N = P.n, step = N / n; // twiddle W_n^e = W_N^(e*step)
  const C = P.cos, S = P.sin;
  if (p === 2) {
    for (let k = 0; k < m; k++) {
      const e = (k * step) % N;
      const wr = C[e], wi = sgn * S[e];
      const a = oOff + k, b = a + m;
      const br = oRe[b] * wr - oIm[b] * wi, bi = oRe[b] * wi + oIm[b] * wr;
      const ar = oRe[a], ai = oIm[a];
      oRe[a] = ar + br; oIm[a] = ai + bi; oRe[b] = ar - br; oIm[b] = ai - bi;
    }
    return;
  }
  if (p === 4) {
    for (let k = 0; k < m; k++) {
      const i0 = oOff + k, i1 = i0 + m, i2 = i1 + m, i3 = i2 + m;
      const e1 = (k * step) % N, e2 = (2 * k * step) % N, e3 = (3 * k * step) % N;
      const r0 = oRe[i0], j0 = oIm[i0];
      const r1 = oRe[i1] * C[e1] - oIm[i1] * sgn * S[e1], j1 = oRe[i1] * sgn * S[e1] + oIm[i1] * C[e1];
      const r2 = oRe[i2] * C[e2] - oIm[i2] * sgn * S[e2], j2 = oRe[i2] * sgn * S[e2] + oIm[i2] * C[e2];
      const r3 = oRe[i3] * C[e3] - oIm[i3] * sgn * S[e3], j3 = oRe[i3] * sgn * S[e3] + oIm[i3] * C[e3];
      const t0r = r0 + r2, t0i = j0 + j2, t1r = r0 - r2, t1i = j0 - j2;
      const t2r = r1 + r3, t2i = j1 + j3, t3r = r1 - r3, t3i = j1 - j3;
      // multiply t3 by -i (forward) or +i (inverse)
      const ur = sgn * t3i, ui = -sgn * t3r;
      oRe[i0] = t0r + t2r; oIm[i0] = t0i + t2i;
      oRe[i2] = t0r - t2r; oIm[i2] = t0i - t2i;
      oRe[i1] = t1r + ur; oIm[i1] = t1i + ui;
      oRe[i3] = t1r - ur; oIm[i3] = t1i - ui;
    }
    return;
  }
  // generic radix p: X[k + j m] = sum_q W_n^{q (k + j m)} Y_q[k]
  const tr = P.tr, ti = P.ti;
  for (let k = 0; k < m; k++) {
    for (let q = 0; q < p; q++) { tr[q] = oRe[oOff + q * m + k]; ti[q] = oIm[oOff + q * m + k]; }
    for (let j = 0; j < p; j++) {
      let sr = 0, si = 0;
      const base = k + j * m;
      for (let q = 0; q < p; q++) {
        const e = (q * base * step) % N;
        const wr = C[e], wi = sgn * S[e];
        sr += tr[q] * wr - ti[q] * wi; si += tr[q] * wi + ti[q] * wr;
      }
      oRe[oOff + base] = sr; oIm[oOff + base] = si;
    }
  }
}

/** numpy.hanning(n): the symmetric Hann window */
export function hanning(n: number): Float64Array {
  const w = new Float64Array(n);
  if (n === 1) { w[0] = 1; return w; }
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
  return w;
}

/** power spectrum |rfft(x)|^2 of a real frame, n/2+1 bins */
export function powerSpectrum(frame: Float64Array): Float64Array {
  const n = frame.length;
  const re = Float64Array.from(frame), im = new Float64Array(n);
  fft(re, im);
  const out = new Float64Array((n >> 1) + 1);
  for (let k = 0; k < out.length; k++) out[k] = re[k] * re[k] + im[k] * im[k];
  return out;
}

/** 2D FFT of a row-major h x w complex array, in place */
export function fft2(re: Float64Array, im: Float64Array, h: number, w: number, inverse = false): void {
  const rr = new Float64Array(w), ri = new Float64Array(w);
  for (let y = 0; y < h; y++) {
    const o = y * w;
    for (let x = 0; x < w; x++) { rr[x] = re[o + x]; ri[x] = im[o + x]; }
    fft(rr, ri, inverse);
    for (let x = 0; x < w; x++) { re[o + x] = rr[x]; im[o + x] = ri[x]; }
  }
  const cr = new Float64Array(h), ci = new Float64Array(h);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) { cr[y] = re[y * w + x]; ci[y] = im[y * w + x]; }
    fft(cr, ci, inverse);
    for (let y = 0; y < h; y++) { re[y * w + x] = cr[y]; im[y * w + x] = ci[y]; }
  }
}
