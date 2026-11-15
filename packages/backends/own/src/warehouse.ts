// Data of the Warehouse screen: everything an episode can be made of, read from the asset library and the engine's own
// lists. Places, heroes with their outfits, faces, poses, body actions, effects, sounds, music and looks, each as an
// item with a title, a searchable text and, where a picture exists, the way to get it: a file of the library (a face)
// or a state for the shot still (a place from its main camera, a hero in an outfit). The check "what an episode
// lacks" is assetNeeds (plan-assets.ts).
import fs from 'node:fs';
import path from 'node:path';
import type { CFrame, CharacterAsset, SceneState } from '@sancho/schema';
import { ACTIONS, FX_TYPES, angles, applyPose, cf, chain, rad, scaleRig, type Pose, type RigMetrics } from '@sancho/core';
import { lookAt } from '@sancho/render/node/preview-zones';

export type WarehouseKind = 'place' | 'hero' | 'outfit' | 'face' | 'pose' | 'action' | 'effect' | 'sound' | 'music' | 'look';

export interface WarehouseItem {
  kind: WarehouseKind;
  /** the name a plan uses: zone id, role, role/outfit, face key, pose name, action, effect type, sound id, look file */
  id: string;
  title: string;
  /** one line under the title */
  note: string;
  /** lower case text the search looks in (id, title, note, groups, names in both languages) */
  text: string;
  /** picture inside the library, relative to its root (faces) */
  image?: string;
  /** true when previewState() gives a frame of the item for the shot still */
  preview?: boolean;
  /** what the screen shows beside: cameras and marks of a place, faces of a hero, licence of a sound ... */
  data?: Record<string, unknown>;
}

export interface WarehouseSection { kind: WarehouseKind; title: string; items: WarehouseItem[] }
export interface Warehouse { library: string; sections: WarehouseSection[]; total: number }

const TITLES: Record<WarehouseKind, string> = {
  place: 'Места', hero: 'Герои', outfit: 'Образы', face: 'Лица', pose: 'Позы', action: 'Действия', effect: 'Эффекты', sound: 'Звуки', music: 'Музыка', look: 'Виды',
};
const ACTION_NOTES: Record<string, string> = {
  shout: 'крик: рывок корпуса на слове и удары на ударных словах фразы', snore: 'храп лёжа: дыхание и буквы Z над головой',
  knocked: 'отброшен звуком: назад, вверх и на спину', whisper: 'шёпот: наклон к тому, кому шепчет (поле to)',
  walk: 'идёт или бежит к точке шагами по пути (gait: walk, run)', enter: 'входит в кадр из-за края', grow: 'растёт или уменьшается на слове, по ступеням',
  blink: 'моргает один раз на слове', eyes: 'глаза закрыты или открыты с этого слова (eyes: closed, open); веки рисуются поверх лица',
};
const FX_NOTES: Record<string, string> = {
  cash: 'купюры из руки', fire: 'огонь', flash: 'вспышка лучами', dust: 'пыль у ног', poof: 'клуб пыли у ног и за героем', sparkles: 'искры и звёзды',
};

const readJson = <T>(p: string): T => JSON.parse(fs.readFileSync(p, 'utf8')) as T;
const maybe = <T>(p: string): T | null => (fs.existsSync(p) ? readJson<T>(p) : null);
const own = <T>(o: Record<string, T>) => Object.entries(o).filter(([k]) => !k.startsWith('_'));
const item = (kind: WarehouseKind, id: string, title: string, note: string, extra: Partial<WarehouseItem> = {}, words: string[] = []): WarehouseItem =>
  ({ kind, id, title, note, text: [id, title, note, ...words].join(' ').toLowerCase(), ...extra });

interface ZoneEntry { id: string; ru?: string; kind?: string; light?: string; parts?: number; cams?: Record<string, { pos: number[]; look: number[]; fov: number }>; marks?: Record<string, unknown> }
interface CastCard { name?: string; ru?: string; personality?: string; outfits?: Record<string, { ru?: string }> }

function zoneIndex(lib: string): ZoneEntry[] {
  const l = maybe<{ zoneIndex?: string }>(path.join(lib, 'library.json'));
  return (l?.zoneIndex && maybe<ZoneEntry[]>(path.join(lib, l.zoneIndex))) || [];
}

