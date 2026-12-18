import { parentPort, workerData } from 'node:worker_threads';
import { runFuzzySearch, getSimilarityRatio } from './vendor/fuzzySearchCore.ts';

const { text, query } = workerData;
const { result } = runFuzzySearch(text, query);
parentPort.postMessage({ closest: result.value.slice(0, 2048), similarity: getSimilarityRatio(query, result.value) });
