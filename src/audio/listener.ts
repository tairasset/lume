import { loadPack, packStored, storePack, type Pack } from '../core/pack';
import { decodeSlice, type Sound } from './decode';
import { RATE } from './fbank';
import type { HeardWord } from './align';

const PACK: Pack = { name: 'listener', parts: 2 };
export const listenerStored = () => packStored(PACK);

interface Reply { id: number; words?: { text: string; start: number; end: number }[]; error?: string }
class Ear {
  private waiting = new Map<number, { ok: (r: Reply) => void; bad: (e: Error) => void }>();
  private next = 1;
  private constructor(private worker: Worker) {
    worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      const w = this.waiting.get(data.id);
      this.waiting.delete(data.id);
      if (data.error) w?.bad(new Error(data.error)); else w?.ok(data);
    };
    worker.onerror = (e) => { this.waiting.forEach((w) => w.bad(new Error(e.message))); this.waiting.clear(); };
  }
  private ask(id: number, message: object, transfer: Transferable[] = []): Promise<Reply> {
    return new Promise((ok, bad) => { this.waiting.set(id, { ok, bad }); this.worker.postMessage(message, transfer); });
  }
  static async open(parts: Map<string, Uint8Array>, url: string): Promise<Ear> {
    const ear = new Ear(new Worker(url));
    await ear.ask(0, { wasm: parts.get('wasm')!.slice().buffer, model: parts.get('model')!.slice().buffer, tokens: new TextDecoder().decode(parts.get('tokens')) });
    return ear;
  }
  async listen(samples: Float32Array) { const id = this.next++; return (await this.ask(id, { id, samples }, [samples.buffer])).words!; }
  close() { this.worker.terminate(); }
}

/** Сколько слушателей работает сразу: по потоку на ядро, но на телефоне и слабом компьютере бережём память. */
const team = () => Math.max(1, Math.min(3, Math.floor((navigator.hardwareConcurrency || 2) / 2)));

export async function withEars<T>(work: (ears: Ear[]) => Promise<T>): Promise<T> {
  await storePack(PACK);
  const parts = await loadPack(PACK);
  const url = URL.createObjectURL(new Blob([parts.get('worker') as Uint8Array<ArrayBuffer>], { type: 'text/javascript' }));
  const ears: Ear[] = [];
  try {
    for (let i = 0; i < team(); i++) ears.push(await Ear.open(parts, url));
    return await work(ears);
  } finally {
    ears.forEach((e) => e.close());
    URL.revokeObjectURL(url);
  }
}

const WINDOW = 24, LAP = 2;
async function hearPcm(ears: Ear[], pcm: Float32Array, start: number, length: number, stopped: () => boolean): Promise<HeardWord[]> {
  const starts: number[] = [];
  for (let t = 0; t < length; t += WINDOW) starts.push(t);
  const parts: HeardWord[][] = [];
  let turn = 0;
  await Promise.all(ears.map(async (ear) => {
    while (turn < starts.length && !stopped()) {
      const k = turn++;
      const t = starts[k]!;
      const a = Math.max(0, t - LAP), b = Math.min(length, t + WINDOW + LAP);
      const heard = await ear.listen(pcm.slice(Math.floor(a * RATE), Math.ceil(b * RATE)));
      parts[k] = heard.filter((w) => { const mid = a + (w.start + w.end) / 2; return mid >= t && mid < t + WINDOW; })
        .map((w) => ({ text: w.text, from: Math.round((start + a + w.start) * 1000), to: Math.round((start + a + w.end) * 1000) }));
    }
  }));
  return parts.flat();
}
/** Слушает запись кусками; onPart отдаёт слова по мере готовности. */
export async function hear(ears: Ear[], sound: Sound, stopped: () => boolean, onPart: (done: number, words: HeardWord[]) => Promise<void> | void, before: HeardWord[] = [], from = 0): Promise<HeardWord[]> {
  const words = [...before];
  for (const slice of sound.slices) {
    if (slice.start < from - 0.01) continue;
    if (stopped()) return words;
    const pcm = await decodeSlice(slice);
    const heard = await hearPcm(ears, pcm, slice.start, pcm.length / RATE, stopped);
    if (stopped()) return words;
    words.push(...heard);
    await onPart(slice.start + slice.seconds, words);
  }
  return words;
}

/** Разбирает готовый звук: им пользуются голоса, которые не сообщают время слов. */
export async function listenPcm(pcm: Float32Array, rate: number): Promise<HeardWord[]> {
  const ctx = new OfflineAudioContext(1, Math.ceil((pcm.length / rate) * RATE), RATE);
  const buffer = ctx.createBuffer(1, pcm.length, rate);
  buffer.copyToChannel(pcm as Float32Array<ArrayBuffer>, 0);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(ctx.destination);
  source.start();
  const out = (await ctx.startRendering()).getChannelData(0);
  return withEars((ears) => hearPcm(ears, out, 0, out.length / RATE, () => false));
}
