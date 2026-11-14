// The engine's own rules over the shot rules of the project (orchestration/.../shots/rules.json, shared with shots.py):
// what the new engine does differently from the old one, in code and with the code's version.
import type { Rules } from '@sancho/core';

export const ENGINE_RULES = {
  // a giant or a tiny one shown in the last 8 s has its scale established: its close-up needs no reference (4.5)
  scale_memory: 8,
  camera: {
    // B13 (coordinator, 14 Nov): the motion layer over any base camera, the director's explicit cameras too
    over_explicit: true,
    // the punch cuts: dense in the first 19 s (two a shot longer than a second), on events after them
    punch_hook: 19,
    punch_rest: 0.9,
    // the camera moves on the first 85% of a shot and holds the rest: the picture has pauses (Gneef stands 6-30%; 35% gave
    // 22% frozen on the video against 13% at most, and the fast way before the hold hid the punch cuts from the measure)
    hold: 0.15,
    // more turn than travel (coordinator 15 Nov, draft v5: the heroes' motion on the video 1.81 against 0.65-1.25 came
    // from the parallax of the orbit and the dolly around close heroes; a sweep turns the lens and adds none): estimated on
    // granny-loud 1-12, the picture's motion 10.8 (video about 1.11), the smooth camera kept
    orbit: 12,
    sweep: 0.5,
    push: 0.06,
    // a punch cut the video's measure sees under a moving camera: a sideways jump of a fifth of the frame
    punch_dx: 0.2,
    // the whip on a place change (a short turn of the lens into the new place, as Gneef cuts between places)
    place_whip: { deg: 14, dur: 0.18, dirs: ['left', 'right'] },
    // the strength of the motion by the phrase (coordinator, 14 Nov: the probe of granny-loud 1-12 orbited fast on
    // "is the quietest"): an event or a shout moves the camera hard, a quiet phrase gently
    energy: {
      emo: { anger: 1, fear: 0.9, power: 0.9, shock: 0.8, villain: 0.8, joy: 0.7, money: 0.7, sold: 0.7, smug: 0.5, sad: 0.4 },
      quiet: '^(whisper\\w*|quiet\\w*|soft\\w*|silent\\w*|silence|hush\\w*|gentl\\w*|calm\\w*|asleep|sleep\\w*)$',
      quietShare: 0.3,
      strong: 0.8,
      // the director's pace of a shot (granny-loud plan, 15 Nov: 39 events, 56 calm shots) wins over the guess
      eventShare: 1,
      calmShare: 0.35,
    },
  },
} as const;

/** the project's rules with the engine's own on top */
export function withEngineRules(R: Rules): Rules {
  const E = ENGINE_RULES.camera;
  return { ...R, scale_memory: ENGINE_RULES.scale_memory, camera: { ...R.camera, ...E, place_whip: { ...E.place_whip, dirs: [...E.place_whip.dirs] }, energy: { ...E.energy, emo: { ...E.energy.emo } } } };
}
