// A thread for «пересчитать» (corridors-measure.ts): the reference is measured for many minutes, so the window's process
// stays free; the machine's heavy slot is held for the whole measurement (one heavy task at a time).
import { parentPort, workerData } from 'node:worker_threads';
import { heavySlot } from '@sancho/platform';
import { measureReference, type MeasureOptions } from './corridors-measure.ts';
import { mediaTools } from './tools.ts';

const o = workerData as Omit<MeasureOptions, 'onSpan'>;
try {
  const slot = await heavySlot('пересчёт образца', { gb: 1, onWait: (why) => parentPort!.postMessage({ wait: why }) });
  try {
    const rc = await measureReference(mediaTools(), { ...o, onSpan: (s) => parentPort!.postMessage({ span: s }) });
    parentPort!.postMessage({ result: { measurer: rc.measurer.sha256, reference: rc.reference.id } });
  } finally { slot.release(); }
} catch (e) {
  parentPort!.postMessage({ error: String((e as Error).message) });
}
