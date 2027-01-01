import { gunzipSync } from 'fflate';

/**
 * Офлайн-переводчик EN→RU. Нейросеть лежит рядом с приложением в папке lume-data
 * и загружается один раз при первом переводе. Текст никуда не отправляется.
 */
interface PackHead { part: number; parts: number; sizes: Record<string, number> }
declare global {
  interface Window { __lumePack?: (head: PackHead, data: string) => void }
}

export class TranslatorMissing extends Error {}

const PARTS = 3;

function fromBase64(s: string): Uint8Array {
  const native = Uint8Array as unknown as { fromBase64?: (s: string) => Uint8Array };
  if (native.fromBase64) return native.fromBase64(s);
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function loadPack(): Promise<Map<string, Uint8Array>> {
  const chunks: Uint8Array[] = [];
  let sizes: PackHead['sizes'] = {};
  window.__lumePack = (head, data) => {
    sizes = head.sizes;
    chunks[head.part] = fromBase64(data);
  };
  try {
    await Promise.all(Array.from({ length: PARTS }, (_, i) => new Promise<void>((ok, bad) => {
      const s = document.createElement('script');
      s.src = FILES[i]!;
      s.onload = () => { s.remove(); ok(); };
      s.onerror = () => { s.remove(); bad(new TranslatorMissing('Нет папки lume-data')); };
      document.head.append(s);
    })));
  } finally {
    delete window.__lumePack;
  }
  const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.length; }
  const parts = new Map<string, Uint8Array>();
  at = 0;
  for (const [name, size] of Object.entries(sizes)) {
    parts.set(name, gunzipSync(all.subarray(at, at + size)));
    at += size;
  }
  return parts;
}

type Call = (name: string, ...args: unknown[]) => Promise<unknown>;
const PAIR = { from: 'en', to: 'ru' };

async function start(): Promise<Call> {
  const parts = await loadPack();
  const text = (k: string) => new TextDecoder().decode(parts.get(k));
  const boot = `self.onmessage=(e)=>{self.onmessage=null;self.__wasm=e.data.wasm;self.__glue=e.data.glue;(0,eval)(e.data.worker);self.postMessage('ready')}`;
  const url = URL.createObjectURL(new Blob([boot], { type: 'text/javascript' }));
  const worker = new Worker(url);
  const waiting = new Map<number, { ok: (v: unknown) => void; bad: (e: Error) => void }>();
  let next = 1;
  const call: Call = (name, ...args) => new Promise((ok, bad) => {
    waiting.set(next, { ok, bad });
    worker.postMessage({ id: next++, name, args });
  });
  await new Promise<void>((ok, bad) => {
    worker.onerror = (e) => bad(new Error(e.message));
    worker.onmessage = () => ok();
    worker.postMessage({ wasm: parts.get('wasm'), glue: text('glue'), worker: text('worker') });
  });
  URL.revokeObjectURL(url);
  worker.onmessage = ({ data }: MessageEvent<{ id: number; result?: unknown; error?: { message: string } }>) => {
    const w = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.error) w?.bad(new Error(data.error.message));
    else w?.ok(data.result);
  };
  worker.onerror = (e) => { waiting.forEach((w) => w.bad(new Error(e.message))); waiting.clear(); };
  await call('initialize', { cacheSize: 0 });
  const buffer = (k: string) => parts.get(k)!.slice().buffer;
  await call('loadTranslationModel', PAIR, { model: buffer('model'), shortlist: buffer('lex'), vocabs: [buffer('vocab')] });
  return call;
}

let engine: Promise<Call> | undefined;
export function prepareTranslator(): Promise<Call> {
  engine ??= start().catch((e: unknown) => { engine = undefined; throw e; });
  return engine;
}

const FILES = Array.from({ length: PARTS }, (_, i) => `./lume-data/translator-${i + 1}.js`);

/** Лежит ли переводчик на устройстве. Файл Lume.html берёт его из соседней папки, там скачивать нечего. */
export async function translatorStored(): Promise<boolean> {
  if (__SINGLE__ || !('caches' in window)) return true;
  const cache = await caches.open('lume-data');
  return (await Promise.all(FILES.map((f) => cache.match(f)))).every(Boolean);
}
export async function downloadTranslator(): Promise<void> {
  if (!(await translatorStored())) {
    const cache = await caches.open('lume-data');
    await Promise.all(FILES.map(async (f) => { if (!(await cache.match(f))) await cache.add(f); }));
  }
  await prepareTranslator();
}

/** texts — HTML: теги сохраняются, поэтому по тегу видно, какие русские слова отвечают выделенным английским. */
export async function translateHtml(texts: string[]): Promise<string[]> {
  const call = await prepareTranslator();
  const out = await call('translate', { models: [PAIR], texts: texts.map((text) => ({ text, html: true })) });
  return (out as { target: { text: string } }[]).map((r) => r.target.text);
}
