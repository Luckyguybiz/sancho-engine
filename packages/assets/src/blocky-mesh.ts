// A world of blocks as one merged mesh with a texture atlas. Pure: a grid of block states in, vertices out.
//
// A block is a list of cuboids in sixteenths of a block with a texture on each face (the shape of the game's own block
// models, written here by hand for the blocks a scene uses). Faces between two solid cubes are dropped; the faces of
// solid cubes get the corner shade of the neighbours around them (three blocks at each vertex), which reads as the
// soft contact shadow of the game's smooth lighting. One quad per visible face: tiles of an atlas cannot repeat inside
// a merged quad, and a scene of a few thousand faces does not need greedy merging.
//
// Axes as in the game and in Roblox: x east, y up, z south; the mesh is in studs, a block is BLOCK studs.

import { BLOCK } from './blocky-player.ts';
import { FACE_LIGHT, cornerOcclusion, emission, type LightField } from './blocky-light.ts';

export type Dir = 'down' | 'up' | 'north' | 'south' | 'west' | 'east';
export const DIRS: readonly Dir[] = ['down', 'up', 'north', 'south', 'west', 'east'];
const NORMAL: Record<Dir, [number, number, number]> = { down: [0, -1, 0], up: [0, 1, 0], north: [0, 0, -1], south: [0, 0, 1], west: [-1, 0, 0], east: [1, 0, 0] };

/** the colours the game multiplies a grey picture by: its plains' grass and leaves, and the fixed ones of spruce and birch */
export type Tint = 'grass' | 'foliage' | 'spruce' | 'birch';
/** One face of a cuboid: the texture (a file stem of textures/block), an optional overlay drawn over it, the tint of
 *  the grey textures the game colours by biome, and the part of the tile [u0, v0, u1, v1] in sixteenths (v down). */
export interface FaceSpec { tex: string; overlay?: string; tint?: Tint; overlayTint?: Tint; uv?: [number, number, number, number] }
export interface Element { from: [number, number, number]; to: [number, number, number]; faces: Partial<Record<Dir, FaceSpec>> }
/** Two crossed planes (a flower, grass): the whole tile on each, seen from both sides. */
export interface Cross { tex: string; tint?: Tint }
export interface BlockModel {
  elements?: Element[];
  cross?: Cross;
  /** a plant in a pot: its cross stands this many sixteenths up and is this share of a block wide (1 unless said) */
  crossLift?: number; crossSize?: number;
  /** a whole opaque cube: it hides the faces of its solid neighbours and shades their corners */
  solid?: boolean;
  /** a whole cube with holes (glass): its faces towards the same block are dropped */
  joins?: boolean;
  /** one can stand on this block though it is no whole cube: the height of its top in sixteenths (a path 15, a lower
   *  slab 8); a solid cube carries at 16 */
  stand?: number;
}

export interface BlockState { name: string; props: Record<string, string> }

/** "oak_stairs[facing=east,half=top]" -> name and properties */
export function parseBlock(s: string): BlockState {
  const m = /^([a-z0-9_]+)(?:\[([^\]]*)\])?$/.exec(s.trim());
  if (!m) throw new Error(`блок: не разобрать «${s}»`);
  const props: Record<string, string> = {};
  for (const kv of (m[2] ?? '').split(',').filter(Boolean)) { const [k, v] = kv.split('='); props[k.trim()] = (v ?? '').trim(); }
  return { name: m[1], props };
}

const all = (f: FaceSpec): Record<Dir, FaceSpec> => ({ down: f, up: f, north: f, south: f, west: f, east: f });
const cube = (faces: Partial<Record<Dir, FaceSpec>>): Element => ({ from: [0, 0, 0], to: [16, 16, 16], faces });
const column = (side: string, end: string): Record<Dir, FaceSpec> => ({ ...all({ tex: side }), up: { tex: end }, down: { tex: end } });

type Box = [number, number, number, number, number, number];
/** a box turned around the vertical axis of the block by quarter turns (clockwise seen from above: north to east) */
function turn(b: Box, quarters: number): Box {
  let [x0, y0, z0, x1, y1, z1] = b;
  for (let i = 0; i < ((quarters % 4) + 4) % 4; i++) [x0, z0, x1, z1] = [16 - z1, x0, 16 - z0, x1];
  return [x0, y0, z0, x1, y1, z1];
}
const QUARTERS: Record<string, number> = { north: 0, east: 1, south: 2, west: 3 };
const boxes = (list: Box[], tex: Record<Dir, FaceSpec>, quarters = 0): Element[] =>
  list.map((b) => { const t = turn(b, quarters); return { from: [t[0], t[1], t[2]], to: [t[3], t[4], t[5]], faces: tex }; });

