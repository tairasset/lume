import type { SpokenWord } from '../audio/align';
import { loadPack, packStored, storePack, type Pack } from '../core/pack';
import { gapAfter, type Piece } from './pieces';
import type { SpeakerInit, SpeakerJob, SpeakerReply } from './worker';

const PACK: Pack = { name: 'speaker', parts: 6 };
export const SPEAKER_MB = 90;
export const speakerStored = () => packStored(PACK);
export const RATE = 24000;
export interface Made { piece: Piece; pcm: Float32Array; words: SpokenWord[] }

interface Task { text: string; voice: string; ok: (r: SpeakerReply) => void; bad: (e: Error) => void }
/** Несколько потоков разбирают одну очередь по порядку: первая часть готова раньше, а остальные не простаивают. */
class Choir {
  private queue: Task[] = [];
  private idle: Worker[] = [];
  private all: Worker[] = [];
  private running = new Map<Worker, Task>();
  constructor(private init: Omit<SpeakerInit, 'wasm' | 'model'> & { wasm: Uint8Array; model: Uint8Array }, private url: string) {}
  async grow(): Promise<void> {
    const w = new Worker(this.url);
    await new Promise<void>((ok, bad) => {
      w.onmessage = ({ data }: MessageEvent<SpeakerReply>) => (data.error ? bad(new Error(data.error)) : ok());
      w.onerror = (e) => bad(new Error(e.message));
      const wasm = this.init.wasm.slice().buffer, model = this.init.model.slice().buffer;
      w.postMessage({ ...this.init, wasm, model } satisfies SpeakerInit, [wasm, model]);
    });
    w.onmessage = ({ data }: MessageEvent<SpeakerReply>) => {
      const t = this.running.get(w);
      this.running.delete(w);
      this.idle.push(w);
      if (data.error) t?.bad(new Error(data.error)); else t?.ok(data);
      this.next();
    };
    w.onerror = (e) => { this.running.get(w)?.bad(new Error(e.message)); this.running.delete(w); };
    this.all.push(w);
    this.idle.push(w);
    this.next();
  }
  get size() { return this.all.length; }
  private next() {
    while (this.queue.length && this.idle.length) {
      const w = this.idle.pop()!;
      const t = this.queue.shift()!;
      this.running.set(w, t);
      w.postMessage({ id: 1, voice: t.voice, text: t.text } satisfies SpeakerJob);
    }
  }
  say(text: string, voice: string): Promise<SpeakerReply> { return new Promise((ok, bad) => { this.queue.push({ text, voice, ok, bad }); this.next(); }); }
  close() {
    this.all.forEach((w) => w.terminate());
    const gone = new Error('closed');
    [...this.running.values(), ...this.queue].forEach((t) => t.bad(gone));
    this.queue = [];
  }
}

/** На телефоне хватает памяти на один поток, на компьютере их до трёх. */
const team = () => (matchMedia('(pointer: coarse)').matches ? 1 : Math.max(1, Math.min(3, Math.floor((navigator.hardwareConcurrency || 2) / 2))));

export async function openKokoro(onPack: (done: number, total: number) => void): Promise<{ read: (p: Piece, voice: string) => Promise<Made>; size: number; close: () => void }> {
  await storePack(PACK, onPack);
  const parts = await loadPack(PACK);
  const json = <T,>(k: string) => JSON.parse(new TextDecoder().decode(parts.get(k))) as T;
  const url = URL.createObjectURL(new Blob([parts.get('worker') as Uint8Array<ArrayBuffer>], { type: 'text/javascript' }));
  const choir = new Choir({
    wasm: parts.get('wasm')!, model: parts.get('model')!, vocab: json('vocab'),
    voices: Object.fromEntries(['af_heart', 'am_michael'].map((v) => [v, parts.get(v)!.slice().buffer])),
  }, url);
  await choir.grow();
  const size = team();
  // Остальные потоки подключаются, пока первый уже читает.
  void (async () => { for (let i = 1; i < size; i++) await choir.grow(); })().catch((e) => console.error(e));
  return {
    size,
    close: () => { choir.close(); URL.revokeObjectURL(url); },
    read: async (piece, voice) => {
      const said = await Promise.all(piece.lines.map((l) => choir.say(l.text, voice)));
      const gaps = piece.lines.map((l, i) => Math.round(gapAfter(l, piece.lines[i + 1]) * RATE));
      const pcm = new Float32Array(said.reduce((n, r, i) => n + r.pcm!.length + gaps[i]!, 0));
      const words: SpokenWord[] = [];
      let at = 0;
      said.forEach((r, i) => {
        const l = piece.lines[i]!;
        pcm.set(r.pcm!, at);
        const shift = Math.round((at * 1000) / RATE);
        for (const [a, b, from, to] of r.words!) words.push({ chapter: piece.chapter, block: l.block, start: l.from + a, end: l.from + b, from: from + shift, to: to + shift });
        at += r.pcm!.length + gaps[i]!;
      });
      return { piece, pcm, words };
    },
  };
}
