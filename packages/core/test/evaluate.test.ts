// evaluate() against Roblox Studio: frames of the v18 hook (plan probe-15s@v7, shot 4 "Pay it", Rick) dumped from
// Studio after ShotRig.frame(t) (export_scene.py): camera, body parts of the actor, the price tag, cash parts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importShots, resolveEpisode, evaluate, studioCamera, type Rules, type ShotsJson, type RigMetrics, type PoseLibrary } from '../src/index.ts';
import type { Word, CFrame } from '@sancho/schema';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FX = path.join(HERE, 'fixtures');
const read = (p: string) => JSON.parse(fs.readFileSync(p, 'utf8'));
const plan = read(path.join(FX, 'price-argon-009--probe-15s-v7.json'));
const poses: PoseLibrary = read(path.join(FX, 'lib', 'poses-2026-11-13.json'));
const rigs: Record<string, RigMetrics> = read(path.join(HERE, '../../backends/studio/data/rigs-hub-v003.json')).actors;
const words: Word[] = plan.words.map((w: Word, i: number) => ({ i, word: w.word, start: w.start, end: w.end }));
const ep = importShots(plan.plan as ShotsJson, words, 'price-argon-009/probe-15s@v7');
const R = plan.rules as Rules;
const resolved = resolveEpisode(ep, R);
const F = R.frame;
const ctx = { episode: ep, resolved, poses, rigs, frame: { top: F.safe.top, head_target: F.head_target, hero_target: F.hero_target, head_min: F.head_min_auto ?? F.head_min }, compat: true };

const maxDiff = (a: readonly number[], b: readonly number[]) => Math.max(...a.map((x, i) => Math.abs(x - b[i])));

for (const f of fs.readdirSync(path.join(FX, 'studio')).filter((x) => x.endsWith('.json'))) {
  const d = read(path.join(FX, 'studio', f));
  test(`evaluate matches Studio at ${d.t} s`, () => {
    const st = evaluate(ctx, d.t);
    assert.equal(st.shot, String(d.shot), 'shot index');
    const cam = studioCamera(st, d.camera.vp);
    assert.ok(maxDiff(cam.cf, d.camera.cf) < 2e-3, `camera ${JSON.stringify(cam.cf)} vs ${JSON.stringify(d.camera.cf)}`);
    assert.ok(Math.abs(cam.fieldOfView - d.camera.fov) < 1e-3, `fov ${cam.fieldOfView} vs ${d.camera.fov}`);
    const lund = st.actors.find((a) => a.id === 'Lund');
    assert.ok(lund && lund.visible && lund.parts);
    for (const p of d.parts.filter((x: { path: string }) => x.path.startsWith('Workspace.ShotActors.Lund.') && x.path.split('.').length === 4)) {
      const name = p.path.split('.')[3] as keyof NonNullable<typeof lund.parts>;
      const ours = lund.parts![name] as CFrame | undefined;
      if (!ours) continue;
      assert.ok(maxDiff(ours, p.cf) < 2e-3, `${name}: ${JSON.stringify(ours)} vs ${JSON.stringify(p.cf)}`);
    }
    const tag = d.parts.find((x: { path: string }) => x.path === 'Workspace.ShotFX.Tag_Lund');
    const lt = st.labels.find((l) => l.id === 'Tag_Lund');
    assert.ok(tag && lt, 'tag present in both');
    assert.ok(maxDiff(lt!.cf, tag.cf) < 2e-3, `tag ${JSON.stringify(lt!.cf)} vs ${JSON.stringify(tag.cf)}`);
    assert.ok(maxDiff(lt!.size, tag.size) < 1e-4, 'tag size');
    const cash = d.parts.filter((x: { path: string }) => x.path === 'Workspace.ShotFX.Cash');
    const ourCash = st.fx.filter((x) => x.kind === 'money').flatMap((x) => x.instances ?? []);
    assert.equal(ourCash.length, cash.length, 'cash parts');
    for (let i = 0; i < cash.length; i++) assert.ok(maxDiff(ourCash[i].cf, cash[i].cf) < 2e-3, `cash ${i}`);
  });
}

test('evaluate is deterministic and pure', () => {
  const a = JSON.stringify(evaluate(ctx, 2.7));
  const b = JSON.stringify(evaluate(ctx, 2.7));
  assert.equal(a, b);
});