const PLANTS: Record<string, Cross> = {
  dandelion: { tex: 'dandelion' }, poppy: { tex: 'poppy' }, cornflower: { tex: 'cornflower' }, oxeye_daisy: { tex: 'oxeye_daisy' }, azure_bluet: { tex: 'azure_bluet' },
  short_grass: { tex: 'short_grass', tint: 'grass' }, fern: { tex: 'fern', tint: 'grass' },
  cobweb: { tex: 'cobweb' }, dead_bush: { tex: 'dead_bush' }, red_mushroom: { tex: 'red_mushroom' }, brown_mushroom: { tex: 'brown_mushroom' }, wither_rose: { tex: 'wither_rose' },
  pink_tulip: { tex: 'pink_tulip' }, allium: { tex: 'allium' }, red_tulip: { tex: 'red_tulip' }, white_tulip: { tex: 'white_tulip' }, lily_of_the_valley: { tex: 'lily_of_the_valley' },
  // the places of the videos of events (1 Dec 2026): a river's bank
  sugar_cane: { tex: 'sugar_cane', tint: 'grass' },
};
const CUBES: Record<string, Record<Dir, FaceSpec>> = {
  dirt: all({ tex: 'dirt' }), stone: all({ tex: 'stone' }), cobblestone: all({ tex: 'cobblestone' }), oak_planks: all({ tex: 'oak_planks' }),
  spruce_planks: all({ tex: 'spruce_planks' }), stone_bricks: all({ tex: 'stone_bricks' }), bricks: all({ tex: 'bricks' }), white_wool: all({ tex: 'white_wool' }),
  gold_block: all({ tex: 'gold_block' }), diamond_block: all({ tex: 'diamond_block' }), redstone_block: all({ tex: 'redstone_block' }), snow_block: all({ tex: 'snow' }),
  iron_block: all({ tex: 'iron_block' }), coal_block: all({ tex: 'coal_block' }), lapis_block: all({ tex: 'lapis_block' }), emerald_block: all({ tex: 'emerald_block' }),
  obsidian: all({ tex: 'obsidian' }), sand: all({ tex: 'sand' }), glowstone: all({ tex: 'glowstone' }), packed_ice: all({ tex: 'packed_ice' }),
  hay_block: column('hay_block_side', 'hay_block_top'), bookshelf: column('bookshelf', 'oak_planks'),
  // a castle of a dark stone and dark wood (episode 2 of the series): the game's own textures, one picture a cube
  ...Object.fromEntries(['deepslate_bricks', 'deepslate_tiles', 'polished_deepslate', 'cobbled_deepslate', 'chiseled_deepslate', 'cracked_deepslate_bricks', 'chiseled_stone_bricks',
    'mossy_stone_bricks', 'cracked_stone_bricks', 'smooth_stone', 'dark_oak_planks', 'crimson_planks', 'polished_blackstone', 'polished_blackstone_bricks', 'gilded_blackstone',
    'red_nether_bricks', 'nether_bricks', 'amethyst_block', 'crying_obsidian'].map((n) => [n, all({ tex: n })])),
  deepslate: column('deepslate', 'deepslate_top'),
  // the village of the first video (Takuto, «Dark JJ Sister Is Marrying JJ?!»): a house of cherry wood with white stone,
  // a house of white terracotta, a shop of concrete
  ...Object.fromEntries(['calcite', 'diorite', 'polished_diorite', 'andesite', 'polished_andesite', 'granite', 'mossy_cobblestone', 'gravel', 'cherry_planks', 'birch_planks',
    'quartz_bricks', 'clay', 'smooth_basalt', 'mud_bricks', 'pink_petals_block', 'jungle_planks'].filter((n) => n !== 'pink_petals_block').map((n) => [n, all({ tex: n })])),
  smooth_quartz: all({ tex: 'quartz_block_bottom' }), quartz_block: column('quartz_block_side', 'quartz_block_top'), quartz_pillar: column('quartz_pillar', 'quartz_pillar_top'),
  sandstone: { ...all({ tex: 'sandstone' }), up: { tex: 'sandstone_top' }, down: { tex: 'sandstone_bottom' } }, smooth_sandstone: all({ tex: 'sandstone_top' }),
  chiseled_bookshelf: { ...all({ tex: 'chiseled_bookshelf_side' }), up: { tex: 'chiseled_bookshelf_top' }, down: { tex: 'chiseled_bookshelf_top' }, north: { tex: 'chiseled_bookshelf_occupied' }, south: { tex: 'chiseled_bookshelf_occupied' } },
  composter: { ...all({ tex: 'composter_side' }), up: { tex: 'composter_compost' }, down: { tex: 'composter_bottom' } },
  // a town: its gardens, its market, the roofs of its tower
  pumpkin: column('pumpkin_side', 'pumpkin_top'), melon: column('melon_side', 'melon_top'),
  smoker: { ...all({ tex: 'smoker_side' }), up: { tex: 'smoker_top' }, down: { tex: 'smoker_bottom' }, south: { tex: 'smoker_front' } },
  ...Object.fromEntries(['tuff', 'polished_tuff', 'tuff_bricks', 'stone', 'dripstone_block', 'moss_block', 'mud', 'packed_mud', 'terracotta'].map((n) => [n, all({ tex: n })])),
  barrel: { ...all({ tex: 'barrel_side' }), up: { tex: 'barrel_top' }, down: { tex: 'barrel_bottom' } },
  // the places of the videos of events (series/tools/make-town9.py, 1 Dec 2026): a mine's ores, a bog, a witch's hut
  ...Object.fromEntries(['coal_ore', 'iron_ore', 'gold_ore', 'diamond_ore', 'redstone_ore', 'copper_ore', 'lapis_ore', 'emerald_ore', 'coarse_dirt', 'mangrove_planks'].map((n) => [n, all({ tex: n })])),
  podzol: { ...all({ tex: 'podzol_side' }), up: { tex: 'podzol_top' }, down: { tex: 'dirt' } },
  crafting_table: { ...all({ tex: 'crafting_table_side' }), up: { tex: 'crafting_table_top' }, down: { tex: 'oak_planks' }, north: { tex: 'crafting_table_front' }, south: { tex: 'crafting_table_front' } },
  grass_block: {
    ...all({ tex: 'grass_block_side', overlay: 'grass_block_side_overlay', overlayTint: 'grass' }),
    up: { tex: 'grass_block_top', tint: 'grass' }, down: { tex: 'dirt' },
  },
};
const MORE_STEPS: Record<string, string> = { brick: 'bricks', stone: 'stone', granite: 'granite', mud_brick: 'mud_bricks', tuff_brick: 'tuff_bricks', cherry: 'cherry_planks', birch: 'birch_planks', smooth_quartz: 'quartz_block_bottom', quartz: 'quartz_block_side', diorite: 'diorite', polished_diorite: 'polished_diorite', andesite: 'andesite', calcite: 'calcite', smooth_sandstone: 'sandstone_top', mossy_cobblestone: 'mossy_cobblestone', dark_oak: 'dark_oak_planks', deepslate_brick: 'deepslate_bricks', deepslate_tile: 'deepslate_tiles', polished_deepslate: 'polished_deepslate', polished_blackstone_brick: 'polished_blackstone_bricks', crimson: 'crimson_planks' };
const STAIRS: Record<string, string> = { oak_stairs: 'oak_planks', cobblestone_stairs: 'cobblestone', spruce_stairs: 'spruce_planks', stone_brick_stairs: 'stone_bricks', ...Object.fromEntries(Object.entries(MORE_STEPS).map(([k, t]) => [`${k}_stairs`, t])) };
const SLABS: Record<string, string> = { oak_slab: 'oak_planks', cobblestone_slab: 'cobblestone', spruce_slab: 'spruce_planks', stone_brick_slab: 'stone_bricks', ...Object.fromEntries(Object.entries(MORE_STEPS).map(([k, t]) => [`${k}_slab`, t])) };
/** woods with a log, a fence, a door and a trapdoor of their own */
// (jungle: the jungle of video 4, 4 Dec 2026; its log, planks, door, trapdoor and fence are the game's own pictures)
const WOODS = /^(oak|spruce|dark_oak|birch|cherry|jungle)$/;

