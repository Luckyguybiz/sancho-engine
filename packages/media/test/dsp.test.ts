// Own DSP against known answers: FFT against a direct DFT, EBU R128 on the EBU test signal, true peak of an inter-sample
// peak, the limiter keeps the ceiling, the music loop, catalog sounds on their frame.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fft, fft2, hanning } from '../src/fft.ts';
import { integratedLoudness, truePeak } from '../src/loudness.ts';
import { limit, movingMin, movingAverage } from '../src/limiter.ts';
import { extendMusic, findLoop } from '../src/music.ts';
import { cueSample, placeSfx, readCues } from '../src/sfx.ts';
import { percentile, roundHalfEven } from '../src/stats.ts';
import { readWav, wavBytes } from '../src/audio.ts';

function dft(re: number[], im: number[]) {
  const n = re.length, R: number[] = [], I: number[] = [];
  for (let k = 0; k < n; k++) {
    let a = 0, b = 0;
    for (let t = 0; t < n; t++) { const w = (-2 * Math.PI * k * t) / n; a += re[t] * Math.cos(w) - im[t] * Math.sin(w); b += re[t] * Math.sin(w) + im[t] * Math.cos(w); }
    R.push(a); I.push(b);
  }
  return [R, I];
}

test('fft of lengths 1..130 and 400, 192, 108 matches the direct DFT and inverts', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
  for (const n of [...Array.from({ length: 130 }, (_, i) => i + 1), 400, 192, 108, 4096]) {
    const re = Array.from({ length: n }, rnd), im = Array.from({ length: n }, rnd);
    const a = Float64Array.from(re), b = Float64Array.from(im);
    fft(a, b);
    if (n <= 400) {
      const [R, I] = dft(re, im);
      for (let k = 0; k < n; k++) { assert.ok(Math.abs(a[k] - R[k]) < 1e-8 * n, `n ${n} k ${k}`); assert.ok(Math.abs(b[k] - I[k]) < 1e-8 * n); }
    }
    fft(a, b, true);
    for (let k = 0; k < n; k++) assert.ok(Math.abs(a[k] - re[k]) < 1e-9 && Math.abs(b[k] - im[k]) < 1e-9, `inverse n ${n}`);
  }
  const h = 6, w = 10, re = new Float64Array(h * w), im = new Float64Array(h * w);
  re[2 * w + 3] = 1;
  fft2(re, im, h, w); fft2(re, im, h, w, true);
  assert.ok(Math.abs(re[2 * w + 3] - 1) < 1e-12 && Math.abs(re[0]) < 1e-12);
  assert.ok(Math.abs(hanning(5)[2] - 1) < 1e-15 && hanning(5)[0] === 0);
});

const sine = (f: number, amp: number, s: number, rate = 48000, phase = 0) => Float32Array.from({ length: Math.round(s * rate) }, (_, i) => amp * Math.sin((2 * Math.PI * f * i) / rate + phase));

test('EBU Tech 3341: a 1 kHz stereo sine at -23 dBFS reads -23 LUFS; silence is -Infinity', () => {
  const x = sine(997, 10 ** (-23 / 20), 20);
  assert.ok(Math.abs(integratedLoudness({ rate: 48000, ch: [x, x] }) - -23) < 0.1);
  assert.equal(integratedLoudness({ rate: 48000, ch: [new Float32Array(48000 * 2)] }), -Infinity);
  // a quiet half below the relative gate does not pull the reading down
  const loud = sine(997, 10 ** (-20 / 20), 10), quiet = sine(997, 10 ** (-50 / 20), 10);
  const y = new Float32Array(loud.length + quiet.length); y.set(loud); y.set(quiet, loud.length);
  assert.ok(Math.abs(integratedLoudness({ rate: 48000, ch: [y, y] }) - -20) < 0.2);
});

test('true peak sees an inter-sample peak the sample peak misses (fs/4 sine at 45 degrees)', () => {
  const x = sine(12000, 1, 1, 48000, Math.PI / 4); // samples at +-0.707, true peak 1.0
  let sp = 0; for (const v of x) sp = Math.max(sp, Math.abs(v));
  assert.ok(Math.abs(20 * Math.log10(sp) - -3.01) < 0.05);
  assert.ok(Math.abs(truePeak({ rate: 48000, ch: [x] })) < 0.3, `true peak ${truePeak({ rate: 48000, ch: [x] })}`);
});

