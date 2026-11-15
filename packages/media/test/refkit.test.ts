// B4: every refkit metric on clips with a known answer (synthetic frames: a camera pan of a known speed, a still
// stretch, a cut, an object moving on a still background, a one-frame punch-in, known colours), then the same through
// ffmpeg on an encoded clip.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MotionTrack, summarize, camJumps, detailContrast, saturation, lookOf, MW, MH, analyzeVideo, SceneTrack, summarizeScene, unzoom } from '../src/refkit.ts';
import { acceptChecks, sceneChecks } from '../src/accept.ts';
import { parseCube, gradeRgb } from '../src/lut.ts';
import { systemTools } from '../src/tools.ts';
import { cameraFrames } from '../src/synthetic.ts';

/** a smooth random texture (sum of a few sines) sampled at an offset: shifts are whole grid pixels */
function texture(seed: number, base = 128, amp = 20, grain = 24) {
  const k = Array.from({ length: 12 }, (_, i) => ({ fx: ((seed * 7 + i * 13) % 17) / 90 + 0.02, fy: ((seed * 11 + i * 5) % 19) / 90 + 0.02, ph: (seed + i) * 1.7 }));
  return (x: number, y: number) => {
    let v = 0;
    for (const q of k) v += Math.sin(x * q.fx + y * q.fy + q.ph);
    const h = Math.sin(x * 12.9898 + y * 78.233 + seed) * 43758.5453; // per-pixel grain, fixed to the scene
    return Math.max(0, Math.min(255, Math.round(base + amp * v + grain * (h - Math.floor(h) - 0.5))));
  };
}
function frame(tex: (x: number, y: number) => number, ox: number, oy: number, w = MW, h = MH): Uint8Array {
  const f = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) f[y * w + x] = tex(x + ox, y + oy);
  return f;
}
const look = (n: number) => ({ detail: Array(Math.ceil(n / 6)).fill(10), contrast: Array(Math.ceil(n / 6)).fill(20), sat: Array(Math.ceil(n / 6)).fill(40) });

test('a pan of 2 grid pixels a frame at 30 fps is 55.6 %/s of camera; no cuts, nothing frozen', () => {
  const t = texture(1), m = new MotionTrack();
  for (let i = 0; i < 60; i++) m.push(frame(t, 2 * i, 0));
  const a = summarize(m, 30, look(60));
  assert.equal(a.summary.shots, 1);
  assert.equal(a.summary.cuts_per_min, 0);
  assert.ok(Math.abs(a.summary.camera_speed - (2 / MW) * 100 * 30) < 1, `camera ${a.summary.camera_speed}`);
  assert.equal(a.summary.camera_moving_share, 1);
  assert.equal(a.summary.frozen_share, 0);
  assert.ok(a.summary.motion_mean < 0.5, `motion ${a.summary.motion_mean}`);
  assert.equal(a.shots[0].camera_dir, 'панорама влево'); // the picture moves left when the window slides right
  const j = camJumps(m, 30, 2);
  assert.equal(j.jumps, 0);
  assert.ok(Math.abs(j.smooth - 55.56) < 1);
});

test('a still picture is frozen from the tenth frame; a cut splits the shots; one punch-in frame is a jump, not camera', () => {
  const t = texture(2), u = texture(5, 200), m = new MotionTrack(); // a cut changes the brightness distribution
  for (let i = 0; i < 40; i++) m.push(frame(t, 0, 0));
  for (let i = 0; i < 20; i++) m.push(frame(u, 0, 0));
  const a = summarize(m, 30, look(60));
  assert.equal(a.summary.shots, 2);
  assert.deepEqual(a.curves.cuts, [40 / 30].map((x) => Number(x.toFixed(3))));
  assert.equal(a.summary.cuts_per_min, 30); // one cut in 2 s
  assert.ok(a.summary.frozen_share > 0.9, `frozen ${a.summary.frozen_share}`);
  const p = new MotionTrack();
  for (let i = 0; i < 30; i++) p.push(frame(t, i >= 15 ? 6 : 0, 0)); // a punch-in that holds
  const j = camJumps(p, 30, 1);
  assert.equal(j.jumps, 1);
  assert.equal(summarize(p, 30, look(30)).summary.camera_speed, 0, 'a lone jump is not camera speed (median of 5)');
});

