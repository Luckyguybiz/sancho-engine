// The scene spots as a data file of this package (data/spots-<place>.json), with the sums of the library they were
// found from: a spot is good only on the geometry it was measured on, so a changed library refuses the old file.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { loadWorldFor, loadZones } from '@sancho/pipeline';
import { findSpots, INDOOR, OUTDOOR } from './spots.ts';
import type { SpotsFile } from './types.ts';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const SPOTS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data');
const libFile = (kind: 'world' | 'zones', place: string) => path.join(REPO, 'packages/backends/studio/data', kind === 'world' ? `world-${place}.json.gz` : `zones-${place}.json`);
/** the sum of a library file. A text file is summed by its lines: a checkout that rewrites the line ends (Windows,
 *  core.autocrlf) is the same library, and its sum is the one the spots file was made with */
const sha = (p: string) => {
  const b = fs.readFileSync(p);
  return createHash('sha256').update(p.endsWith('.json') ? Buffer.from(b.toString('latin1').replace(/\r\n/g, '\n'), 'latin1') : b).digest('hex');
};

/** the places of the first stage and how each is searched */
export const SPOT_PLACES: Record<string, 'outdoor' | 'indoor'> = { city: 'outdoor', yard: 'outdoor', classroom: 'indoor', kitchen: 'indoor' };
/** models of the map that read as a scale reference */
export const SPOT_REFS: Record<string, string> = { '4128266372': 'bus' };
/** models every plan of the line hides (granny-loud plan: hide_models) */
export const SPOT_HIDE = ['PriceFilm', 'Battery_Film', 'Hub.Stage'];

export function librarySums(place = 'hub-v003') {
  return { world: place, worldSha256: sha(libFile('world', place)), zonesSha256: sha(libFile('zones', place)) };
}

export function makeSpots(place = 'hub-v003', places = SPOT_PLACES): SpotsFile {
  const w = loadWorldFor(place);
  const zones = loadZones(place) as unknown as Record<string, { origin: [number, number, number]; floor: number }>;
  const out: SpotsFile = {
    _doc: 'scene spots of the places (packages/staging/src/spots.ts), found from the library named by its sums; remake: node packages/staging/src/cli.ts spots',
    library: librarySums(place), made: { by: 'packages/staging/src/spots.ts', reach: OUTDOOR.reach }, places: {},
  };
  for (const [zone, kind] of Object.entries(places)) {
    const z = zones[zone];
    if (!z) throw new Error(`места ${zone} нет в библиотеке ${place}`);
    out.places[zone] = findSpots(w, zone, z.origin, z.floor, { ...(kind === 'outdoor' ? OUTDOOR : INDOOR), refs: SPOT_REFS, hide: SPOT_HIDE });
  }
  return out;
}

export const spotsPath = (place = 'hub-v003') => path.join(SPOTS_DIR, `spots-${place}.json`);

export function writeSpots(f: SpotsFile, place = 'hub-v003'): string {
  const p = spotsPath(place);
  // one spot on a line: the file reads in a diff
  const body = JSON.stringify(f, (k, v) => (k === 'rays' ? (v as unknown[]).map((r) => JSON.stringify(r)) : v), 1).replace(/"(\[[^"\]]*\])"/g, '$1');
  fs.writeFileSync(p, body + '\n');
  return p;
}

/** the spots file, refused when the library changed since it was made */
export function loadSpots(place = 'hub-v003'): SpotsFile {
  const p = spotsPath(place);
  if (!fs.existsSync(p)) throw new Error(`точек места нет: ${p} (посчитать: node packages/staging/src/cli.ts spots)`);
  const f = JSON.parse(fs.readFileSync(p, 'utf8')) as SpotsFile;
  const now = librarySums(place);
  if (f.library.worldSha256 !== now.worldSha256 || f.library.zonesSha256 !== now.zonesSha256) {
    throw new Error(`точки места посчитаны от другой библиотеки (${p}): геометрия или зоны изменились; пересчитать: node packages/staging/src/cli.ts spots`);
  }
  return f;
}