/** The model of a block state. An unknown block is an error: a scene never gets a silent stand-in. */
export function blockModel(s: BlockState): BlockModel {
  const { name, props } = s;
  if (CUBES[name]) return { elements: [cube(CUBES[name])], solid: true };
  if (PLANTS[name]) return { cross: PLANTS[name] };
  // wool of any colour, and a carpet of it: a sixteenth of a block thick
  const wool = /^([a-z_]+)_(wool|concrete|terracotta)$/.exec(name), carpet = /^([a-z_]+)_carpet$/.exec(name);
  if (wool) return { elements: [cube(all({ tex: name }))], solid: true };
  if (carpet) return { elements: [{ from: [0, 0, 0], to: [16, 1, 16], faces: all({ tex: `${carpet[1]}_wool` }) }] };
  if (name === 'furnace') {
    const f = { ...all({ tex: 'furnace_side' }), up: { tex: 'furnace_top' }, down: { tex: 'furnace_top' }, [props.facing ?? 'south']: { tex: props.lit === 'true' ? 'furnace_front_on' : 'furnace_front' } };
    return { elements: [cube(f as Record<Dir, FaceSpec>)], solid: true };
  }
  if (name === 'carved_pumpkin' || name === 'jack_o_lantern') {
    // a pumpkin with a face on the side it looks to (a scarecrow's head)
    const f = { ...all({ tex: 'pumpkin_side' }), up: { tex: 'pumpkin_top' }, down: { tex: 'pumpkin_top' }, [props.facing ?? 'south']: { tex: name } };
    return { elements: [cube(f as Record<Dir, FaceSpec>)], solid: true };
  }
  // a wall of stone: a post in the middle of its block, a little wider than a fence and lower (the game's post 8x16x8)
  const wall = /^(cobblestone|mossy_cobblestone|stone_brick|brick|andesite|diorite)_wall$/.exec(name);
  if (wall) { const t = wall[1] === 'stone_brick' ? 'stone_bricks' : wall[1] === 'brick' ? 'bricks' : wall[1]; return { stand: 16, elements: [{ from: [4, 0, 4], to: [12, 16, 12], faces: all({ tex: t }) }] }; }
  const fence = /^([a-z_]+)_fence$/.exec(name);
  if (fence && WOODS.test(fence[1])) return { elements: [{ from: [6, 0, 6], to: [10, 16, 10], faces: all({ tex: `${fence[1]}_planks` }) }] };
  // flat on the ground: a lily pad on water, a rail (its picture runs north to south)
  if (name === 'lily_pad') return { elements: [{ from: [0, 0, 0], to: [16, 0.25, 16], faces: { up: { tex: 'lily_pad', tint: 'grass' }, down: { tex: 'lily_pad', tint: 'grass' } } }] };
  if (name === 'rail') {
    // the picture of a rail runs north to south and a face's picture does not turn here: a rail east to west is drawn
    // of boxes (two iron bars along x on sleepers of spruce across it; the tunnel of video 9 showed its sleepers along
    // the way, 1 Dec 2026)
    if (props.shape === 'east_west') {
      const iron: FaceSpec = { tex: 'iron_block' }, wood: FaceSpec = { tex: 'spruce_planks' };
      const sleepers = [1, 5, 9, 13].map((x): Element => ({ from: [x, 0, 1], to: [x + 2, 0.5, 15], faces: all(wood) }));
      return { elements: [...sleepers, { from: [0, 0.5, 3], to: [16, 1, 4], faces: all(iron) }, { from: [0, 0.5, 12], to: [16, 1, 13], faces: all(iron) }] };
    }
    const r: FaceSpec = { tex: 'rail' };
    return { elements: [{ from: [0, 0, 0], to: [16, 1, 16], faces: { up: r, down: r } }] };
  }
  // a witch's things: a cauldron (four walls round a floor three sixteenths up), a brewing stand (a base and a rod)
  if (name === 'cauldron') {
    const side: FaceSpec = { tex: 'cauldron_side' }, top: FaceSpec = { tex: 'cauldron_top' }, inner: FaceSpec = { tex: 'cauldron_inner' };
    const wall = (b: Box): Element => ({ from: [b[0], b[1], b[2]], to: [b[3], b[4], b[5]], faces: { ...all(side), up: top, down: { tex: 'cauldron_bottom' } } });
    return { solid: false, elements: [
      { from: [2, 3, 2], to: [14, 4, 14], faces: { ...all(inner), down: { tex: 'cauldron_bottom' } } },
      wall([0, 0, 0, 2, 16, 16]), wall([14, 0, 0, 16, 16, 16]), wall([2, 0, 0, 14, 16, 2]), wall([2, 0, 14, 14, 16, 16]),
    ] };
  }
  if (name === 'brewing_stand') {
    return { elements: [
      { from: [1, 0, 1], to: [15, 2, 15], faces: all({ tex: 'brewing_stand_base' }) },
      { from: [7, 0, 7], to: [9, 14, 9], faces: all({ tex: 'brewing_stand', uv: [7, 2, 9, 16] }) },
    ] };
  }
  if (name === 'torch') {
    const side: FaceSpec = { tex: 'torch', uv: [7, 6, 9, 16] };
    return { elements: [{ from: [7, 0, 7], to: [9, 10, 9], faces: { north: side, south: side, west: side, east: side, up: { tex: 'torch', uv: [7, 6, 9, 8] }, down: { tex: 'torch', uv: [7, 14, 9, 16] } } }] };
  }
  const log = /^(?:stripped_)?([a-z_]+)_log$/.exec(name);
  if (log && WOODS.test(log[1])) {
    const axis = props.axis ?? 'y';
    const side: FaceSpec = { tex: name }, end: FaceSpec = { tex: `${name}_top` };
    const f = axis === 'y' ? { ...all(side), up: end, down: end } : axis === 'x' ? { ...all(side), east: end, west: end } : { ...all(side), north: end, south: end };
    return { elements: [cube(f)], solid: true };
  }
  if (/^(oak|spruce|dark_oak|birch|jungle)_leaves$/.test(name)) return { elements: [cube(all({ tex: name, tint: name === 'spruce_leaves' ? 'spruce' : name === 'birch_leaves' ? 'birch' : 'foliage' }))] };
  // the pink leaves of a cherry are their own colour in the game, not the plains' green
  if (name === 'cherry_leaves' || name === 'azalea_leaves') return { elements: [cube(all({ tex: name }))] };
  // a plant in a flower pot: the pot of the game's model (6x6x6 of its picture) and the plant over it, smaller
  const potted = /^potted_([a-z_]+)$/.exec(name);
  if (potted && PLANTS[potted[1]]) {
    const side: FaceSpec = { tex: 'flower_pot', uv: [5, 10, 11, 16] }, top: FaceSpec = { tex: 'dirt', uv: [5, 5, 11, 11] }, bottom: FaceSpec = { tex: 'flower_pot', uv: [5, 5, 11, 11] };
    return { elements: [{ from: [5, 0, 5], to: [11, 6, 11], faces: { north: side, south: side, west: side, east: side, up: top, down: bottom } }], cross: PLANTS[potted[1]], crossLift: 4, crossSize: 0.75 };
  }
  // a bed as blocks (the game draws its bed as a creature): a mattress 9 sixteenths high on short legs, red with a
  // white pillow at its head; `part` head or foot, `facing` the way its head points
  const bed = /^([a-z_]+)_bed$/.exec(name);
  if (bed) {
    const wool: FaceSpec = { tex: `${bed[1]}_wool` }, white: FaceSpec = { tex: 'white_wool' }, wood: FaceSpec = { tex: 'oak_planks' };
    const els: Element[] = [{ from: [0, 3, 0], to: [16, 9, 16], faces: all(wool) }];
    for (const [x, z] of [[0, 0], [13, 0], [0, 13], [13, 13]]) els.push({ from: [x, 0, z], to: [x + 3, 3, z + 3], faces: all(wood) });
    if (props.part === 'head') els.push(...boxes([[2, 9, 1, 14, 11, 7]], all(white), QUARTERS[props.facing ?? 'north']));
    return { stand: 9, elements: els };
  }
  if (name === 'glass') return { elements: [cube(all({ tex: 'glass' }))], joins: true };
  if (/^[a-z_]+_stained_glass$/.test(name)) return { elements: [cube(all({ tex: name }))], joins: true };
  // a pane and iron bars: a sheet two sixteenths thick across the middle of the block, along x or along z (no joints)
  const pane = /^(glass|[a-z_]+_stained_glass)_pane$/.exec(name);
  if (pane || name === 'iron_bars') {
    const wide: FaceSpec = { tex: pane ? pane[1] : 'iron_bars' }, edge: FaceSpec = pane ? { tex: `${name}_top`, uv: [7, 0, 9, 16] } : { tex: 'iron_bars', uv: [7, 0, 9, 16] };
    const alongX = (props.axis ?? 'x') === 'x';
    return alongX ? { elements: [{ from: [0, 0, 7], to: [16, 16, 9], faces: { north: wide, south: wide, west: edge, east: edge, up: edge, down: edge } }] }
      : { elements: [{ from: [7, 0, 0], to: [9, 16, 16], faces: { west: wide, east: wide, north: edge, south: edge, up: edge, down: edge } }] };
  }
  // a lantern standing on the floor or hanging from a chain (hanging=true), as the game models it
  if (name === 'lantern' || name === 'soul_lantern') {
    const up = props.hanging === 'true' ? 1 : 0;
    const side: FaceSpec = { tex: name, uv: [0, 2, 6, 9] }, top: FaceSpec = { tex: name, uv: [0, 9, 6, 15] };
    const capSide: FaceSpec = { tex: name, uv: [1, 0, 5, 2] }, capTop: FaceSpec = { tex: name, uv: [1, 10, 5, 14] };
    const els: Element[] = [
      { from: [5, up, 5], to: [11, 7 + up, 11], faces: { north: side, south: side, west: side, east: side, up: top, down: top } },
      { from: [6, 7 + up, 6], to: [10, 9 + up, 10], faces: { north: capSide, south: capSide, west: capSide, east: capSide, up: capTop } },
    ];
    const link: FaceSpec = { tex: 'iron_chain', uv: [1, 0, 2, 6] };
    if (up) els.push({ from: [7.5, 10, 7.5], to: [8.5, 16, 8.5], faces: { north: link, south: link, west: link, east: link } });
    return { elements: els };
  }
  if (name === 'chain' || name === 'iron_chain') {
    const f: FaceSpec = { tex: 'iron_chain', uv: [0, 0, 3, 16] };
    return { elements: [{ from: [6.5, 0, 6.5], to: [9.5, 16, 9.5], faces: { north: f, south: f, west: f, east: f } }] };
  }
  // a candle of any colour, one standing in the middle of its block
  if (/^([a-z_]+_)?candle$/.test(name)) {
    const side: FaceSpec = { tex: name, uv: [0, 8, 2, 14] }, top: FaceSpec = { tex: name, uv: [0, 6, 2, 8] }, wick: FaceSpec = { tex: name, uv: [0, 5, 1, 6] };
    return { elements: [{ from: [7, 0, 7], to: [9, 6, 9], faces: { north: side, south: side, west: side, east: side, up: top, down: top } },
      { from: [7.5, 6, 7.5], to: [8.5, 7, 8.5], faces: { north: wick, south: wick, west: wick, east: wick } }] };
  }
  // a trapdoor shut on the floor (half=bottom) or flush with the top of its block (half=top: the lid of a hatch)
  const trap = /^([a-z_]+)_trapdoor$/.exec(name);
  if (trap && WOODS.test(trap[1])) {
    const topHalf = props.half === 'top', f: FaceSpec = { tex: name }, e: FaceSpec = { tex: name, uv: [0, 0, 16, 3] };
    if (props.open === 'true') {
      // an open trapdoor stands up against the side of its block opposite to where it faces (as a door's leaf)
      const t = turn([0, 0, 13, 16, 16, 16], QUARTERS[props.facing ?? 'north']), alongX = QUARTERS[props.facing ?? 'north'] % 2 === 0;
      return { elements: [{ from: [t[0], t[1], t[2]], to: [t[3], t[4], t[5]], faces: { north: alongX ? f : e, south: alongX ? f : e, west: alongX ? e : f, east: alongX ? e : f, up: e, down: e } }] };
    }
    return { stand: topHalf ? 16 : 3, elements: [{ from: [0, topHalf ? 13 : 0, 0], to: [16, topHalf ? 16 : 3, 16], faces: { up: f, down: f, north: e, south: e, west: e, east: e } }] };
  }
  // farmland (video 4, the pandas' garden): the game's model, 15 high like a path, the top dry or wet (moisture=7)
  if (name === 'farmland') return { stand: 15, elements: [{ from: [0, 0, 0], to: [16, 15, 16], faces: { ...all({ tex: 'dirt' }), up: { tex: props.moisture === '7' ? 'farmland_moist' : 'farmland' } } }] };
  // bamboo (video 4): the game's thick stalk (bamboo1_age1, 3x16x3 of bamboo_stalk) and its leaves on top as the game
  // draws them (leaves=small or large: two crossed planes of bamboo_small_leaves, bamboo_large_leaves). A stalk with
  // leaves is a plant to the check of a plan (crosses stop nothing); a bare stalk stops a body
  if (name === 'bamboo') {
    const side: FaceSpec = { tex: 'bamboo_stalk', uv: [0, 0, 3, 16] };
    const leaves = props.leaves === 'small' || props.leaves === 'large' ? { cross: { tex: `bamboo_${props.leaves}_leaves` } } : {};
    return { elements: [{ from: [6.5, 0, 6.5], to: [9.5, 16, 9.5], faces: { north: side, south: side, west: side, east: side, up: { tex: 'bamboo_stalk', uv: [13, 0, 16, 3] }, down: { tex: 'bamboo_stalk', uv: [13, 4, 16, 7] } } }], ...leaves };
  }
  if (name === 'dirt_path') return { stand: 15, elements: [{ from: [0, 0, 0], to: [16, 15, 16], faces: { ...all({ tex: 'dirt_path_side' }), up: { tex: 'dirt_path_top' }, down: { tex: 'dirt' } } }] };
  if (SLABS[name]) {
    const top = props.type === 'top';
    return { stand: top ? 16 : 8, elements: [{ from: [0, top ? 8 : 0, 0], to: [16, top ? 16 : 8, 16], faces: all({ tex: SLABS[name] }) }] };
  }
  if (STAIRS[name]) {
    // facing: the side the high half is on (the step climbs towards it), as in the game
    const top = props.half === 'top';
    const low: Box = top ? [0, 8, 0, 16, 16, 16] : [0, 0, 0, 16, 8, 16];
    const high: Box = top ? [0, 0, 0, 16, 8, 8] : [0, 8, 0, 16, 16, 8];
    return { stand: 16, elements: boxes([low, high], all({ tex: STAIRS[name] }), QUARTERS[props.facing ?? 'north']) };
  }
  const door = /^([a-z_]+)_door$/.exec(name);
  if (door && WOODS.test(door[1])) {
    // a leaf three sixteenths thick on the side of the block opposite to where it faces; the picture on both wide sides
    const tex = props.half === 'upper' ? `${door[1]}_door_top` : `${door[1]}_door_bottom`;
    // an open door stands a quarter turn round
    const q = QUARTERS[props.facing ?? 'north'] + (props.open === 'true' ? 1 : 0);
    const t = turn([0, 0, 13, 16, 16, 16], q);
    const wide: FaceSpec = { tex, uv: [0, 0, 16, 16] }, edge: FaceSpec = { tex, uv: [0, 0, 3, 16] }, cap: FaceSpec = { tex, uv: [0, 0, 16, 3] };
    const alongX = q % 2 === 0;
    return { elements: [{ from: [t[0], t[1], t[2]], to: [t[3], t[4], t[5]], faces: {
      north: alongX ? wide : edge, south: alongX ? wide : edge, west: alongX ? edge : wide, east: alongX ? edge : wide, up: cap, down: cap,
    } }] };
  }
  if (name === 'cake') {
    const bites = Math.max(0, Math.min(6, Number(props.bites ?? 0)));
    const x0 = 1 + bites * 2;
    return { elements: [{ from: [x0, 0, 1], to: [15, 8, 15], faces: {
      up: { tex: 'cake_top' }, down: { tex: 'cake_bottom' }, north: { tex: 'cake_side' }, south: { tex: 'cake_side' }, east: { tex: 'cake_side' },
      west: { tex: bites ? 'cake_inner' : 'cake_side' },
    } }] };
  }
  if (name === 'cake_slice') {
    // a piece cut out of a cake: the cream on top, the crust outside, the cut sides
    const inner: FaceSpec = { tex: 'cake_inner' };
    return { elements: [{ from: [5, 0, 4], to: [11, 8, 12], faces: { up: { tex: 'cake_top' }, down: { tex: 'cake_bottom' }, north: { tex: 'cake_side' }, south: inner, west: inner, east: inner } }] };
  }
  if (name === 'cake_smashed') {
    // a dropped cake: a low broken half, a slice on its side, a puddle of cream and crumbs around
    const side: FaceSpec = { tex: 'cake_side' }, top: FaceSpec = { tex: 'cake_top' }, inner: FaceSpec = { tex: 'cake_inner' }, bottom: FaceSpec = { tex: 'cake_bottom' };
    const lump = (b: Box, cut: Dir): Element => ({ from: [b[0], b[1], b[2]], to: [b[3], b[4], b[5]], faces: { ...all(side), up: top, down: bottom, [cut]: inner } });
    return { elements: [
      { from: [0, 0, 1], to: [15, 0.6, 16], faces: { up: top } },
      lump([2, 0, 5, 11, 5, 14], 'east'),
      lump([10, 0, 1, 15, 3, 6], 'west'),
      { from: [12, 0, 9], to: [15, 7, 12], faces: { ...all(inner), up: side, east: top } },
      lump([0, 0, 0, 2, 2, 2], 'south'), lump([5, 0, 1, 7, 1.5, 3], 'east'), lump([13, 0, 13, 15, 2, 15], 'north'), lump([0, 0, 13, 2, 1.5, 15], 'east'),
    ] };
  }
  throw new Error(`блок: нет модели «${name}»`);
}