test('an object moving on a still background is motion in the frame, not camera', () => {
  const t = texture(3, 128, 30), o = texture(8, 40, 30), m = new MotionTrack();
  for (let i = 0; i < 30; i++) {
    const f = frame(t, 0, 0);
    // a dark textured figure of 40 x 70 (a hero of a medium shot) walking 2 px a frame across a still set
    for (let y = 60; y < 130; y++) for (let x = 5 + 2 * i; x < 45 + 2 * i && x < MW; x++) f[y * MW + x] = o(x - 2 * i, y);
    m.push(f);
  }
  const a = summarize(m, 30, look(30));
  assert.ok(a.summary.camera_speed < 1, `camera ${a.summary.camera_speed}`);
  assert.ok(a.summary.motion_mean > 0.3, `motion ${a.summary.motion_mean}`);
  assert.equal(a.summary.frozen_share, 0);
});

test('detail, contrast and saturation of known pictures', () => {
  const half = new Uint8Array(216 * 384).map((_, i) => (i % 216 < 108 ? 0 : 255));
  const dc = detailContrast(half);
  assert.ok(Math.abs(dc.contrast - 127.5 / 2.55) < 1e-9); // std of half black, half white
  assert.ok(Math.abs(dc.detail - (383 / (215 * 383)) * 100) < 1e-9); // one edge column
  assert.equal(saturation(new Uint8Array(54 * 96 * 3).map((_, i) => (i % 3 === 0 ? 200 : 0))), 100);
  assert.equal(saturation(new Uint8Array(54 * 96 * 3).fill(90)), 0);
});

const tools = systemTools();
test('through ffmpeg: an encoded pan reads its speed and a cut', { skip: tools.has('ffmpeg') ? false : 'нет ffmpeg' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'refkit-'));
  try {
    const W = 216, H = 384, n = 60, t = texture(4), u = texture(9, 200);
    const raw = new Uint8Array(W * H * n);
    // 4 px a frame at 216 wide = 2 grid pixels at 108; a cut to another texture at frame 40
    for (let i = 0; i < n; i++) raw.set(frame(i < 40 ? t : u, i < 40 ? 4 * i : 0, 0, W, H), i * W * H);
    const file = path.join(dir, 'pan.mp4');
    tools.run('ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${W}x${H}`, '-r', '30', '-i', 'pipe:0', '-c:v', 'libx264', '-qp', '0', '-pix_fmt', 'yuv444p', file], { input: raw });
    const a = await analyzeVideo(tools, file);
    assert.equal(a.summary.fps, 30);
    assert.deepEqual(a.curves.cuts, [Number((40 / 30).toFixed(3))]);
    assert.ok(Math.abs(a.shots[0].camera_speed - 55.56) < 3, `camera ${a.shots[0].camera_speed}`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the look under a LUT: identity changes nothing, a desaturating LUT lowers saturation, contrast follows luma', () => {
  const small = [new Uint8Array(54 * 96 * 3).map((_, i) => (i % 3 === 0 ? 200 : 50))];
  const big = [new Uint8Array(216 * 384 * 3).map((_, i) => (Math.floor(i / 3) % 216 < 108 ? 30 : 220))];
  const id = parseCube('LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n');
  const grey = parseCube('LUT_3D_SIZE 2\n' + [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]].map(([r, g, b]) => { const y = 0.299 * r + 0.587 * g + 0.114 * b; return `${y} ${y} ${y}`; }).join('\n') + '\n');
  const a = lookOf(small, big), b = lookOf(small.map((f) => gradeRgb(id, f)), big.map((f) => gradeRgb(id, f)));
  assert.deepEqual(a, b);
  assert.equal(a.saturation, 75); // (200 - 50) / 200
  assert.ok(Math.abs(a.contrast - 95 / 2.55) < 0.1); // half 30, half 220: std 95
  assert.equal(lookOf(small.map((f) => gradeRgb(grey, f)), big).saturation, 0);
});