test('moving min and average, and the limiter keeps the true peak under its ceiling', () => {
  assert.deepEqual(Array.from(movingMin(Float64Array.from([5, 3, 4, 1, 6, 7]), 1)), [3, 3, 1, 1, 1, 6]);
  assert.deepEqual(Array.from(movingAverage(Float64Array.from([3, 3, 6, 0]), 1)), [3, 4, 3, 3]);
  const x = sine(440, 0.3, 2);
  for (let i = 30000; i < 30500; i++) x[i] *= 3; // a burst to 0.9
  const r = limit({ rate: 48000, ch: [x, x] }, { ceilingDb: -6 });
  assert.ok(truePeak(r.out) <= -6 + 0.05, `tp ${truePeak(r.out)}`);
  assert.ok(Math.abs(r.out.ch[0][10000] - x[10000]) < 1e-6, 'quiet parts untouched');
  assert.ok(r.minGainDb < -3);
});

test('C7: a looped track is found on the file and extended sample-exact to any length; other tracks repeat with a crossfade', () => {
  const rate = 1000, period = 700, start = 200;
  const one = Float32Array.from({ length: period }, (_, i) => Math.sin((2 * Math.PI * 7 * i) / period) * (1 + i / period));
  const x = new Float32Array(start + period * 8 + 500);
  for (let i = 0; i < x.length; i++) x[i] = i < start ? 0.1 : one[(i - start) % period];
  for (let i = x.length - 500; i < x.length; i++) x[i] *= (x.length - i) / 500; // fade out the loop must not reach
  const loop = findLoop({ rate, ch: [x, x] }, 0.69, 0.05, 2)!;
  assert.deepEqual(loop, { start, end: x.length - 499, period }); // the first faded sample still has factor 1
  const y = extendMusic({ rate, ch: [x] }, 10000, loop);
  assert.equal(y.ch[0].length, 10000);
  for (let i = start; i < 10000; i++) assert.equal(y.ch[0][i], one[(i - start) % period], `sample ${i}`);
  assert.equal(findLoop({ rate, ch: [Float32Array.from({ length: 5000 }, (_, i) => Math.sin(i * i))] }, 0.69, 0.05, 2), null);
  const z = extendMusic({ rate, ch: [Float32Array.from({ length: 300 }, () => 0.5)] }, 1000, null, { xfadeS: 0.05 });
  assert.equal(z.ch[0].length, 1000);
  assert.ok(Math.min(...z.ch[0]) > 0.45, 'no hole at the seams');
});

test('3.4: a cue starts on the first sample of the frame of its action', () => {
  assert.deepEqual(cueSample(1.05, 0, 30, 48000), { frame: 31, sample: 49600 });
  assert.deepEqual(cueSample(10.0, 2, 30, 48000), { frame: 240, sample: 384000 });
  const cues = readCues({ cues: [{ id: 'a', t: 0.5 }, { id: 'a', t: 99 }] });
  const r = placeSfx(48000, 48000, 30, 0, cues, () => Float32Array.from({ length: 480 }, () => 0.5));
  assert.equal(r.placed.length, 1);
  assert.equal(r.bed[0][24000], 0); // fade in starts at zero
  assert.ok(Math.abs(Math.max(...r.bed[0]) - 10 ** (-12 / 20)) < 1e-6);
  assert.throws(() => readCues({ cues: [{ t: 1 }] }));
});

test('numpy percentile and Python round', () => {
  assert.equal(percentile([1, 2, 3, 4], 70), 3.1);
  assert.equal(roundHalfEven(2.5), 2); assert.equal(roundHalfEven(3.5), 4); assert.equal(roundHalfEven(0.5), 0);
});

test('WAV round trip: 24 bit, 16 bit and float', () => {
  const x = Float32Array.from([0, 0.5, -0.5, 0.999, -1]);
  for (const f of ['pcm24', 'pcm16', 'f32'] as const) {
    const p = readWav(wavBytes({ rate: 48000, ch: [x, x] }, f));
    assert.equal(p.rate, 48000); assert.equal(p.ch.length, 2);
    for (let i = 0; i < x.length; i++) assert.ok(Math.abs(p.ch[1][i] - x[i]) < 1e-4, `${f} ${i}`);
  }
});

test('the flash of a location change: white over the picture before the grade, or the reference\'s magenta frame after it', async () => {
  const { encodeGraph, REFERENCE_FLASH } = await import('../src/finish.ts');
  const white = encodeGraph({ fps: 60, flashes: [1.5], lut: true, sharpen: 'none', overlayY: 1214 });
  assert.ok(white.indexOf('color=white@0.85') < white.indexOf('lut3d'), white);
  const ref = encodeGraph({ fps: 60, flashes: [1.5, 3], lut: true, sharpen: 'none', overlayY: 1214, flashStyle: 'reference' });
  assert.ok(ref.indexOf(`color=${REFERENCE_FLASH}`) > ref.indexOf('lut3d'), ref);
  assert.equal(ref.split(`color=${REFERENCE_FLASH}`).length - 1, 2);
  assert.ok(!ref.includes('white'));
  // one frame each: from the flash's time to just before the next frame
  assert.ok(ref.includes("between(t,1.500,1.516)"), ref);
});
