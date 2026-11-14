// The engine's own rules over the shot rules of the project (orchestration/.../shots/rules.json, shared with shots.py):
// what the new engine does differently from the old one, in code and with the code's version.
import type { Rules } from '@sancho/core';

export const ENGINE_RULES = {
  camera: {
    // B13 (coordinator, 14 Nov): the motion layer over any base camera, the director's explicit cameras too
    over_explicit: true,
    // the whip on a place change (a short turn of the lens into the new place, as Gneef cuts between places)
    place_whip: { deg: 14, dur: 0.18, dirs: ['left', 'right'] },
    // the strength of the motion by the phrase (coordinator, 14 Nov: the probe of granny-loud 1-12 orbited fast on
    // "is the quietest"): an event or a shout moves the camera hard, a quiet phrase gently
    energy: {
      emo: { anger: 1, fear: 0.9, power: 0.9, shock: 0.8, villain: 0.8, joy: 0.7, money: 0.7, sold: 0.7, smug: 0.5, sad: 0.4 },
      quiet: '^(whisper\\w*|quiet\\w*|soft\\w*|silent\\w*|silence|hush\\w*|gentl\\w*|calm\\w*|asleep|sleep\\w*)$',
      quietShare: 0.3,
      strong: 0.8,
    },
  },
} as const;

/** the project's rules with the engine's own on top */
export function withEngineRules(R: Rules): Rules {
  const E = ENGINE_RULES.camera;
  return { ...R, camera: { ...R.camera, ...E, place_whip: { ...E.place_whip, dirs: [...E.place_whip.dirs] }, energy: { ...E.energy, emo: { ...E.energy.emo } } } };
}