// scene motion with the camera taken out (coordinator, 14 Nov: frozen heroes under a drifting camera)
function zoomFrame(tex: (x: number, y: number) => number, z: number, ox = 0): Uint8Array {
  const f = new Uint8Array(MW * MH), cx = (MW - 1) / 2, cy = (MH - 1) / 2;
  for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) f[y * MW + x] = tex(cx + (x - cx) / z + ox, cy + (y - cy) / z);
  return f;
}

test('scene motion: a camera push-in and drift over a still set is still; a walking figure is motion; the camera alone is not', () => {
  const t = texture(11, 128, 30, 0);
  const push = new SceneTrack();
  for (let i = 0; i < 40; i++) push.push(zoomFrame(t, 1.0125 ** i, i * 0.5)); // a 1.25% zoom and half a grid pixel of drift a frame
  const a = summarizeScene(push, 30);
  assert.equal(a.summary.shots, 1);
  assert.ok(a.summary.scene_median < 0.35, `push-in scene ${a.summary.scene_median}`);
  assert.ok(a.summary.still_share > 0.8, `still ${a.summary.still_share}`);
  assert.ok(a.summary.raw_median_levels > 1, `uncompensated difference ${a.summary.raw_median_levels}`); // the camera alone moves the picture
  const walk = new SceneTrack(), o = texture(8, 40, 30);
  for (let i = 0; i < 40; i++) {
    const f = zoomFrame(t, 1.0125 ** i);
    for (let y = 70; y < 110; y++) for (let x = 10 + 2 * i; x < 34 + 2 * i && x < MW; x++) f[y * MW + x] = o(x - 2 * i, y);
    walk.push(f);
  }
  const b = summarizeScene(walk, 30);
  assert.ok(b.summary.scene_median > 0.5, `walk scene ${b.summary.scene_median}`);
  assert.ok(b.summary.still_share < 0.2);
});

test('the longest still stretch per shot in seconds, the hook pace in the first 10 s', () => {
  const t = texture(12, 128, 30), u = texture(13, 200, 30);
  const tr = new SceneTrack();
  // shot 1: 45 still frames then a figure moves for 15; shot 2 (a cut to a brighter set): 30 still frames
  for (let i = 0; i < 60; i++) { const f = frame(t, 0, 0); if (i >= 45) for (let y = 70; y < 110; y++) for (let x = 10 + 3 * i - 135; x < 40 + 3 * i - 135; x++) if (x >= 0 && x < MW) f[y * MW + x] = 30; tr.push(f); }
  for (let i = 0; i < 30; i++) tr.push(frame(u, 0, 0));
  const r = summarizeScene(tr, 30);
  assert.equal(r.summary.shots, 2);
  assert.ok(Math.abs(r.shots[0].longest_still_s - 44 / 30) < 0.05, `shot 1 longest ${r.shots[0].longest_still_s}`);
  assert.ok(Math.abs(r.shots[1].longest_still_s - 29 / 30) < 0.05);
  assert.equal(r.summary.hook_cuts_10s, 2);
  assert.equal(r.summary.still_shot_share, 1); // both shots still at least half the time
  // the pace: shots every 15 frames for 12 s at 30 fps give 20 shots in the first 10 s
  const pace = new SceneTrack(), cuts: number[] = [];
  pace.frames = Array.from({ length: 360 }, () => ({ scene: 1, raw: 0.01, dx: 0, dy: 0, s: 1 }));
  for (let i = 0; i < 360; i += 15) cuts.push(i);
  assert.equal(summarizeScene(pace, 30, { cuts }).summary.hook_cuts_10s, 20);
  // the plan's own shots: probe-own-v1 at 60 fps (picture.shots.json), 6 begin in the first 10 s; the video shows 10
  // cuts there because the director's punch-ins at 1.0, 2.2, 4.47 and 6.33 s are cuts to the eye and to refkit
  const plan = [0, 78, 176, 293, 400, 520, 636, 745, 823, 909, 971, 1038];
  const p60 = new SceneTrack();
  p60.frames = Array.from({ length: 1128 }, () => ({ scene: 1, raw: 0.01, dx: 0, dy: 0, s: 1 }));
  assert.equal(summarizeScene(p60, 60, { cuts: plan, planShots: plan }).summary.hook_plan_shots_10s, 6);
  assert.deepEqual(Array.from(unzoom(new Uint8Array(MW * MH).fill(7), 1.05)).every((v) => v === 7), true);
});

