// Reads a model in a thread of its own, so a large one never holds up the printers, the cameras or the page.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { readParts } from './plate.js';
import { UserError } from './errors.js';

/** Like readParts, beside everything else. Two at a time: each can need a lot of memory. */
const waiting = []; let busy = 0;
export async function partsBeside(file, name, plate = 1) {
  if (busy >= 2) await new Promise(ok => waiting.push(ok)); else busy++;
  try {
    return await new Promise((ok, no) => {
      const w = new Worker(new URL(import.meta.url), { workerData: { printBenchParts: { file, name, plate } }, resourceLimits: { maxOldGenerationSizeMb: 2048 } });
      w.once('message', r => (r.parts ? ok(r.parts) : no(r.say ? new UserError(r.say) : new Error(r.error))));
      w.once('error', e => no(e.code === 'ERR_WORKER_OUT_OF_MEMORY' ? new UserError('This model is too large to show here. It can still be sliced.') : e));
      w.once('exit', () => no(new Error('Reading the model stopped early.')));
    });
  } finally { const next = waiting.shift(); if (next) next(); else busy--; }
}

if (!isMainThread && workerData?.printBenchParts) {
  const { file, name, plate } = workerData.printBenchParts;
  readParts(file, name, plate).then(parts => parentPort.postMessage({ parts }, parts.flatMap(p => [p.verts.buffer, p.tris.buffer, ...(p.tint ? [p.tint.buffer] : [])])),
    e => parentPort.postMessage(e instanceof UserError ? { say: e.message } : { error: e.stack || e.message }));
}
