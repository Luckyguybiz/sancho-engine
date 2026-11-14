// The engine's own rules over the shot rules of the project (orchestration/.../shots/rules.json, shared with shots.py):
// what the new engine does differently from the old one, in code and with the code's version.
import type { Rules } from '@sancho/core';

export const ENGINE_RULES = {
  camera: {
    // B13 (coordinator, 14 Nov): the motion layer over any base camera, the director's explicit cameras too
    over_explicit: true,
    // the whip on a place change (a short turn of the lens into the new place, as Gneef cuts between places)
    place_whip: { deg: 14, dur: 0.18, dirs: ['left', 'right'] },
  },
} as const;

/** the project's rules with the engine's own on top */
export function withEngineRules(R: Rules): Rules {
  return { ...R, camera: { ...R.camera, ...ENGINE_RULES.camera, place_whip: { ...ENGINE_RULES.camera.place_whip, dirs: [...ENGINE_RULES.camera.place_whip.dirs] } } };
}