// Known answers of the corridors of 1.2, measured on 15 Nov by the current measurer (the drafts and the reference
// table: Gneef IbGoMtWk6-0, first 18.8 s). The reference's numbers are given here, so the test does not move with
// the table; the corridors are the table's.
const GNEEF_HOOK = { camera_smooth: 26.08, jumps_per_min: 70.2, cuts_per_min: 63.8, frozen_share: 0.08, motion_mean: 0.98, saturation: 53.4, contrast: 18.4,
  scene_median: 0.63, scene_p90: 5.22, still_share: 0.41, longest_still_s: 2.7, still_shot_share: 0.21, hook_cuts_10s: 12 };
const scene = (x: Record<string, number>) => ({ fps: 30, dur: 18.8, zone: [0.14, 0.62] as [number, number], still_thr: 0.35, raw_median_levels: 0, shots: 16, shot_len_median: 1.2, scene_median: x.scene_median, scene_p90: x.scene_p90, still_share: x.still_share, longest_still_s: x.longest_still_s, still_shot_share: x.still_shot_share, hook_cuts_10s: x.hook_cuts_10s });
const failed = (x: { checks: { pass: boolean; severity?: string; key: string }[] }) => x.checks.filter((c) => !c.pass && c.severity !== 'warning').map((c) => c.key);
const warned = (x: { checks: { severity?: string; key: string }[] }) => x.checks.filter((c) => c.severity === 'warning').map((c) => c.key);

test('B5: the corridors of 1.2 on numbers: granny-loud 1-12 v11 against the start of Gneef; a plan before its render is judged on what it has', () => {
  const v11 = { camera_smooth: 18.56, jumps_per_min: 86.2, cuts_per_min: 60.6, frozen_share: 0.06, motion_mean: 0.9, saturation: 63.9, contrast: 18.4 };
  // the camera at 71% (its push-ins are missing: zoom 1.8 %/s against 8.3) and the colour of the start at 120%; jumps 123%, cuts 95%
  assert.deepEqual(failed(acceptChecks(GNEEF_HOOK, v11, { loudness: -15.1 })), ['camera_smooth', 'saturation']);
  assert.deepEqual(failed(acceptChecks(GNEEF_HOOK, { ...v11, camera_smooth: 22, saturation: 58 })), []);
  // v10: 99 jumps a minute, 141% of the reference
  assert.ok(failed(acceptChecks(GNEEF_HOOK, { ...v11, jumps_per_min: 98.9 })).includes('jumps_per_min'));
  // before a render: camera, jumps and cuts only
  const plan = acceptChecks(GNEEF_HOOK, { camera_smooth: 3.2, jumps_per_min: 3.2, cuts_per_min: 35.1 });
  assert.deepEqual(plan.checks.map((c) => [c.key, c.pass]), [['camera_smooth', false], ['jumps_per_min', false], ['cuts_per_min', false]]);
});

