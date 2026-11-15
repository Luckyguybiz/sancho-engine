// Where the engine reads the data a build needs besides the episode (DEFECTS E19, desktop 14 Nov): the installed program
// has its working folder (the episodes) and the asset library (libraryDir(), SANCHO_LIBRARY), nothing of the project.
// Each file is looked for in the library first; a source tree falls back to the project folder (the factory's copy, until
// the library carries it). The shot rules are code: they come with the engine's version.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { libraryDir } from '@sancho/assets/library-dir';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** library path, and the project path of a source tree */
export const DATA_FILES = {
  poses: ['poses/poses.json', 'orchestration/sancho-engine/tools/staging-lib/poses/poses.json'],
  enginePoses: ['poses/engine-poses.json', 'orchestration/sancho-engine/tools/staging-lib/poses.json'],
  emotions: ['cast/emotions.json', 'library/cast/emotions.json'],
  characters: ['cast/characters.json', 'library/cast/characters.json'],
  facesExtra: ['warehouse/faces-extra.json', 'orchestration/sancho-engine/tools/warehouse/faces-extra.json'],
  warehouseCatalog: ['catalog/warehouse.json', 'library/warehouse/catalog.json'],
  audioCatalog: ['audio/sources-catalog.json', 'library/audio/sources-catalog.json'],
} as const;
export type DataKey = keyof typeof DATA_FILES;

/** the file of a kind of data: the library's, else the project's (a source tree); an error names both places */
export function dataFile(key: DataKey, projectRoot: string): string {
  const [inLib, inProject] = DATA_FILES[key];
  const lib = path.join(libraryDir(), inLib);
  if (fs.existsSync(lib)) return lib;
  const p = path.join(projectRoot, inProject);
  if (fs.existsSync(p)) return p;
  throw new Error(`4.2: нет данных ${key}: ни ${lib} в библиотеке ассетов, ни ${p}`);
}

/** the shot rules of the engine (a snapshot of shots.py's rules.json, now the engine's own: they change with the code) */
export const SHOT_RULES_FILE = path.join(HERE, '..', 'data', 'shots-rules.json');

/** the caption font: the file media carries in its package (the same Montserrat Black as the project's library/fonts) */
export const CAPTION_FONT = fileURLToPath(new URL('../../media/fonts/Montserrat-Black.ttf', import.meta.url));

/** the reference of the acceptance 1.2 and the transcripts of the reference videos (2.5) in the asset library (audit K-4:
 *  the installed program had neither and both checks went silent) */
export const REF_LIBRARY = { video: 'refs/reference.mp4', transcripts: 'refs/transcripts' } as const;