// ---------------------------------------------------------------- the grid

export class BlockGrid {
  private readonly cells = new Map<string, BlockState>();
  private readonly models = new Map<BlockState, BlockModel>();
  set(x: number, y: number, z: number, block: string | null): void {
    const k = `${x},${y},${z}`;
    if (block === null || block === 'air') { this.cells.delete(k); return; }
    const s = parseBlock(block);
    this.models.set(s, blockModel(s));
    this.cells.set(k, s);
  }
  get(x: number, y: number, z: number): BlockState | undefined { return this.cells.get(`${x},${y},${z}`); }
  model(s: BlockState): BlockModel { return this.models.get(s)!; }
  solid(x: number, y: number, z: number): boolean { const s = this.get(x, y, z); return !!s && !!this.models.get(s)!.solid; }
  get size(): number { return this.cells.size; }
  *entries(): IterableIterator<[number, number, number, BlockState]> {
    for (const [k, s] of this.cells) { const [x, y, z] = k.split(',').map(Number); yield [x, y, z, s]; }
  }
  /** the highest block of a column, or null */
  top(x: number, z: number, from = 64, to = -64): number | null {
    for (let y = from; y >= to; y--) if (this.cells.has(`${x},${y},${z}`)) return y;
    return null;
  }
  bounds(): { min: [number, number, number]; max: [number, number, number] } {
    const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (const [x, y, z] of this.entries()) { min[0] = Math.min(min[0], x); min[1] = Math.min(min[1], y); min[2] = Math.min(min[2], z); max[0] = Math.max(max[0], x + 1); max[1] = Math.max(max[1], y + 1); max[2] = Math.max(max[2], z + 1); }
    return { min, max };
  }
}