test('scene corridors on both sides (B5): the frozen probe fails, the swaying Studio draft fails, the flickering v3 fails, Gneef passes, v11 holds no hero still for long', () => {
  // probe-own-v1, own render: heroes almost frozen under a slow camera (the coordinator rejected it)
  const probe = sceneChecks(scene({ scene_median: 0.29, scene_p90: 1.23, still_share: 0.56, longest_still_s: 1.07, still_shot_share: 0.58, hook_cuts_10s: 6 }), GNEEF_HOOK);
  assert.deepEqual(failed(probe), ['scene_median', 'scene_p90', 'still_shot_share']);
  assert.deepEqual(warned(probe), ['hook_cuts_ref']);
  // granny-loud draft 1 from Studio: heroes sway the whole time
  assert.deepEqual(failed(sceneChecks(scene({ scene_median: 1.17, scene_p90: 6.92, still_share: 0.3, longest_still_s: 1.4, still_shot_share: 0.23, hook_cuts_10s: 7 }), GNEEF_HOOK)), ['scene_median']);
  // director 1-12 v3: heroes grow and shout all the time, never still
  assert.deepEqual(failed(sceneChecks(scene({ scene_median: 1.4, scene_p90: 6.75, still_share: 0.01, longest_still_s: 0.03, still_shot_share: 0, hook_cuts_10s: 14 }), GNEEF_HOOK)), ['scene_median', 'still_share', 'longest_still_s']);
  // Gneef itself
  const g = sceneChecks(scene(GNEEF_HOOK), GNEEF_HOOK);
  assert.equal(g.pass, true); assert.deepEqual(warned(g), []);
  // v11: in the corridors but for the longest still hero (0.67 s; the reference holds one 2.7 s, its peers 1.2)
  assert.deepEqual(failed(sceneChecks(scene({ scene_median: 0.7, scene_p90: 4.58, still_share: 0.27, longest_still_s: 0.67, still_shot_share: 0.2, hook_cuts_10s: 14 }), GNEEF_HOOK)), ['longest_still_s']);
  // fewer than 5 in the first 10 s is a refusal, more than 120% of the reference too
  assert.ok(failed(sceneChecks(scene({ ...GNEEF_HOOK, hook_cuts_10s: 4 }), GNEEF_HOOK)).includes('hook_cuts_10s'));
  assert.ok(failed(sceneChecks(scene({ ...GNEEF_HOOK, hook_cuts_10s: 15 }), GNEEF_HOOK)).includes('hook_cuts_10s'));
});

// B4 again (coordinator 15 Nov): the camera of known speed on a sharp set. refkit took whole grid pixels a frame, so a pan
// of 2-10 %/s read 0 and one of 20-40 %/s read 27.8; a push-in read 0. Measured over a third of a second, to a fraction
// of a pixel, with the zoom, on lightly blurred frames.
function cameraClip(cam: { panPctPerS?: number; zoomPctPerS?: number }, seconds = 1.5, fps = 30) {
  // rendered at twice the grid and averaged down, as a decoder averages a 1080 wide frame down to refkit's 108
  const Z = 2, W = MW * Z, H = MH * Z, raw = cameraFrames(W, H, fps, seconds, cam), n = Math.round(fps * seconds), m = new MotionTrack(fps), sc = new SceneTrack(undefined, undefined, fps);
  for (let k = 0; k < n; k++) {
    const f = new Uint8Array(MW * MH), o = k * W * H;
    for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) { let v = 0; for (let j = 0; j < Z; j++) for (let i = 0; i < Z; i++) v += raw[o + (Z * y + j) * W + Z * x + i]; f[y * MW + x] = Math.round(v / (Z * Z)); }
    m.push(f); sc.push(f);
  }
  return { j: camJumps(m, fps, seconds), a: summarize(m, fps, look(n)), s: summarizeScene(sc, fps) };
}

