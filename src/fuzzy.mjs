import { Worker } from 'node:worker_threads';

export function fuzzySuggestion(text, query) {
  if (!text || text.length > 65536 || query.length > 2048) return Promise.resolve(null);
  return new Promise(resolve => {
    const worker = new Worker(new URL('./fuzzy-worker.mjs', import.meta.url), {
      workerData: { text, query }, resourceLimits: { maxOldGenerationSizeMb: 32, maxYoungGenerationSizeMb: 8, stackSizeMb: 2 }, env: {}
    });
    let finished = false;
    const finish = value => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      void worker.terminate().then(() => resolve(value), () => resolve(null));
    };
    const timer = setTimeout(() => finish(null), 1000);
    worker.once('message', finish);
    worker.once('error', () => finish(null));
    worker.once('exit', () => finish(null));
  });
}
