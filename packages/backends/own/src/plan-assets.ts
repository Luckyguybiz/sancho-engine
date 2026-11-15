// What frames ask of the asset library, checked without a render: every state names characters, outfits, faces (with
// a pair of eyes, when the state closes them) and props; each is looked up in the library the way the render page does
// it. Run over the states of a whole plan (the same evaluate the build runs) it tells, before a build, what would stop
// it with 4.2. The caller makes the states (the plan loader lives above this package); a pose the library lacks stops
// its evaluate and is the caller's to report.
import fs from 'node:fs';
import path from 'node:path';
import type { SceneState } from '@sancho/schema';
import { eyeBoxes } from '@sancho/assets/face-eyes';
import { decodePng } from '@sancho/assets/png';

export interface AssetNeeds {
  /** "character/outfit", "character/face", prop asset ids the states use */
  characters: string[]; faces: string[]; props: string[];
  /** what the library lacks -> the shots (SceneState.shot) that ask for it */
  missing: Record<string, string[]>;
}

/** Looks every state's needs up in the library. Faces resolve as the page resolves them: the character's own face of
 *  that name, else the warehouse face of that key, else an asset id; the picture of the face must be in images/. */
export function assetNeeds(states: Iterable<SceneState>, lib: string): AssetNeeds {
  const readJson = <T>(p: string): T => JSON.parse(fs.readFileSync(p, 'utf8')) as T;
  const table = fs.existsSync(path.join(lib, 'faces.json')) ? readJson<Record<string, string>>(path.join(lib, 'faces.json')) : {};
  const chars = new Map<string, { faces: Record<string, string>; outfits: Record<string, unknown> } | null>();
  const character = (c: string) => {
    if (!chars.has(c)) { const f = path.join(lib, 'characters', `${c}.json`); chars.set(c, /^[A-Za-z0-9_]+$/.test(c) && fs.existsSync(f) ? readJson(f) : null); }
    return chars.get(c)!;
  };
  const eyed = new Map<string, boolean>();
  const hasEyes = (file: string) => {
    if (!eyed.has(file)) { let ok = false; try { const img = decodePng(fs.readFileSync(file)); ok = img.channels === 4 && eyeBoxes(img.data, img.width, img.height).length === 2; } catch { ok = false; } eyed.set(file, ok); }
    return eyed.get(file)!;
  };
  const used = { characters: new Set<string>(), faces: new Set<string>(), props: new Set<string>() };
  const missing = new Map<string, Set<string>>();
  const miss = (what: string, shot: string) => { if (!missing.has(what)) missing.set(what, new Set()); missing.get(what)!.add(shot); };
  for (const st of states) {
    for (const x of st.actors) {
      used.characters.add(`${x.character}/${x.outfit}`);
      const c = character(x.character);
      if (!c) { miss(`персонаж ${x.character}`, st.shot); continue; }
      if (!c.outfits[x.outfit]) miss(`наряд ${x.character}/${x.outfit}`, st.shot);
      used.faces.add(`${x.character}/${x.face}`);
      const id = c.faces[x.face] ?? table[x.face] ?? (x.face.startsWith('rbx') || /^\d+$/.test(x.face) ? x.face : null);
      const file = id ? path.join(lib, 'images', `${id.replace(/^\D+/, '')}.png`) : '';
      if (!id) miss(`лицо ${x.character}/${x.face}`, st.shot);
      else if (!fs.existsSync(file)) miss(`картинка лица ${x.character}/${x.face} (${id})`, st.shot);
      // closed eyes or a blink need a face with a pair of eyes to draw the lids over (ADR 0008)
      else if ((x.eyes ?? 0) > 0 && !hasEyes(file)) miss(`глаза лица ${x.character}/${x.face}: у этого лица нет пары глаз, веки рисовать не на чем`, st.shot);
    }
    for (const p of st.props) {
      if (p.asset === 'part') continue;
      used.props.add(p.asset);
      const kind = p.asset.replace(/^wh:/, ''); // as World.prop resolves it
      if (!/^[A-Za-z0-9_]+$/.test(kind) || !fs.existsSync(path.join(lib, 'props', `${kind}.json`))) miss(`предмет ${p.asset}`, st.shot);
    }
  }
  return {
    characters: [...used.characters].sort(), faces: [...used.faces].sort(), props: [...used.props].sort(),
    missing: Object.fromEntries([...missing].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, [...v]])),
  };
}