test('B4: pans of 2, 10 and 40 %/s and push-ins of 5 and 15 %/s read their speed within 10%', () => {
  for (const v of [2, 10, 40]) {
    const r = cameraClip({ panPctPerS: v });
    assert.ok(Math.abs(r.j.smooth - v) <= 0.1 * v, `pan ${v}: smooth ${r.j.smooth}`);
    assert.ok(Math.abs(r.a.summary.camera_speed - v) <= 0.1 * v, `pan ${v}: camera ${r.a.summary.camera_speed}`);
    assert.equal(r.j.jumps, 0);
  }
  for (const z of [5, 15]) {
    const r = cameraClip({ zoomPctPerS: z });
    assert.ok(Math.abs(r.j.zoom - z) <= 0.1 * z, `push-in ${z}: zoom ${r.j.zoom}`);
    assert.ok(r.j.pan < 0.2 * z, `push-in ${z}: no pan ${r.j.pan}`);
  }
});

test('B4: a slow turn of 3 %/s is neither frozen nor 28 %/s; the camera alone is not the heroes moving', () => {
  const r = cameraClip({ panPctPerS: 3 });
  assert.ok(Math.abs(r.j.smooth - 3) < 0.3, `smooth ${r.j.smooth}`);
  assert.equal(r.a.summary.frozen_share, 0); // the camera moves
  assert.ok(r.s.summary.scene_median < 0.35 && r.s.summary.still_share > 0.8, `heroes ${r.s.summary.scene_median} still ${r.s.summary.still_share}`);
  for (const cam of [{ panPctPerS: 20 }, { zoomPctPerS: 15 }]) {
    const q = cameraClip(cam);
    assert.ok(q.s.summary.scene_median < 0.35, `${JSON.stringify(cam)}: heroes ${q.s.summary.scene_median}`);
  }
  const still = cameraClip({});
  assert.equal(still.a.summary.frozen_share, 1);
  assert.ok(still.j.smooth < 0.1);
});

test('B4: a camera shake of several pixels on a word is not a cut; a change of what is in the frame is', async () => {
  const { sharpSet } = await import('../src/synthetic.ts');
  // the cut goes to a brighter set (refkit's rule wants the brightness distribution to change, as it does at real cuts)
  const Z = 2, W = MW * Z, H = MH * Z, a = sharpSet(1, 0.4), b0 = sharpSet(2, 0.4), b = (x: number, y: number) => Math.min(255, b0(x, y) + 60);
  const grid = (set: (x: number, y: number) => number, ox: number, oy: number) => {
    const f = new Uint8Array(MW * MH);
    for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) { let v = 0; for (let j = 0; j < Z; j++) for (let i = 0; i < Z; i++) v += set(Z * x + i + Z * ox, Z * y + j + Z * oy); f[y * MW + x] = Math.round(v / (Z * Z)); }
    return f;
  };
  void W; void H;
  // a shake on a word: three frames thrown 6, 5 and 3 grid pixels about, then still; a cut to another set at frame 40
  const offs = (i: number): [number, number] => (i === 20 ? [6, -4] : i === 21 ? [-5, 3] : i === 22 ? [3, -2] : [0, 0]);
  const m = new MotionTrack(30), sc = new SceneTrack(undefined, undefined, 30);
  for (let i = 0; i < 55; i++) { const f = i < 40 ? grid(a, ...offs(i)) : grid(b, 0, 0); m.push(f); sc.push(f); }
  const r = summarize(m, 30, look(55));
  assert.deepEqual(r.curves.cuts, [Number((40 / 30).toFixed(3))], `cuts ${r.curves.cuts}`);
  assert.equal(r.summary.shots, 2);
  assert.equal(summarizeScene(sc, 30).summary.shots, 2);
  assert.ok(camJumps(m, 30, 55 / 30).jumps >= 1, 'the shake is a jump of the camera');
});

