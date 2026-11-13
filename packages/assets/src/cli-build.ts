// node packages/assets/src/cli-build.ts --dump DIR --out LIB --zone ID --set NAME [--place FILE] [--char Lund=dad] [--mesh rbxassetid://N=CACHEKEY]
import { buildFromDumps } from './build-from-dump.ts';
import { writeManifest } from './manifest.ts';

function args(name: string): string[] {
  const out: string[] = [];
  process.argv.forEach((a, i) => { if (a === name && process.argv[i + 1]) out.push(process.argv[i + 1]); });
  return out;
}
const one = (name: string, def?: string) => args(name)[0] ?? def ?? (() => { throw new Error(`нужен ${name}`); })();
const pairs = (name: string) => Object.fromEntries(args(name).map((x) => { const i = x.indexOf('='); return [x.slice(0, i), x.slice(i + 1)]; }));

const rep = await buildFromDumps({
  dumpDir: one('--dump'), out: one('--out'), zone: one('--zone'), stateSet: one('--set'), place: one('--place', 'library/scene/hub-v003.rbxl'),
  characters: pairs('--char'), meshCache: pairs('--mesh'),
  fonts: { 'Montserrat-Black.ttf': 'Montserrat-Black.ttf', 'Montserrat-Bold.ttf': 'Montserrat-Bold.ttf' },
});
writeManifest(one('--out'));
console.log(JSON.stringify(rep, null, 1));