/** Everything the library and the engine offer, by sections. `library` is the folder name (the hash of a locked one). */
export function warehouse(lib: string): Warehouse {
  const sections: WarehouseSection[] = [];
  const add = (kind: WarehouseKind, items: WarehouseItem[]) => sections.push({ kind, title: TITLES[kind], items });

  // places: the zones a plan can stand in (those with cameras and marks of the warehouse)
  add('place', zoneIndex(lib).filter((z) => z.ru).map((z) => item('place', z.id, z.ru!, `${z.kind === 'interior' ? 'интерьер' : 'улица'} · камер ${Object.keys(z.cams ?? {}).length} · меток ${Object.keys(z.marks ?? {}).length}`,
    { preview: !!z.cams?.main, data: { cams: Object.keys(z.cams ?? {}), marks: Object.keys(z.marks ?? {}), light: z.light, parts: z.parts } }, [z.kind ?? '', ...Object.keys(z.marks ?? {})])));

  // heroes and their outfits
  const cards = maybe<{ characters: Record<string, CastCard> }>(path.join(lib, 'cast', 'characters.json'))?.characters ?? {};
  const cdir = path.join(lib, 'characters');
  const chars = fs.existsSync(cdir) ? fs.readdirSync(cdir).filter((f) => f.endsWith('.json')).sort().map((f) => readJson<CharacterAsset>(path.join(cdir, f))) : [];
  const main = chars.filter((c) => cards[c.id]), extras = chars.filter((c) => !cards[c.id]);
  add('hero', [...main, ...extras].map((c) => {
    const card = cards[c.id];
    return item('hero', c.id, card?.ru ?? card?.name ?? c.name ?? c.id, card ? `${card.name ?? c.id} · нарядов ${Object.keys(c.outfits).length}` : `массовка · нарядов ${Object.keys(c.outfits).length}`,
      { preview: true, data: { outfits: Object.keys(c.outfits), faces: Object.keys(c.faces).sort(), main: !!card } }, [card?.name ?? '', card?.personality ?? '', c.name ?? '']);
  }));
  add('outfit', [...main, ...extras].flatMap((c) => Object.keys(c.outfits).map((o) => {
    const card = cards[c.id], ru = card?.outfits?.[o]?.ru;
    return item('outfit', `${c.id}/${o}`, ru ?? `${card?.ru ?? c.name ?? c.id} · наряд ${o}`, `${card?.name ?? c.name ?? c.id} · наряд ${o}`, { preview: true, data: { character: c.id, outfit: o } }, [c.id, card?.ru ?? '']);
  })));

  // faces: the warehouse table (any character can wear them); the nine emotions are every hero's own
  const faces = maybe<Record<string, string>>(path.join(lib, 'faces.json')) ?? {};
  const emo = maybe<{ emotions: Record<string, { ru?: string; face?: string }>; calm?: { face?: string } }>(path.join(lib, 'cast', 'emotions.json'));
  const emoOf: Record<string, string> = {};
  for (const [k, v] of Object.entries(emo?.emotions ?? {})) if (v.face) emoOf[v.face] = `${k} (${v.ru ?? k})`;
  if (emo?.calm?.face) emoOf[emo.calm.face] = 'calm (спокойствие)';
  add('face', Object.entries(faces).sort(([a], [b]) => a.localeCompare(b)).map(([key, id]) => {
    const file = `images/${id.replace(/^\D+/, '')}.png`;
    return item('face', key, key.replace(/^w_/, '').replaceAll('_', ' '), emoOf[key] ? `эмоция героев: ${emoOf[key]}` : 'общее лицо склада',
      fs.existsSync(path.join(lib, file)) ? { image: file } : { data: { gap: `нет картинки ${id}` } }, [emoOf[key] ?? '']);
  }));

  // poses: the warehouse's (with a group and a use) and the engine's
  const wh = maybe<Record<string, { group?: string; use?: string; face?: string }>>(path.join(lib, 'poses', 'poses.json')) ?? {};
  const eng = maybe<Record<string, { use?: string }>>(path.join(lib, 'poses', 'engine-poses.json')) ?? {};
  const poses = new Map<string, WarehouseItem>();
  for (const [name, p] of own(eng)) poses.set(name, item('pose', name, name.replaceAll('_', ' '), p.use ?? 'поза движка', { preview: true, data: { source: 'движок' } }));
  for (const [name, p] of own(wh)) poses.set(name, item('pose', name, name.replaceAll('_', ' '), p.use ?? '', { preview: true, data: { source: 'склад', group: p.group, face: p.face } }, [p.group ?? '']));
  add('pose', [...poses.values()].sort((a, b) => a.id.localeCompare(b.id)));

  // what the engine itself can do: body actions of a phrase and effects
  add('action', [...ACTIONS, 'walk', 'enter', 'grow', 'blink', 'eyes'].map((a) => item('action', a, a, ACTION_NOTES[a] ?? 'действие тела')));
  add('effect', FX_TYPES.map((f) => item('effect', f, f, FX_NOTES[f] ?? 'эффект')));

  // sounds and music of the licensed catalog
  const audio = maybe<{ assets: Record<string, unknown>[] }>(path.join(lib, 'audio', 'sources-catalog.json'))?.assets ?? [];
  const sound = (a: Record<string, unknown>) => item(a.media_kind === 'music' ? 'music' : 'sound', String(a.id), String(a.title ?? a.id), [a.author, a.license].filter(Boolean).join(' · '),
    { data: { path: a.path ? `audio/${a.path}` : undefined, license: a.license, author: a.author, source: a.source_url } }, [String(a.media_kind ?? ''), String(a.path ?? '')]);
  add('sound', audio.filter((a) => a.media_kind !== 'music').map(sound));
  add('music', audio.filter((a) => a.media_kind === 'music').map(sound));

  // looks: grade tables of the own renderer
  const ldir = path.join(lib, 'luts');
  add('look', (fs.existsSync(ldir) ? fs.readdirSync(ldir).filter((f) => f.endsWith('.cube')).sort() : []).map((f) => item('look', f.replace(/\.cube$/, ''), f.replace(/\.cube$/, ''), 'таблица цвета финиша', { data: { path: `luts/${f}` } })));

  return { library: path.basename(lib), sections, total: sections.reduce((s, x) => s + x.items.length, 0) };
}

