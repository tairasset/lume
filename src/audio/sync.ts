import { db, type Track } from '../core/db';
import { align, bookWords, type HeardWord, type SpokenWord } from './align';
import { openSound, SoundError } from './decode';
import { hear, withEars } from './listener';

/** Отпечаток файла по размеру, началу и концу: десятичасовую запись целиком в память не читаем. */
export async function fileHash(file: Blob): Promise<string> {
  const edge = 1 << 17;
  const data = await new Blob([String(file.size), file.slice(0, edge), file.slice(Math.max(0, file.size - edge))]).arrayBuffer();
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)).subarray(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** По шесть чисел на слово. */
export function pack(words: SpokenWord[]): ArrayBuffer {
  const a = new Int32Array(words.length * 6);
  words.forEach((w, i) => a.set([w.chapter, w.block, w.start, w.end, w.from, w.to], i * 6));
  return a.buffer;
}
export function unpack(data: ArrayBuffer): SpokenWord[] {
  const a = new Int32Array(data);
  return Array.from({ length: a.length / 6 }, (_, i) => ({ chapter: a[i * 6]!, block: a[i * 6 + 1]!, start: a[i * 6 + 2]!, end: a[i * 6 + 3]!, from: a[i * 6 + 4]!, to: a[i * 6 + 5]! }));
}

const AUDIO = /\.(mp3|m4b|m4a|mp4|aac)$/i;
export const isAudio = (f: File) => AUDIO.test(f.name) || f.type.startsWith('audio/');

/** Кладёт запись к книге вместо прежней. Несколько файлов встают по номерам в именах. */
export async function addRecording(bookId: string, files: File[]): Promise<void> {
  const order = new Intl.Collator('en', { numeric: true });
  const list = [...files].sort((a, b) => order.compare(a.name, b.name));
  const tracks: Track[] = [];
  for (const [index, f] of list.entries()) {
    try {
      const { seconds } = await openSound(f);
      tracks.push({ bookId, index, name: f.name, file: new Blob([f], { type: f.type || (/mp3$/i.test(f.name) ? 'audio/mpeg' : 'audio/mp4') }), seconds, hash: await fileHash(f) });
    } catch (e) {
      throw e instanceof SoundError ? new SoundError(`${f.name}: ${e.message}`) : e;
    }
  }
  await db.transaction('rw', db.tracks, db.listening, async () => {
    await db.tracks.where('bookId').equals(bookId).delete();
    await db.listening.delete(bookId);
    await db.tracks.bulkPut(tracks);
  });
}

/** Разбор записи идёт один на всё приложение и не прерывается, если книгу закрыли. */
export interface Job { bookId: string; done: number; total: number; stage: 'load' | 'listen'; error?: string }
let job: Job | undefined;
let stop = false;
const watchers = new Set<() => void>();
const tell = (next?: Job) => { job = next; watchers.forEach((w) => w()); };
export const watchJob = (w: () => void) => { watchers.add(w); return () => { watchers.delete(w); }; };
export const currentJob = () => job;
export const stopSync = () => { stop = true; };

export async function pendingTracks(bookId: string): Promise<Track[]> {
  const [tracks, syncs] = await Promise.all([db.tracks.where('bookId').equals(bookId).sortBy('index'), db.syncs.where('bookId').equals(bookId).toArray()]);
  const ready = new Set(syncs.filter((s) => s.until === Infinity).map((s) => s.hash));
  return tracks.filter((t) => !ready.has(t.hash));
}

export async function syncBook(bookId: string): Promise<void> {
  if (job && !job.error) return;
  stop = false;
  const todo = await pendingTracks(bookId);
  if (!todo.length) return;
  const total = (await db.tracks.where('bookId').equals(bookId).toArray()).reduce((n, t) => n + t.seconds, 0);
  let before = total - todo.reduce((n, t) => n + t.seconds, 0);
  tell({ bookId, done: before, total, stage: 'load' });
  // Экран телефона не гаснет, пока идёт разбор: иначе система его остановит.
  const awake = await navigator.wakeLock?.request('screen').catch(() => undefined);
  try {
    const words = bookWords(await db.chapters.where('bookId').equals(bookId).sortBy('index'));
    await withEars(async (ears) => {
      for (const t of todo) {
        if (stop) return;
        const old = await db.syncs.get([bookId, t.hash]);
        const sound = await openSound(t.file ?? await (await fetch(t.url!)).blob());
        let heard: HeardWord[] = old?.heard ?? [];
        let n = 0;
        tell({ bookId, done: before + (old?.until ?? 0), total, stage: 'listen' });
        const save = async (until: number) => {
          if (await db.books.get(bookId)) await db.syncs.put({ bookId, hash: t.hash, data: pack(align(words, heard)), until, ...(until === Infinity ? {} : { heard }) });
        };
        await hear(ears, sound, () => stop, async (until, list) => {
          heard = list;
          tell({ bookId, done: before + until, total, stage: 'listen' });
          // Первые минуты сохраняем сразу, чтобы слушать можно было, не дожидаясь конца.
          if (++n === 1 || n % 4 === 0) await save(until);
        }, heard, old?.until ?? 0);
        if (stop) return;
        await save(Infinity);
        before += t.seconds;
      }
    });
    tell(undefined);
  } catch (e) {
    console.error(e);
    tell({ bookId, done: before, total, stage: 'listen', error: e instanceof SoundError ? e.message : 'Сопоставление остановилось. Сделанное сохранено, можно продолжить.' });
  } finally {
    if (stop) tell(undefined);
    await awake?.release().catch(() => undefined);
  }
}
