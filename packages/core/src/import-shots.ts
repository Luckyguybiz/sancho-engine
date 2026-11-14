// Import of the old engine's SHOTS.json (tools/shots) into an Episode. Pure: the caller reads the files (plan and voice
// map) and passes the parsed JSON; paths inside stay as written (relative to the plan's folder).
import type { Episode, CastEntry, ShotSpec, Word } from '@sancho/schema';
import { clone } from './resolve.ts';

export interface ShotsJson {
  voice_map: string; voice?: string; sfx_cues?: string; music?: string;
  start?: number; end: number; fps?: number; lead?: number; light?: string | null; accent?: string;
  hide_models?: string[]; warehouse?: boolean; wh_light?: string; lut?: string; grade?: Record<string, unknown> | null;
  actors: Record<string, CastEntry>; shots: ShotSpec[]; rules?: boolean; _doc?: string; title?: string;
  [k: string]: unknown;
}

export function importShots(plan: ShotsJson, words: Word[], id: string, sourcePath?: string): Episode {
  const cast = clone(plan.actors);
  for (const a of Object.values(cast)) {
    // scale variants inherit role and tag from the actor they stand for (shots.py load)
    if (a.variant_of) {
      const base = cast[a.variant_of];
      if (!base) throw new Error(`actor variant of unknown actor ${a.variant_of}`);
      if (a.role === undefined) a.role = base.role;
      if (a.outfit === undefined && base.outfit !== undefined) a.outfit = base.outfit; // the same model, scaled
      if (a.tag === undefined) a.tag = base.tag ?? null;
    }
  }
  return {
    schema: 'sancho-episode/1', id, title: plan.title, fps: plan.fps ?? 30, start: plan.start ?? 0, end: plan.end, lead: plan.lead ?? 0.06,
    accent: plan.accent, light: plan.light === undefined ? 'day-clear' : plan.light, warehouse: !!plan.warehouse, whLight: plan.wh_light,
    lut: plan.lut, grade: plan.grade, hide: plan.hide_models ?? [],
    audio: { voice: plan.voice, voiceMap: plan.voice_map, sfxCues: plan.sfx_cues, music: plan.music },
    words, cast, shots: clone(plan.shots), rules: plan.rules, hookCheck: plan.hook_check as boolean | undefined, source: { format: 'shots-json', path: sourcePath },
  };
}