/** Items whose text holds every word of the query (any order, lower case), optionally of some kinds only. */
export function searchWarehouse(w: Warehouse, query: string, kinds?: WarehouseKind[]): WarehouseItem[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return w.sections.filter((s) => !kinds || kinds.includes(s.kind)).flatMap((s) => s.items).filter((it) => words.every((q) => it.text.includes(q)));
}

/** Rig measures of a library character from its body part sizes (the standard R6 layout: legs under the torso, arms at
 *  its sides, the head on top), for posing it in a preview. */
function rigOf(c: { bodySizes?: Record<string, number[]> }): RigMetrics {
  const b = c.bodySizes ?? {};
  const t = b.Torso ?? [2, 2, 1], h = b.Head ?? [2, 1, 1], a = b['Right Arm'] ?? [1, 2, 1], l = b['Right Leg'] ?? [1, 2, 1];
  const at = (x: number, y: number): CFrame => cf(x, y, 0);
  return {
    torso_size: [t[0], t[1], t[2]], head_size: [h[0], h[1], h[2]], arm_size: [a[0], a[1], a[2]], torso_rel: at(0, l[1] + t[1] / 2),
    rest: { Head: at(0, t[1] / 2 + h[1] / 2), 'Right Arm': at(t[0] / 2 + a[0] / 2, 0), 'Left Arm': at(-(t[0] / 2 + a[0] / 2), 0), 'Right Leg': at(l[0] / 2, -(t[1] / 2 + l[1] / 2)), 'Left Leg': at(-l[0] / 2, -(t[1] / 2 + l[1] / 2)) },
  };
}

/** places whose main camera shows little in a tall tile (15 Nov, desktop's review of the screen) */
const PREVIEW_CAM: Record<string, string> = { beach: 'wide', booth: 'wide', mountains: 'wide' };

/** who shows a pose in its preview: the first of these the library has, else its first character */
const POSE_MODEL = ['max', 'lily', 'leo'];

/** The frame that shows an item, as a state for the shot still: a place from its main camera, a hero or an outfit
 *  standing against the sky, a pose on a hero from three quarters. null for items that have no frame (a face has its
 *  picture, a sound has none). */
