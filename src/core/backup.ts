import { strFromU8, strToU8, zipSync, type Zippable } from 'fflate';
import { db, getSetting, saveBook, setSetting } from './db';
import { importEpub } from './epub';
import { importTxt } from './txt';
import { ImportError, type Book, type ImportedBook, type Note, type Progress, type Word } from './model';
import { sha256 } from './text';
import { safeUnzip } from './zip';

const FORMAT = 2;
interface Manifest {
  app: 'lume';
  format: number;
  createdAt: number;
  books: Pick<Book, 'id' | 'checksum' | 'format' | 'fileName' | 'addedAt'>[];
  progress: Progress[];
  notes?: (Omit<Note, 'voice'> & { voice?: { mime: string; seconds: number } })[];
  words?: Word[];
  /** Разметка записей: сами записи большие и в копию не входят, но к тому же файлу разметка подойдёт сразу. */
  syncs?: { bookId: string; hash: string }[];
  appearance?: unknown;
}

/** Копия хранит исходные файлы: канонический текст восстанавливается из них с теми же ID. */
export async function exportBackup(): Promise<Blob> {
  const books = await db.books.toArray();
  const notes = await db.notes.toArray();
  const syncs = (await db.syncs.toArray()).filter((s) => s.until === Infinity && !s.hash.startsWith('ready:'));
  const manifest: Manifest = {
    app: 'lume', format: FORMAT, createdAt: Date.now(),
    books: books.map(({ id, checksum, format, fileName, addedAt }) => ({ id, checksum, format, fileName, addedAt })),
    progress: await db.progress.toArray(),
    notes: notes.map(({ voice, ...n }) => ({ ...n, ...(voice ? { voice: { mime: voice.mime, seconds: voice.seconds } } : {}) })),
    words: await db.words.toArray(),
    syncs: syncs.map(({ bookId, hash }) => ({ bookId, hash })),
    appearance: await getSetting('appearance'),
  };
  const zip: Zippable = { 'manifest.json': strToU8(JSON.stringify(manifest)) };
  for (const n of notes) if (n.voice) zip[`voice/${n.id}`] = [new Uint8Array(n.voice.data), { level: 0 }];
  for (const s of syncs) zip[`sync/${s.bookId}/${s.hash}`] = [new Uint8Array(s.data), { level: 6 }];
  for (const b of books) {
    const o = await db.originals.get(b.id);
    if (!o) throw new Error(`Нет исходного файла книги «${b.title}»`);
    zip[`books/${b.id}`] = [new Uint8Array(o.data), { level: b.format === 'txt' ? 6 : 0 }];
  }
  return new Blob([zipSync(zip) as Uint8Array<ArrayBuffer>], { type: 'application/zip' });
}

export interface RestoreResult { added: number; existing: number; progress: number; notes: number; words: number }

export async function restoreBackup(data: ArrayBuffer): Promise<RestoreResult> {
  const files = safeUnzip(data);
  const raw = files.get('manifest.json');
  let manifest: Manifest | undefined;
  try {
    manifest = raw && (JSON.parse(strFromU8(raw)) as Manifest);
  } catch { /* ниже общая ошибка */ }
  if (manifest?.app !== 'lume') throw new ImportError('Это не резервная копия Lume.');
  if (manifest.format > FORMAT) throw new ImportError('Копия сделана в более новой версии Lume. Обновите приложение.');

  const result: RestoreResult = { added: 0, existing: 0, progress: 0, notes: 0, words: 0 };
  for (const b of manifest.books) {
    if (await db.books.get(b.id)) {
      result.existing++;
      continue;
    }
    const bytes = files.get(`books/${b.id}`);
    const buffer = bytes?.slice().buffer;
    if (!buffer || (await sha256(buffer)) !== b.checksum) throw new ImportError(`Файл «${b.fileName}» в копии повреждён.`);
    const book = await reimport(b.format, buffer, b.fileName);
    book.book.addedAt = b.addedAt;
    await saveBook(book);
    result.added++;
  }
  // Побеждает последнее осознанное действие, более свежий прогресс не затирается.
  for (const p of manifest.progress) {
    const local = await db.progress.get(p.bookId);
    if ((local && local.updatedAt >= p.updatedAt) || !(await db.books.get(p.bookId))) continue;
    await db.progress.put(p);
    result.progress++;
  }
  for (const n of manifest.notes ?? []) {
    const local = await db.notes.get(n.id);
    if (local && local.updatedAt >= n.updatedAt) continue;
    const { voice, ...rest } = n;
    const sound = voice && files.get(`voice/${n.id}`);
    await db.notes.put({ ...rest, ...(voice && sound ? { voice: { ...voice, data: sound.slice().buffer } } : {}) });
    result.notes++;
  }
  for (const w of manifest.words ?? []) {
    const local = await db.words.get(w.id);
    if (local && local.updatedAt >= w.updatedAt) continue;
    await db.words.put(w);
    result.words++;
  }
  for (const s of manifest.syncs ?? []) {
    const bytes = files.get(`sync/${s.bookId}/${s.hash}`);
    if (bytes && (await db.books.get(s.bookId))) await db.syncs.put({ ...s, data: bytes.slice().buffer, until: Infinity });
  }
  if (manifest.appearance && !(await getSetting('appearance'))) await setSetting('appearance', manifest.appearance);
  return result;
}

async function reimport(format: Book['format'], data: ArrayBuffer, name: string): Promise<ImportedBook> {
  if (format === 'epub') return importEpub(data, name);
  if (format === 'txt') return importTxt(data, name);
  return (await import('./pdf')).importPdf(data, name);
}
