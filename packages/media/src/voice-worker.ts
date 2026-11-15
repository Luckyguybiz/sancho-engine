// A thread for the two operations of the voice step that hold the processor (voice-ops.ts: the pace and the check run
// the bundled programs to the end): the window's process stays free while one runs.
import { parentPort, workerData } from 'node:worker_threads';
import { voicePace, voiceCheck } from './voice-ops.ts';

const { op, dir, o } = workerData as { op: 'pace' | 'check'; dir: string; o: Record<string, unknown> };
try {
  parentPort!.postMessage({ result: op === 'pace' ? voicePace(dir, o) : voiceCheck(dir, o) });
} catch (e) {
  parentPort!.postMessage({ error: String((e as Error).message) });
}
