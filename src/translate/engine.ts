import { loadPack, PackMissing, packStored, storePack, type Pack } from '../core/pack';

/**
 * Офлайн-переводчик EN→RU. Нейросеть лежит рядом с приложением в папке lume-data
 * и загружается один раз при первом переводе. Текст никуда не отправляется.
 */
export { PackMissing as TranslatorMissing };
const PACK: Pack = { name: 'translator', parts: 3 };

type Call = (name: string, ...args: unknown[]) => Promise<unknown>;
const PAIR = { from: 'en', to: 'ru' };

async function start(): Promise<Call> {
  const parts = await loadPack(PACK);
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

export const translatorStored = () => packStored(PACK);
export async function downloadTranslator(): Promise<void> {
  await storePack(PACK);
  await prepareTranslator();
}

/** texts — HTML: теги сохраняются, поэтому по тегу видно, какие русские слова отвечают выделенным английским. */
export async function translateHtml(texts: string[]): Promise<string[]> {
  const call = await prepareTranslator();
  const out = await call('translate', { models: [PAIR], texts: texts.map((text) => ({ text, html: true })) });
  return (out as { target: { text: string } }[]).map((r) => r.target.text);
}
