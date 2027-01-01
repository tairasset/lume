/** Распознаватель: получает звук 16 кГц, отвечает словами с секундами. Собирается отдельно (tools/build-listener.mjs). */
import * as ort from 'onnxruntime-web/wasm';
import { BINS, fbank } from './fbank';

export interface Heard { text: string; start: number; end: number }
type Init = { wasm: ArrayBuffer; model: ArrayBuffer; tokens: string };
type Job = { id: number; samples: Float32Array };

let session: ort.InferenceSession;
let tokens: string[] = [];
/** Один кадр ответа модели, секунд. */
const STEP = 0.04;

async function listen(samples: Float32Array): Promise<Heard[]> {
  const { data, frames } = fbank(samples);
  const [signal, length] = session.inputNames as [string, string];
  const out = await session.run({
    [signal]: new ort.Tensor('float32', data, [1, BINS, frames]),
    [length]: new ort.Tensor('int64', BigInt64Array.of(BigInt(frames)), [1]),
  });
  const logits = out[session.outputNames[0]!]!;
  const [, steps, size] = logits.dims as [number, number, number];
  const p = logits.data as Float32Array;
  const words: Heard[] = [];
  let last = -1;
  for (let t = 0; t < steps; t++) {
    let best = 0;
    for (let k = 1; k < size; k++) if (p[t * size + k]! > p[t * size + best]!) best = k;
    if (best !== last && best !== size - 1) {
      const piece = tokens[best] ?? '';
      const word = words[words.length - 1];
      if (piece.startsWith('▁') || !word) words.push({ text: piece.replace('▁', ''), start: t * STEP, end: (t + 1) * STEP });
      else { word.text += piece; word.end = (t + 1) * STEP; }
    }
    last = best;
  }
  return words.filter((w) => w.text);
}

self.onmessage = async ({ data }: MessageEvent<Init | Job>) => {
  if ('model' in data) {
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmBinary = data.wasm;
    tokens = data.tokens.split('\n').map((l) => l.slice(0, l.lastIndexOf(' ')));
    session = await ort.InferenceSession.create(new Uint8Array(data.model), { executionProviders: ['wasm'] });
    return self.postMessage({ id: 0 });
  }
  try { self.postMessage({ id: data.id, words: await listen(data.samples) }); }
  catch (e) { self.postMessage({ id: data.id, error: String(e) }); }
};