/** Where one can stand: rectangles of cells [x0, z0, x1, z1] (inclusive) of blocks that carry (a solid cube, a path,
 *  a slab, stairs) with nothing that carries on top of them, merged greedily level by level. `y` is the block's level
 *  and `top` the height of its top in blocks (y for a whole cube, a sixteenth less for a path). The library gives
 *  them to the ground check as boxes hidden inside the blocks (the ground and a pit's floor in it, a hill's steps, the
 *  floor of a room under its ceiling). */
export function groundRects(grid: BlockGrid): { x0: number; z0: number; x1: number; z1: number; y: number; top: number }[] {
  const carries = (x: number, y: number, z: number): number => { const s = grid.get(x, y, z); if (!s) return 0; const m = grid.model(s); return m.solid ? 16 : m.stand ?? 0; };
  // by the height of the top in sixteenths of a block over level zero
  const levels = new Map<number, [number, number][]>();
  for (const [x, y, z] of grid.entries()) {
    const h = carries(x, y, z);
    if (h && !carries(x, y + 1, z)) { const k = (y - 1) * 16 + h; levels.set(k, [...(levels.get(k) ?? []), [x, z]]); }
  }
  const out: { x0: number; z0: number; x1: number; z1: number; y: number; top: number }[] = [];
  for (const k of [...levels.keys()].sort((a, b) => a - b)) {
    const cells = levels.get(k)!;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const [x, z] of cells) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
    const w = x1 - x0 + 1, d = z1 - z0 + 1;
    const free = new Uint8Array(w * d);
    for (const [x, z] of cells) free[(z - z0) * w + (x - x0)] = 1;
    for (let z = 0; z < d; z++) for (let x = 0; x < w; x++) {
      if (!free[z * w + x]) continue;
      let xe = x;
      while (xe + 1 < w && free[z * w + xe + 1]) xe++;
      let ze = z;
      grow: while (ze + 1 < d) { for (let i = x; i <= xe; i++) if (!free[(ze + 1) * w + i]) break grow; ze++; }
      for (let j = z; j <= ze; j++) for (let i = x; i <= xe; i++) free[j * w + i] = 0;
      out.push({ x0: x + x0, z0: z + z0, x1: xe + x0, z1: ze + z0, y: Math.ceil(k / 16) + 0, top: k / 16 });
    }
  }
  return out;
}

