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
    // the camera moves, then holds: an event shot the last 10%, a calm one the last 25% (a pause media measures as the
    // heroes standing, at least 0.3 s). Before the hold the turn never slows under turn_min (v9 eased to a stop and froze
    // 23%; v10 turned on through the hold, froze 1% and media never saw the heroes still); estimated on 1-12: frozen
    // 9.8%, stands of 0.3 s and more 2.4% of the time
    hold: 0.1,
    hold_calm: 0.25,
    // more turn than travel (coordinator 15 Nov, draft v5: the heroes' motion on the video 1.81 against 0.65-1.25 came
    // from the parallax of the orbit and the dolly around close heroes; a sweep turns the lens and adds none): estimated on
    // granny-loud 1-12, the picture's motion 10.8 (video about 1.11), the smooth camera kept
    orbit: 12,
    sweep: 0.5,
    push: 0.06,
    // the slowest turn of a sweep, frame widths a second (v9: calm shots 7-9 turned 5-10% a second and froze for 0.5-0.7 s
    // each): refkit reads a picture whose brightness changes under 0.35% a frame at 60 fps as frozen, and a turn of a
    // quarter of a pixel at 108 px (0.15 of the width a second) changes about 0.4% of it on the frames of v9
    turn_min: 0.15,
    // a punch cut the video reads as a jump, not a cut: refkit's jump is a shift of 4 px and more at 108 px, its cut a
    // change of the brightness distribution over 0.12; v9 jumped 14-32 px (a fifth of the frame aside and 9 degrees round)
    // and 7 of its punches came out as cuts (79.8 a minute against 51-77, 15 in the opening against 14 at most). About 10
    // px now (a tenth aside, 5 degrees round), the same for a soft phrase (its zoom softens, the jump stays seen)
    punch_dx: 0.1,
    punch_az: 5,
    punch_soft_min: 1,
    // a punch cut closer than this to the shot's own cut is a double cut (v9: 2b at 2.10 and 2.16 s): it gives way
    punch_edge: 0.25,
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
