/** Голос Kokoro: получает предложения, отвечает звуком 24 кГц и временем каждого слова. Собирается отдельно (tools/build-speaker.mjs). */
import * as ort from 'onnxruntime-web/wasm';
import { phonemize } from 'phonemizer';
import { pronounce, type Said } from './phonemes';

export interface SpeakerInit { wasm: ArrayBuffer; model: ArrayBuffer; vocab: Record<string, number>; voices: Record<string, ArrayBuffer> }
export interface SpeakerJob { id: number; voice: string; text: string }
/** Слова: [начало, конец] в тексте и [с, по] в звуке, мс. */
export interface SpeakerReply { id: number; pcm?: Float32Array; words?: [number, number, number, number][]; error?: string }

const RATE = 24000;
/** Один шаг длительности модели, отсчётов. */
const FRAME = 600;
const LIMIT = 480;
let session: ort.InferenceSession;
let vocab: Record<string, number> = {};
let voices: Record<string, Float32Array> = {};
const espeak = async (t: string) => (await phonemize(t, 'en-us')).join(' ');

async function utter(said: Said[], voice: string): Promise<{ pcm: Float32Array; words: [number, number, number, number][] }> {
  const ids: number[] = [0];
  const spans = said.map((s) => { const from = ids.length; for (const c of s.phonemes) { const k = vocab[c]; if (k !== undefined) ids.push(k); } return [from, ids.length] as const; });
  ids.push(0);
  const style = voices[voice]!;
  const at = Math.min(ids.length - 2, style.length / 256 - 1) * 256;
  const out = await session.run({
    tokens: new ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]),
    style: new ort.Tensor('float32', style.slice(at, at + 256), [1, 256]),
    speed: new ort.Tensor('float32', Float32Array.of(1), [1]),
  });
  const pcm = out.audio!.data as Float32Array;
  const edges = [0];
  for (const d of out.duration!.data as Float32Array) edges.push(edges[edges.length - 1]! + d);
  const ms = (k: number) => Math.round((edges[k]! * FRAME * 1000) / RATE);
  // Пробел и знак после слова к его звучанию не относятся.
  const words = said.map((s, i): [number, number, number, number] => {
    const [a, b] = spans[i]!;
    const tail = /[^\p{L}ˈˌː]*$/u.exec(s.phonemes)![0].length;
    return [s.start, s.end, ms(a), Math.max(ms(a) + 40, ms(Math.max(a + 1, b - tail)))];
  });
  return { pcm, words };
}

async function speak(text: string, voice: string) {
  const said = await pronounce(text, espeak);
  const groups: Said[][] = [[]];
  let n = 0;
  for (const s of said) {
    if (n + s.phonemes.length > LIMIT) { groups.push([]); n = 0; }
    groups[groups.length - 1]!.push(s);
    n += s.phonemes.length;
  }
  const parts: Float32Array[] = [];
  const words: [number, number, number, number][] = [];
  let length = 0;
  for (const g of groups) {
    if (!g.length) continue;
    const r = await utter(g, voice);
    const shift = (length * 1000) / RATE;
    for (const [a, b, c, d] of r.words) if (b > a) words.push([a, b, Math.round(c + shift), Math.round(d + shift)]);
    parts.push(r.pcm);
    length += r.pcm.length;
  }
  const pcm = new Float32Array(length);
  let at = 0;
  for (const p of parts) { pcm.set(p, at); at += p.length; }
  return { pcm, words };
}

self.onmessage = async ({ data }: MessageEvent<SpeakerInit | SpeakerJob>) => {
  if ('model' in data) {
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmBinary = data.wasm;
    vocab = data.vocab;
    voices = Object.fromEntries(Object.entries(data.voices).map(([k, v]) => [k, new Float32Array(v)]));
    try { session = await ort.InferenceSession.create(new Uint8Array(data.model), { executionProviders: ['wasm'] }); self.postMessage({ id: 0 }); }
    catch (e) { self.postMessage({ id: 0, error: String(e) }); }
    return;
  }
  try { const r = await speak(data.text, data.voice); self.postMessage({ id: data.id, ...r }, { transfer: [r.pcm.buffer] }); }
  catch (e) { self.postMessage({ id: data.id, error: String(e) }); }
};
