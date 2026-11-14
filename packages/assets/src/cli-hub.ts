// node packages/assets/src/cli-hub.ts --place FILE.rbxl --out LIB [--prefix hub-v003] [--sun x,y,z] [--catalog catalog.json]
// The warehouse catalog (default: library/warehouse/catalog.json next to the place's library/scene) is copied into
// the library as catalog/warehouse.json and the library is checked against it (DEFECTS D4).
// Writes zones/<prefix>-<zone>.json, zones/<prefix>-<zone>.lights.json, zones/index-<prefix>.json, lighting/<prefix>.json,
// characters/<role>.json and needs-<prefix>.json (images, meshes, unions the library still has to get from Studio).
import fs from 'node:fs';
import path from 'node:path';
import { exportHub } from './hub-export.ts';
import { readPlace } from './rbxl.ts';
import { inside, safeId } from './safe-path.ts';
import { writeManifest } from './manifest.ts';
import { checkLibrary, type WarehouseCatalog } from './catalog-check.ts';

const arg = (n: string, d?: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : d ?? (() => { throw new Error('нужен ' + n); })(); };
const placePath = arg('--place'), out = arg('--out'), prefix = arg('--prefix', 'hub-v003');
const emotionsFile = arg('--emotions', '');
const emotions = emotionsFile ? (() => { const e = JSON.parse(fs.readFileSync(emotionsFile, 'utf8')); return { calm: e.calm.face, ...Object.fromEntries(Object.entries(e.emotions as Record<string, { face: string }>).map(([k, v]) => [k, v.face])) }; })() : {};
const t0 = performance.now();
const h = exportHub(readPlace(placePath), { place: placePath, prefix, emotions });
const sun = arg('--sun', '');
if (sun) h.lighting.sunDirection = sun.split(',').map(Number) as unknown as typeof h.lighting.sunDirection;
const w = (rel: string, data: unknown, pretty = false) => { const f = inside(out, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(data, null, pretty ? 1 : 0) + (pretty ? '\n' : '')); };
for (const c of h.chunks) w(`zones/${safeId(c.id, 'зоны')}.json`, c);
for (const [id, ls] of Object.entries(h.lights)) w(`zones/${safeId(id, 'зоны')}.lights.json`, ls);
safeId(prefix, 'префикса');
w(`zones/index-${prefix}.json`, h.index, true);
// measured fields (fit-sky.ts: skyGradient, sunDisc) survive a new export of the place
const lf = inside(out, `lighting/${prefix}.json`);
const old = fs.existsSync(lf) ? JSON.parse(fs.readFileSync(lf, 'utf8')) : {};
w(`lighting/${prefix}.json`, { ...h.lighting, ...(old.skyGradient ? { skyGradient: old.skyGradient } : {}), ...(old.sunDisc ? { sunDisc: old.sunDisc } : {}) }, true);
for (const c of h.characters) w(`characters/${safeId(c.id, 'персонажа')}.json`, c, true);
w('faces.json', h.faces, true);
for (const p of h.props) w(`props/${safeId(p.id, 'пропса')}.json`, p);
w('library.json', { zoneIndex: `zones/index-${prefix}.json`, lighting: `lighting/${prefix}.json`, catalog: 'catalog/warehouse.json' }, true);
const catalogPath = arg('--catalog', path.join(path.dirname(path.dirname(path.resolve(placePath))), 'warehouse', 'catalog.json'));
if (!fs.existsSync(catalogPath)) throw new Error(`4.2: нет каталога склада ${catalogPath} (--catalog)`);
const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8')) as WarehouseCatalog;
w('catalog/warehouse.json', catalog, true);
const clothing = [...new Set(h.characters.flatMap((c) => Object.values(c.outfits).flatMap((o) => [o.shirt?.image, o.pants?.image].filter((x): x is string => !!x))))].sort();
w(`needs-${prefix}.json`, { images: h.images, clothing, meshes: h.meshes, unions: h.unions, sources: h.sources }, true);
writeManifest(out, { ...Object.fromEntries(h.chunks.map((c) => [`zones/${c.id}.json`, { source: placePath, how: 'rbxl' }])), 'catalog/warehouse.json': { source: catalogPath, how: 'copy' } });
// the images and meshes come from the Studio steps that follow; this lists what the library still lacks
const problems = checkLibrary(out, catalog);
if (problems.length) console.error(`против каталога склада ${problems.length}:\n${problems.slice(0, 20).join('\n')}`);
console.log(JSON.stringify({ ms: Math.round(performance.now() - t0), zones: h.index.map((z) => `${z.id}:${z.parts}`), lights: Object.values(h.lights).reduce((s, l) => s + l.length, 0),
  characters: h.characters.map((c) => `${c.id}(${Object.keys(c.outfits).join('')}) faces ${Object.keys(c.faces).length}`), images: h.images.length, meshes: h.meshes.length, unions: h.unions.length, skipped: h.skipped }, null, 1));