test('B4: a jolt on a word (the camera pushes and shakes, a hero jumps, eight frames in a row) is not a cut; the cut after it is', async () => {
  const { sharpSet } = await import('../src/synthetic.ts');
  const Z = 2, a = sharpSet(1, 0.4), b0 = sharpSet(2, 0.4), b = (x: number, y: number) => Math.min(255, b0(x, y) + 60), hero = texture(8, 40, 30);
  const grid = (set: (x: number, y: number) => number, ox: number, oy: number, z: number) => {
    const f = new Uint8Array(MW * MH), cx = MW / 2, cy = MH / 2;
    for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) { let v = 0; for (let j = 0; j < Z; j++) for (let i = 0; i < Z; i++) v += set(Z * (cx + (x - cx) / z + ox) + i, Z * (cy + (y - cy) / z + oy) + j); f[y * MW + x] = Math.round(v / (Z * Z)); }
    return f;
  };
  // frames 20-27: the camera pushes 3% a frame and shakes 3-5 pixels while a hero of 40 x 70 jumps 8 pixels a frame
  const shake = [[4, -3], [-3, 4], [5, 2], [-4, -3], [3, 3], [-2, -4], [4, 1], [-3, 2]];
  const m = new MotionTrack(30), sc = new SceneTrack(undefined, undefined, 30);
  let z = 1;
  for (let i = 0; i < 55; i++) {
    const k = i - 20, jolt = k >= 0 && k < 8;
    if (jolt) z *= 1.03;
    const f = i < 40 ? grid(a, jolt ? shake[k][0] : 0, jolt ? shake[k][1] : 0, z) : grid(b, 0, 0, 1);
    if (i < 40) { const hy = 60 - (jolt ? 8 * (k % 2 === 0 ? k : 8 - k) : 0); for (let y = Math.max(0, hy); y < hy + 70; y++) for (let x = 30; x < 70; x++) f[y * MW + x] = hero(x, y - hy); }
    m.push(f); sc.push(f);
  }
  const r = summarize(m, 30, look(55));
  assert.deepEqual(r.curves.cuts, [Number((40 / 30).toFixed(3))], `cuts ${r.curves.cuts}`);
  assert.equal(summarizeScene(sc, 30).summary.shots, 2);
});

test('B4: a cut with a flash frame is one cut; a cut that goes straight into a shake is one cut (Gneef cuts with a magenta frame)', async () => {
  const { sharpSet } = await import('../src/synthetic.ts');
  const Z = 2, a = sharpSet(1, 0.4), b0 = sharpSet(2, 0.4), b = (x: number, y: number) => Math.min(255, b0(x, y) + 60), c0 = sharpSet(3, 0.4), c = (x: number, y: number) => Math.max(0, c0(x, y) - 50);
  const grid = (set: (x: number, y: number) => number, ox: number, oy: number) => {
    const f = new Uint8Array(MW * MH);
    for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) { let v = 0; for (let j = 0; j < Z; j++) for (let i = 0; i < Z; i++) v += set(Z * (x + ox) + i, Z * (y + oy) + j); f[y * MW + x] = Math.round(v / (Z * Z)); }
    return f;
  };
  const shake = [[5, -3], [-4, 4], [3, 2], [-2, -3]];
  const m = new MotionTrack(30);
  for (let i = 0; i < 70; i++) {
    if (i < 20) m.push(grid(a, 0, 0));
    else if (i === 20) m.push(new Uint8Array(MW * MH).fill(215)); // the flash
    else if (i < 45) m.push(grid(b, 0, 0));
    else { const k = i - 46, s = k >= 0 && k < 4 ? shake[k] : [0, 0]; m.push(grid(c, s[0], s[1])); } // the cut at 45, the shake right after it
  }
  const r = summarize(m, 30, look(70));
  assert.deepEqual(r.curves.cuts, [Number((20 / 30).toFixed(3)), 1.5], `cuts ${r.curves.cuts}`);
});