// ---------------------------------------------------------------- tiles of the atlas

/** The key of an atlas tile: the texture with what is baked into it (overlay, tints). */
export function tileKey(f: { tex: string; overlay?: string; tint?: Tint; overlayTint?: Tint }): string {
  return `${f.tex}${f.tint ? `#${f.tint}` : ''}${f.overlay ? `+${f.overlay}${f.overlayTint ? `#${f.overlayTint}` : ''}` : ''}`;
}
export function parseTileKey(key: string): { tex: string; tint?: Tint; overlay?: string; overlayTint?: Tint } {
  const [a, b] = key.split('+');
  const [tex, tint] = a.split('#');
  const [overlay, overlayTint] = (b ?? '').split('#');
  return { tex, ...(tint ? { tint: tint as Tint } : {}), ...(overlay ? { overlay } : {}), ...(overlayTint ? { overlayTint: overlayTint as Tint } : {}) };
}

/** Where a tile lies in the atlas: the corner of its 16 px picture in atlas pixels. */
export interface AtlasLayout { size: number; cell: number; pad: number; tiles: Record<string, [number, number]> }

/** Cells of 32 px: the 16 px tile in the middle, wrapped copies of itself around it. Mip levels down to one texel a
 *  cell then never mix two tiles, and a bilinear sample at a tile's edge reads the tile's own other edge. */
/** `prior`: the layout of the library built before this one. A tile it holds keeps its cell, a new tile takes a free
 *  one: the atlas is only added to. Laid out anew by the alphabet, one new block moved every tile after it, so the
 *  meshes of the scene and of every prop changed with nothing changed in them, and the whole film was drawn again
 *  (26 Nov 2026: three new props of the beach changed 44 meshes and the zone). The atlas grows (and every mesh with
 *  it) only when its cells run out. */
