// The measure of motion of a finished video against the goals of the reference (ADR 0012, decision 29):
//   node packages/backends/own/tools/motion-metric.ts VIDEO.mp4 [from seconds] [seconds]
import { motionMisses, motionOf } from '../src/motion-metric.ts';

const [file, from, dur] = process.argv.slice(2);
if (!file) { console.log('motion-metric.ts VIDEO.mp4 [с какой секунды] [сколько секунд]'); process.exit(2); }
const m = motionOf(file, from ? Number(from) : undefined, dur ? Number(dur) : undefined), miss = motionMisses(m);
console.log(JSON.stringify(m));
console.log(miss.length ? `мимо целей (${miss.length}):\n  ${miss.join('\n  ')}` : 'все цели динамики держатся');