export function previewState(lib: string, it: Pick<WarehouseItem, 'kind' | 'id'>): SceneState | null {
  const lightFile = maybe<{ lighting?: string }>(path.join(lib, 'library.json'))?.lighting;
  const light = lightFile ? maybe<SceneState['light']>(path.join(lib, lightFile)) : null;
  if (!light) return null;
  const base = { version: 1 as const, t: 0, frame: 0, fps: 30, props: [], labels: [], fx: [], light };
  if (it.kind === 'place') {
    // the camera that shows the place in a 9:16 tile: main for most, wide where main looks at the sky or a wall
    const cams = zoneIndex(lib).find((z) => z.id === it.id)?.cams;
    const cam = cams?.[PREVIEW_CAM[it.id] ?? 'main'] ?? cams?.main;
    if (!cam) return null;
    // warehouse cameras are for the landscape Studio view; the portrait frame keeps the horizontal angle
    const fovY = 2 * Math.atan(Math.tan((cam.fov * Math.PI) / 360) * (16 / 9)) * (180 / Math.PI);
    return { ...base, shot: `place-${it.id}`, zone: it.id, camera: { cf: lookAt(cam.pos, cam.look), fovY: Math.min(fovY, 90) }, actors: [] };
  }
  if (it.kind === 'hero' || it.kind === 'outfit') {
    const [id, outfitId] = it.id.split('/');
    if (!/^[A-Za-z0-9_]+$/.test(id)) return null;
    const c = maybe<CharacterAsset & { bodySizes?: Record<string, number[]> }>(path.join(lib, 'characters', `${id}.json`));
    const outfit = outfitId ?? (c ? Object.keys(c.outfits)[0] : undefined);
    if (!c || !outfit || !c.outfits[outfit]) return null;
    // far from every zone: a clean sky behind; the actor faces the camera (looks along +Z)
    const k = c.bodySizes?.Torso ? c.bodySizes.Torso[1] / 2 : 1, y = 5000;
    return {
      ...base, shot: `hero-${it.id}`, zone: 'none',
      // the whole figure with its arms in a 9:16 tile
      camera: { cf: lookAt([0, y + 3.0 * k, 13.5 * k], [0, y + 2.6 * k, 0]), fovY: 40 },
      actors: [{ id: c.id, character: c.id, outfit, face: c.faces.calm ? 'calm' : c.defaultFace, scale: 1, visible: true, joints: {}, root: [0, y + 3 * k, 0, -1, 0, 0, 0, 1, 0, 0, 0, -1] as unknown as CFrame }],
    };
  }
  if (it.kind === 'pose') {
    const wh = maybe<Record<string, Pose>>(path.join(lib, 'poses', 'poses.json')) ?? {}, eng = maybe<Record<string, Pose>>(path.join(lib, 'poses', 'engine-poses.json')) ?? {};
    const pose = it.id.startsWith('_') ? undefined : eng[it.id] ?? wh[it.id];
    const cdir = path.join(lib, 'characters');
    const first = fs.existsSync(cdir) ? fs.readdirSync(cdir).filter((f) => f.endsWith('.json')).sort()[0]?.replace(/\.json$/, '') : undefined;
    const c = [...POSE_MODEL, ...(first ? [first] : [])].map((id) => maybe<CharacterAsset & { bodySizes?: Record<string, number[]> }>(path.join(cdir, `${id}.json`))).find(Boolean);
    if (!pose || !c) return null;
    const rig = scaleRig(rigOf(c), 1), y = 5000;
    // the ground point goes down for a sitting or lying pose (drop, studs at scale 1), as in an episode
    const body = applyPose(rig, pose, chain(cf(0, y - (pose.drop ?? 0) * (rig.headSizeY / 1.2), 0), angles(0, rad(180), 0)));
    const k = rig.k, face = typeof pose.face === 'string' && (c.faces[pose.face] || maybe<Record<string, string>>(path.join(lib, 'faces.json'))?.[pose.face]) ? pose.face : 'calm';
    return {
      ...base, shot: `pose-${it.id}`, zone: 'none',
      camera: { cf: lookAt([5.4 * k, y + 3.6 * k, 11 * k], [0, y + 2.5 * k, 0]), fovY: 40 },
      actors: [{ id: c.id, character: c.id, outfit: Object.keys(c.outfits)[0], face, scale: 1, visible: true, root: body.torso, joints: body.joints, parts: body.parts }],
    };
  }
  return null;
}