export function atlasLayout(keys: readonly string[], prior?: AtlasLayout): AtlasLayout {
  const sorted = [...new Set(keys)].sort();
  const cell = 32, pad = 8;
  const old = prior && prior.cell === cell && prior.pad === pad ? prior : undefined;
  let size = Math.max(64, old?.size ?? 0);
  while ((size / cell) ** 2 < sorted.length) size *= 2;
  const per = size / cell;
  const tiles: Record<string, [number, number]> = {}, taken = new Set<number>();
  for (const k of sorted) {
    const t = old?.tiles[k];
    if (!t) continue;
    tiles[k] = [t[0], t[1]];
    taken.add(((t[1] - pad) / cell) * per + (t[0] - pad) / cell);
  }
  let i = 0;
  for (const k of sorted) {
    if (tiles[k]) continue;
    while (taken.has(i)) i++;
    tiles[k] = [(i % per) * cell + pad, Math.floor(i / per) * cell + pad];
    taken.add(i);
  }
  return { size, cell, pad, tiles: Object.fromEntries(sorted.map((k) => [k, tiles[k]])) };
}

// ---------------------------------------------------------------- the mesh

/** `light` (with a light field): the game's light of every vertex, three numbers (the face's brightness by its way
 *  times the corner's darkness, the sky's level and the blocks' level, 0..15), for the game's way of lighting */
export interface BlockMesh { positions: number[]; normals: number[]; uvs: number[]; colors: number[]; indices: number[]; quads: number; light?: number[] }

/** Shade of a vertex of a solid face by how many of the three blocks around it are solid (0 to 3 open): sRGB values
 *  of the light kept (0.6, 0.75, 0.88 and all of it), as the mesh's vertex colours are read. */
export const CORNER_SHADE = [0.8, 0.88, 0.945, 1] as const;

/** every tile key the grid's models use */
export function gridTiles(grid: BlockGrid): string[] {
  const keys = new Set<string>();
  for (const [, , , s] of grid.entries()) {
    const m = grid.model(s);
    if (m.cross) keys.add(tileKey(m.cross));
    for (const e of m.elements ?? []) for (const f of Object.values(e.faces)) keys.add(tileKey(f));
  }
  return [...keys];
}

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

/** The corners of a cuboid's face as its viewer sees them (top left, top right, bottom right, bottom left) and the
 *  default part of the tile for it, as the game lays textures on a cuboid. */
