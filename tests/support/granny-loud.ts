// The granny-loud script (81 shots after the autoplan) as an episode context for the solver's tests and its time check.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { autoplan, estimateWords, importShots, resolveEpisode, type Rules, type ScriptJson, type ShotsJson, type ZoneInfo, type RigMetrics, type PoseLibrary, type EvalContext } from '@sancho/core';
import type { FrameRules } from '@sancho/gates';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p: string) => JSON.parse(fs.readFileSync(path.join(REPO, p), 'utf8'));
const script: ScriptJson = read('tests/regressions/fixtures/granny-loud-script.json');
const zones: Record<string, ZoneInfo> = read('packages/backends/studio/data/zones-hub-v003.json');
const R = read('packages/gates/test/fixtures/full-70s-frame-check.json').rules as Rules;
const poses: PoseLibrary = read('packages/core/test/fixtures/lib/poses-2026-11-13.json');
const rigs: Record<string, RigMetrics> = read('packages/backends/studio/data/rigs-hub-v003.json').actors;

export const F = R.frame as unknown as FrameRules;

/** a fresh context: the autoplan of the script (edited by the caller, as a director edits a plan), resolved, nothing solved */
export function grannyLoud(edit?: (plan: ShotsJson) => void): EvalContext {
  const words = estimateWords(script);
  const plan = autoplan(script, words, zones);
  edit?.(plan as ShotsJson);
  const ep = importShots(plan, words, 'scripts/granny-loud');
  const f = R.frame as unknown as Record<string, never> & { safe: { top: number; right: number; left: number } };
  return { episode: ep, resolved: resolveEpisode(ep, R), poses, rigs, frame: { top: f.safe.top, right: f.safe.right, left: f.safe.left, head_target: f.head_target, hero_target: f.hero_target, head_min: f.head_min_auto ?? f.head_min, caption_band: f.caption_band } };
}
