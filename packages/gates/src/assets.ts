// Asset gates (requirement 4.2): every face the plan asks for resolves to a catalog texture, every actor has a body in
// the warehouse, every prop and effect is one the engine draws. Without this a missing asset is dropped in silence
// (a prop not drawn, an effect with no particles) or stops the build late with no requirement number.
import type { GateFinding, Episode, Resolved } from '@sancho/schema';

export interface AssetLibrary {
  emotions: Record<string, string>;                         // emotion -> face key (library/cast/emotions.json)
  characterFaces: Record<string, Record<string, string>>;   // role -> emotion -> own face key (library/cast/characters.json)
  faceIds: Record<string, number>;                          // face key -> catalog id (warehouse faces-extra.json)
  rigs: readonly string[];                                  // role__outfit with body metrics (warehouse actors)
  props: readonly string[];                                 // prop kinds the engine draws
  effects: readonly string[];                               // effect types the engine draws
  unheld?: readonly string[];                               // warehouse props that stand on the ground, not in a hand (Hold false)
  warehouseFaces?: Record<string, number>;                  // faces a script names directly (roar, tired): face id -> catalog id
}

export function assetGates(ep: Episode, resolved: Resolved, lib: AssetLibrary): GateFinding[] {
  const out: GateFinding[] = [];
  const seen = new Set<string>();
  const add = (shot: number, text: string) => { if (!seen.has(text)) { seen.add(text); out.push({ gate: 'assets', requirement: '4.2', severity: 'error', shot, text }); } };
  const roleOf = (n: string): string | undefined => { const c = ep.cast[n]; return c?.role ?? (c?.variant_of ? roleOf(c.variant_of) : undefined); };
  const outfitOf = (n: string): string => { const c = ep.cast[n]; return String(c?.outfit ?? (c?.variant_of ? outfitOf(c.variant_of) : 1)); };
  for (const n of Object.keys(ep.cast)) {
    const role = roleOf(n);
    if (!role) add(0, `у ${n} нет роли`);
    else if (!lib.rigs.includes(`${role}__${outfitOf(n)}`) && !lib.rigs.includes(`${role}__1`)) add(0, `${n}: тела ${role}__${outfitOf(n)} нет на складе`);
  }
  resolved.shots.forEach((s, i) => {
    for (const [n, a] of Object.entries(s.actors)) {
      const role = roleOf(n) ?? '';
      const faces = [a.face, ...(a.act ?? []).map((x) => x.face)].filter((f): f is string => typeof f === 'string' && f !== '');
      for (const f of faces) {
        if (!(f in lib.emotions)) {
          if (!lib.warehouseFaces?.[f]) add(i + 1, `${n}: лица «${f}» нет ни в таблице эмоций, ни на складе`);
          continue;
        }
        const key = lib.characterFaces[role]?.[f] ?? lib.emotions[f];
        if (!lib.faceIds[key]) add(i + 1, `${n}: лицо ${key} (эмоция ${f}) без id каталога, не загрузится`);
      }
      for (const p of a.props ?? []) {
        if (lib.unheld?.includes(p.kind)) add(i + 1, `${n}: ${p.kind} в руке не держат, он стоит на земле`);
        else if (!lib.props.includes(p.kind)) add(i + 1, `${n}: предмет ${p.kind} движок не рисует (есть: ${lib.props.join(', ')})`);
      }
    }
    for (const e of s.fx ?? []) if (!lib.effects.includes(String(e.type))) add(i + 1, `эффект ${e.type} движок не рисует (есть: ${lib.effects.join(', ')})`);
  });
  return out;
}
