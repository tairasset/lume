import Dexie, { type Table } from 'dexie';
import type { Asset, Book, Chapter, ImportedBook, Note, Progress, Word } from './model';

interface Original { bookId: string; data: ArrayBuffer }
interface Setting { key: string; value: unknown }

class LumeDb extends Dexie {
  books!: Table<Book, string>;
  chapters!: Table<Chapter, [string, number]>;
  assets!: Table<Asset, [string, string]>;
  originals!: Table<Original, string>;
  progress!: Table<Progress, string>;
  settings!: Table<Setting, string>;
  notes!: Table<Note, string>;
  words!: Table<Word, string>;
  translations!: Table<{ key: string; value: string }, string>;

  constructor() {
    super('lume');
    this.version(1).stores({
      books: 'id, addedAt',
      chapters: '[bookId+index], bookId',
      assets: '[bookId+key], bookId',
      originals: 'bookId',
      progress: 'bookId, updatedAt',
      settings: 'key',
    });
    this.version(2).stores({
      notes: 'id, bookId, [bookId+chapter], createdAt',
      words: 'id, bookId, createdAt',
      translations: 'key',
    });
  }
}

export const db = new LumeDb();
const content = () => [db.books, db.chapters, db.assets, db.originals] as const;

/** Заметки и слова удалённой книги остаются: это уже знания читателя. Книга записывается целиком или никак. Повторный импорт того же файла ничего не дублирует. */
export async function saveBook(b: ImportedBook): Promise<'added' | 'exists'> {
  return db.transaction('rw', [...content()], async () => {
    if (await db.books.get(b.book.id)) return 'exists';
    await db.chapters.bulkPut(b.chapters);
    await db.assets.bulkPut(b.assets);
    await db.originals.put({ bookId: b.book.id, data: b.original });
    await db.books.put(b.book);
    return 'added';
  });
}

export async function deleteBook(id: string): Promise<void> {
  await db.transaction('rw', [...content(), db.progress], async () => {
    await db.chapters.where('bookId').equals(id).delete();
    await db.assets.where('bookId').equals(id).delete();
    await db.originals.delete(id);
    await db.progress.delete(id);
    await db.books.delete(id);
  });
}

export async function getSetting<T>(key: string): Promise<T | undefined> {
  return (await db.settings.get(key))?.value as T | undefined;
}
export async function setSetting(key: string, value: unknown): Promise<void> {
  await db.settings.put({ key, value });
}

export async function deviceId(): Promise<string> {
  const known = await getSetting<string>('deviceId');
  if (known) return known;
  const id = crypto.randomUUID();
  await setSetting('deviceId', id);
  return id;
}