function faceQuad(d: Dir, a: readonly number[], b: readonly number[]): { c: [number, number, number][]; uv: [number, number, number, number] } {
  const [x0, y0, z0] = a, [x1, y1, z1] = b;
  switch (d) {
    case 'south': return { c: [[x0, y1, z1], [x1, y1, z1], [x1, y0, z1], [x0, y0, z1]], uv: [x0, 16 - y1, x1, 16 - y0] };
    case 'north': return { c: [[x1, y1, z0], [x0, y1, z0], [x0, y0, z0], [x1, y0, z0]], uv: [16 - x1, 16 - y1, 16 - x0, 16 - y0] };
    case 'east': return { c: [[x1, y1, z1], [x1, y1, z0], [x1, y0, z0], [x1, y0, z1]], uv: [16 - z1, 16 - y1, 16 - z0, 16 - y0] };
    case 'west': return { c: [[x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [x0, y0, z0]], uv: [z0, 16 - y1, z1, 16 - y0] };
    case 'up': return { c: [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], uv: [x0, z0, x1, z1] };
    default: return { c: [[x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [x0, y0, z0]], uv: [x0, 16 - z1, x1, 16 - z0] };
  }
}

/** The mesh of a grid. `origin` is the block the mesh's zero stands on (the mesh of a single prop is built around its
 *  own middle); `scale` studs per block. */
export function meshGrid(grid: BlockGrid, atlas: AtlasLayout, o: { origin?: [number, number, number]; scale?: number; shade?: boolean; light?: LightField } = {}): BlockMesh {
  const out: BlockMesh = { positions: [], normals: [], uvs: [], colors: [], indices: [], quads: 0, ...(o.light ? { light: [] } : {}) };
  const field = o.light;
  /** the game's light of a face: flat (its way, the levels of one cell) or per corner (smooth lighting of a cube) */
  let game: number[][] = [];
  const flat = (shade: number, cell: [number, number, number], own: number) => {
    const [sky, blk] = field!.at(cell[0], cell[1], cell[2]);
    const v = [shade, sky, Math.max(blk, own)];
    game = [v, v, v, v];
  };
  const S = (o.scale ?? BLOCK) / 16, org = o.origin ?? [0, 0, 0];
  const quad = (c: [number, number, number][], n: readonly number[], key: string, uv: [number, number, number, number], shade: number[]) => {
    const t = atlas.tiles[key];
    if (!t) throw new Error(`атлас: нет плитки «${key}»`);
    const base = out.positions.length / 3;
    for (const p of c) { out.positions.push(r4(p[0] * S), r4(p[1] * S), r4(p[2] * S)); out.normals.push(n[0], n[1], n[2]); }
    const u0 = (t[0] + uv[0]) / atlas.size, v0 = (t[1] + uv[1]) / atlas.size, u1 = (t[0] + uv[2]) / atlas.size, v1 = (t[1] + uv[3]) / atlas.size;
    out.uvs.push(u0, v0, u1, v0, u1, v1, u0, v1);
    for (const s of shade) out.colors.push(s, s, s);
    if (out.light) for (const v of game) out.light.push(r4(v[0]), r4(v[1]), r4(v[2]));
    // the diagonal runs between the two lighter corners, so a shaded corner fades evenly on both triangles
    if (shade[0] + shade[2] >= shade[1] + shade[3]) out.indices.push(base, base + 3, base + 2, base, base + 2, base + 1);
    else out.indices.push(base + 1, base, base + 3, base + 1, base + 3, base + 2);
    out.quads++;
  };
  for (const [bx, by, bz, s] of grid.entries()) {
    const m = grid.model(s);
    const ox = (bx - org[0]) * 16, oy = (by - org[1]) * 16, oz = (bz - org[2]) * 16;
    if (m.cross) {
      const key = tileKey(m.cross);
      // two planes corner to corner, each with both of its sides; the normal looks up, so a plant takes the light of
      // the ground it grows on from either side, as the game draws plants without a shade of their own
      const d = 0.8 * (m.crossSize ?? 1), lo = 8 - 8 * d, hi = 8 + 8 * d, lift = m.crossLift ?? 0, top = 16 * (m.crossSize ?? 1);
      const planes: [number, number, number, number][] = [[lo, lo, hi, hi], [hi, hi, lo, lo], [lo, hi, hi, lo], [hi, lo, lo, hi]];
      // the game draws a plant without a shade of its way, in the light of its own cell
      if (field) flat(1, [bx, by, bz], emission(s));
      for (const [xa, za, xb, zb] of planes) {
        const c: [number, number, number][] = [[ox + xa, oy + lift + top, oz + za], [ox + xb, oy + lift + top, oz + zb], [ox + xb, oy + lift, oz + zb], [ox + xa, oy + lift, oz + za]];
        quad(c, [0, 1, 0], key, [0, 0, 16, 16], [1, 1, 1, 1]);
      }
      if (!m.elements) continue;
    }
    for (const e of m.elements ?? []) {
      const whole = e.from[0] === 0 && e.from[1] === 0 && e.from[2] === 0 && e.to[0] === 16 && e.to[1] === 16 && e.to[2] === 16;
      for (const d of DIRS) {
        const f = e.faces[d];
        if (!f) continue;
        const n = NORMAL[d];
        // a face on the block's boundary towards a solid cube is never seen; glass does not draw towards glass
        const onEdge = d === 'down' ? e.from[1] === 0 : d === 'up' ? e.to[1] === 16 : d === 'north' ? e.from[2] === 0 : d === 'south' ? e.to[2] === 16 : d === 'west' ? e.from[0] === 0 : e.to[0] === 16;
        if (onEdge && grid.solid(bx + n[0], by + n[1], bz + n[2])) continue;
        if (onEdge && m.joins && grid.get(bx + n[0], by + n[1], bz + n[2])?.name === s.name) continue;
        const q = faceQuad(d, e.from, e.to);
        if (field) {
          if (whole && m.solid) game = smooth(field, [bx, by, bz], d, q.c, emission(s));
          // a face on the block's edge sees the cell it looks into, one inside the block its own cell
          else flat(FACE_LIGHT[d], onEdge ? [bx + n[0], by + n[1], bz + n[2]] : [bx, by, bz], emission(s));
        }
        let shade = [1, 1, 1, 1];
        if (whole && m.solid && o.shade !== false) {
          shade = q.c.map((p) => {
            // the two blocks beside this corner in the layer in front of the face, and the one diagonal to it
            const sx = p[0] === 16 ? 1 : -1, sy = p[1] === 16 ? 1 : -1, sz = p[2] === 16 ? 1 : -1;
            const t1: [number, number, number] = n[0] ? [n[0], sy, 0] : n[1] ? [sx, n[1], 0] : [sx, 0, n[2]];
            const t2: [number, number, number] = n[0] ? [n[0], 0, sz] : n[1] ? [0, n[1], sz] : [0, sy, n[2]];
            const t3: [number, number, number] = n[0] ? [n[0], sy, sz] : n[1] ? [sx, n[1], sz] : [sx, sy, n[2]];
            const a = grid.solid(bx + t1[0], by + t1[1], bz + t1[2]) ? 1 : 0, b = grid.solid(bx + t2[0], by + t2[1], bz + t2[2]) ? 1 : 0;
            const cnr = grid.solid(bx + t3[0], by + t3[1], bz + t3[2]) ? 1 : 0;
            return CORNER_SHADE[a && b ? 0 : 3 - (a + b + cnr)];
          });
        }
        quad(q.c.map((p) => [ox + p[0], oy + p[1], oz + p[2]]), n, tileKey(f), f.uv ?? q.uv, shade);
      }
    }
  }
  return out;
}

/** Smooth lighting of a face of a whole cube, as the game does it: per corner, the four cells of the layer in front of
 *  the face around the corner (the one in front, the two beside the corner, the diagonal; the diagonal is shut when
 *  both beside it are); their darkness gives the corner's shade, the average of their levels its light, a cell that
 *  holds no light at all taking the level of the one in front. A shining cube is as bright as its own light. */
function smooth(f: LightField, b: [number, number, number], d: Dir, corners: [number, number, number][], own: number): number[][] {
  const n = NORMAL[d];
  const F: [number, number, number] = [b[0] + n[0], b[1] + n[1], b[2] + n[2]];
  const front = f.at(F[0], F[1], F[2]);
  return corners.map((p) => {
    const sx = p[0] === 16 ? 1 : -1, sy = p[1] === 16 ? 1 : -1, sz = p[2] === 16 ? 1 : -1;
    // the two directions along the face towards this corner
    const u: [number, number, number] = n[0] ? [0, sy, 0] : [sx, 0, 0];
    const v: [number, number, number] = n[2] ? [0, sy, 0] : [0, 0, sz];
    const S1: [number, number, number] = [F[0] + u[0], F[1] + u[1], F[2] + u[2]], S2: [number, number, number] = [F[0] + v[0], F[1] + v[1], F[2] + v[2]];
    const C: [number, number, number] = [F[0] + u[0] + v[0], F[1] + u[1] + v[1], F[2] + u[2] + v[2]];
    const a = f.opaque(...S1), c2 = f.opaque(...S2), cn = f.opaque(...C);
    const ao = cornerOcclusion(a, c2, cn, f.opaque(...F));
    const lv = (q: [number, number, number]) => { const r = f.raw(...q); return f.opaque(...q) || (!r[0] && !r[1]) ? front : r; };
    const l1 = lv(S1), l2 = lv(S2), lc = a && c2 ? l1 : lv(C);
    const sky = (front[0] + l1[0] + l2[0] + lc[0]) / 4, blk = (front[1] + l1[1] + l2[1] + lc[1]) / 4;
    return [FACE_LIGHT[d] * ao, sky, Math.max(blk, own)];
  });
}
