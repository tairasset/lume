import { gunzipSync } from 'fflate';

/** Большие файлы приложения лежат в lume-data обычными скриптами: страница с диска иначе их не прочитает. */
interface PackHead { part: number; parts: number; sizes: Record<string, number> }
declare global {
  interface Window { __lumePack?: (head: PackHead, data: string) => void }
}
export class PackMissing extends Error {}
export interface Pack { name: string; parts: number }

const files = (p: Pack) => Array.from({ length: p.parts }, (_, i) => `./lume-data/${p.name}-${i + 1}.js`);

function fromBase64(s: string): Uint8Array {
  const native = Uint8Array as unknown as { fromBase64?: (s: string) => Uint8Array };
  if (native.fromBase64) return native.fromBase64(s);
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Пакеты грузятся по очереди: приёмник у них один. */
let queue: Promise<unknown> = Promise.resolve();
export function loadPack(pack: Pack): Promise<Map<string, Uint8Array>> {
  const next = queue.catch(() => undefined).then(() => read(pack));
  queue = next;
  return next;
}

async function read(pack: Pack): Promise<Map<string, Uint8Array>> {
  const chunks: Uint8Array[] = [];
  let sizes: PackHead['sizes'] = {};
  window.__lumePack = (head, data) => {
    sizes = head.sizes;
    chunks[head.part] = fromBase64(data);
  };
  try {
    await Promise.all(files(pack).map((src) => new Promise<void>((ok, bad) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = () => { s.remove(); ok(); };
      s.onerror = () => { s.remove(); bad(new PackMissing(`Нет файла ${src}`)); };
      document.head.append(s);
    })));
  } finally {
    delete window.__lumePack;
  }
  const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.length; }
  const out = new Map<string, Uint8Array>();
  at = 0;
  for (const [name, size] of Object.entries(sizes)) {
    out.set(name, gunzipSync(all.subarray(at, at + size)));
    at += size;
  }
  return out;
}

/** Лежит ли пакет на устройстве. Файл Lume.html берёт его из соседней папки, там скачивать нечего. */
export async function packStored(pack: Pack): Promise<boolean> {
  if (__SINGLE__ || !('caches' in window)) return true;
  const cache = await caches.open('lume-data');
  return (await Promise.all(files(pack).map((f) => cache.match(f)))).every(Boolean);
}
export async function storePack(pack: Pack, onPart?: (done: number, total: number) => void): Promise<void> {
  if (await packStored(pack)) return;
  const cache = await caches.open('lume-data');
  let done = 0;
  await Promise.all(files(pack).map(async (f) => { if (!(await cache.match(f))) await cache.add(f); onPart?.(++done, pack.parts); }));
}
