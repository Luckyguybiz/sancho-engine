// The first ten recipes (docs/STAGING_RECIPES.md). Every number is relative to the hero: distances and heights in hero
// heights (HERO_UNIT studs times its scale), the side in degrees from its face. They are read off the shots of the
// director of granny-loud the coordinator accepted (packages/staging/tools/derive.ts prints them; plan names below) and
// checked against the Gneef analysis (research/ref-mining/GNEEF_FORMAT.md: one action on the key word, the camera moves,
// sharp angles, scale as the device).
import type { Recipe } from './types.ts';

export const RECIPES: Recipe[] = [
  {
    id: 'giant_low', title: 'Гигант снизу с крошкой у ног', family: 'scale', neighbours: ['establish'], size: 'giant', spot: 'ground',
    source: 'granny-loud 3b, 21, 24b, 25, 29, 39: камера у земли в 1,76 роста, взгляд на середину роста, объектив 64',
    hero: { pose: 'angry_shout_point', keyPose: 'scream_arms_up', keyFace: 'roar', keyDo: 'shout' },
    partner: { at: [0.7, 0.4], surface: 'ground', yaw: 15, pose: 'stand_worried', keyPose: 'scared_hands_up', keyFace: 'horror', must: true },
    ref: { at: [0.2, -0.42], surface: 'ground', yaw: -45, pose: 'flinch_cover', must: true },
    camera: { dist: 1.76, height: 0.07, minHeight: 0.9, side: 15, look: [0, 0, 0.53], fov: 64 },
    move: { push: -0.08, rise: 0.12 }, fx: 'dust', scaleShot: true, pace: 'event', wish: { size: 'wide', angle: 'low' },
  },
  {
    id: 'growth', title: 'Рост в кадре', family: 'scale', neighbours: ['giant_low', 'establish'], size: 'giant', spot: 'ground',
    source: 'granny-loud 1b, 2b, 21, 24b, 25, 26b: тот же низ, что у гиганта, кадр по наибольшему росту; герой растёт с 0,4 на ключевом слове; партнёр ближе к великану (0,7 роста вместо 1,1), иначе у объектива он не меньше великана (4.5)',
    hero: { pose: 'angry_shout_point', keyPose: 'scream_arms_up', keyFace: 'roar', keyDo: 'shout' },
    partner: { at: [0.7, 0.4], surface: 'ground', yaw: 15, pose: 'stand_neutral', keyPose: 'jolt_startle', keyFace: 'fear', must: true },
    ref: { at: [0.2, -0.42], surface: 'ground', yaw: -44, pose: 'flinch_cover', must: true },
    camera: { dist: 1.79, height: 0.08, minHeight: 0.9, side: 15, look: [0, 0, 0.53], fov: 64 },
    move: { push: -0.08, rise: 0.12 }, fx: 'poof', scaleShot: true, pace: 'event', wish: { size: 'wide', angle: 'low' },
  },
  {
    id: 'tiny_surface', title: 'Крошка на поверхности с меркой', family: 'scale', neighbours: ['face_close'], size: 'tiny', spot: 'surface',
    source: 'granny-loud 7, 56, 57: крошка на парте, камера на уровне её глаз в 3 её роста, лицо мерки прямо за ней',
    hero: { pose: 'stand_neutral', keyPose: 'open_palms_explain', keyFace: 'joy' },
    partner: { at: [-2.87, 0.6], surface: 'ground', yaw: 0, pose: 'stand_neutral', keyPose: 'look_down_at_tiny', must: true },
    ref: { at: [-2.4, -2.4], surface: 'ground', yaw: 20, pose: 'stand_neutral', keyPose: 'look_down_at_tiny', must: false },
    camera: { dist: 3.07, height: 0.72, minHeight: 0, side: -4, look: [-2.67, 0.33, 1.05], fov: 50 },
    scaleShot: true, pace: 'calm', wish: { size: 'wide', angle: 'eye' },
  },
  {
    id: 'face_close', title: 'Лицо крупно', family: 'people', neighbours: ['two'], spot: 'ground',
    source: 'granny-loud 2a, 31, 46: в 1,1 роста, объектив 52, голова и плечи; одно действие на слове',
    hero: { pose: 'stand_neutral', keyPose: 'angry_shout_point' },
    partner: { at: [-0.6, 0.55], surface: 'ground', yaw: -25, pose: 'stand_neutral', must: false },
    camera: { dist: 1.08, height: 0.5, minHeight: 0.6, side: 15, look: [0, 0, 0.68], fov: 52 },
    headTarget: 0.22, pace: 'event', wish: { size: 'close', angle: 'eye' },
  },
  {
    id: 'two', title: 'Двое', family: 'people', neighbours: ['establish'], spot: 'ground',
    source: 'granny-loud 4a, 18a: двое рядом, второй на полшага позади, камера в 2 роста чуть выше пояса',
    hero: { pose: 'stand_worried', keyPose: 'hands_to_face_shock', keyFace: 'horror' },
    partner: { at: [-0.5, 0.5], surface: 'ground', yaw: -35, pose: 'stand_worried', keyPose: 'hands_to_face_shock', keyFace: 'horror', late: true, must: true },
    ref: { at: [-1.6, 0.1], surface: 'ground', yaw: -20, pose: 'scream_arms_up', must: false },
    camera: { dist: 2.13, height: 0.77, minHeight: 0.6, side: 12, look: [-0.28, 0.09, 0.73], fov: 56 },
    headTarget: 0.18, pace: 'event', wish: { size: 'medium', angle: 'eye' },
  },
  {
    id: 'whisper', title: 'Шёпот', family: 'people', neighbours: ['face_close', 'two'], spot: 'ground',
    source: 'granny-loud 11, 17: шепчущий у плеча героя (крошка на плече), камера в 0,9 роста на уровне плеч',
    hero: { pose: 'stand_neutral', keyPose: 'lean_in', keyFace: 'joy' },
    partner: { at: [-0.01, 0.17], surface: 'shoulder', yaw: 87, pose: 'stand_neutral', keyDo: 'whisper', must: true },
    camera: { dist: 0.9, height: 0.7, minHeight: 0.6, side: 12, look: [0, 0.04, 0.55], fov: 52 },
    headTarget: 0.22, pace: 'calm', wish: { size: 'close', angle: 'eye' },
  },
  {
    id: 'crowd', title: 'Толпа реагирует или падает', family: 'group', neighbours: ['two', 'establish'], spot: 'ground',
    source: 'granny-loud 4b, 19: камера у источника звука выше голов, люди отлетают от неё; тряска на слове; источник (великан) за объективом в 2,6 роста, а не 1,6: его вытянутые руки закрывали лицо героя (5.4)',
    hero: { pose: 'hands_to_face_shock', keyPose: 'recoil_back', keyFace: 'horror', keyDo: 'knocked' },
    partner: { at: [-1.46, -0.51], surface: 'ground', yaw: -10, pose: 'hands_to_face_shock', keyPose: 'scared_hands_up', keyFace: 'horror', keyDo: 'knocked', late: true, must: true },
    ref: { at: [2.6, 0.02], surface: 'ground', yaw: 175, pose: 'angry_shout_point', must: false },
    camera: { dist: 1.11, height: 1.2, minHeight: 1, side: -1, look: [-0.99, -0.2, 0.3], fov: 66 },
    move: { shake: 0.6 }, fx: 'dust', pace: 'event', wish: { size: 'medium', angle: 'high' },
  },
  {
    id: 'enter', title: 'Вход в кадр', family: 'people', neighbours: ['two'], spot: 'ground',
    source: 'granny-loud 13 (Макс вбегает с рюкзаком) и разбор Gneef: вход в кадр бегом на первом слове, средний план',
    hero: { pose: 'run_happy', keyPose: 'run_happy', keyFace: 'joy' },
    partner: { at: [-0.4, -0.5], surface: 'ground', yaw: 20, pose: 'stand_neutral', must: false },
    camera: { dist: 1.43, height: 0.32, minHeight: 0.6, side: -1, look: [-0.42, 0.04, 0.46], fov: 46 },
    headTarget: 0.18, pace: 'event', wish: { size: 'medium', angle: 'eye' },
  },
  {
    id: 'establish', title: 'Общий установочный', family: 'group', neighbours: ['two'], spot: 'ground', establish: true,
    source: 'granny-loud 5a, 19: общий в 2 роста, видно место, до одной секунды',
    hero: { pose: 'stand_neutral' },
    partner: { at: [-0.6, 0.6], surface: 'ground', yaw: -20, pose: 'stand_neutral', must: false },
    ref: { at: [-0.4, -0.7], surface: 'ground', yaw: 20, pose: 'stand_neutral', must: false },
    camera: { dist: 2.12, height: 0.61, minHeight: 0.6, side: 25, look: [0, 0, 0.46], fov: 54 },
    headTarget: 0.135, pace: 'calm', wish: { size: 'wide', angle: 'eye' },
  },
  {
    id: 'sleep', title: 'Спящий лёжа', family: 'lying', neighbours: ['establish'], spot: 'ground',
    source: 'granny-loud 5b, 6a: лёжа на спине, камера у груди в 0,8 роста, взгляд вдоль тела за голову (ниже, чем у 5b: сверху в кадре только трава, 5.6); храп на слове',
    hero: { pose: 'lying_back', keyFace: 'w_sadfaic', keyDo: 'snore', neck: [6, 0, 0], lying: true },
    partner: { at: [-0.6, 0.22], surface: 'ground', yaw: 30, pose: 'stand_neutral', keyPose: 'jolt_startle', keyFace: 'fear', must: false },
    camera: { dist: 0.8, height: 0.62, minHeight: 0.6, side: 24, look: [-0.75, 0, 0.12], fov: 58 },
    headTarget: 0.18, pace: 'calm', wish: { size: 'medium', angle: 'eye' },
  },
];

export const RECIPE: Record<string, Recipe> = Object.fromEntries(RECIPES.map((r) => [r.id, r]));

/** the recipe and its neighbours in the order the search tries them, each once */
export function recipeOrder(id: string): Recipe[] {
  const r = RECIPE[id];
  if (!r) throw new Error(`рецепта «${id}» нет; есть: ${RECIPES.map((x) => x.id).join(', ')}`);
  const out = [r];
  for (const n of r.neighbours) if (RECIPE[n] && !out.includes(RECIPE[n])) out.push(RECIPE[n]);
  return out;
}
