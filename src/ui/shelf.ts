import { db } from '../core/db';
import type { Book, Progress } from '../core/model';
import { plural } from './hooks';

export interface Item { book: Book; progress?: Progress; cover?: string; audio?: boolean }

/** Ссылки на обложки живут, пока открыто приложение: их немного, а мигания при возврате нет. */
const covers = new Map<string, string>();
export async function coverOf(book: Book): Promise<string | undefined> {
  if (book.coverAsset && !covers.has(book.id)) {
    const a = await db.assets.get([book.id, book.coverAsset]);
    if (a) covers.set(book.id, URL.createObjectURL(new Blob([a.data], { type: a.mime })));
  }
  return covers.get(book.id);
}
export async function shelf(): Promise<Item[]> {
  const [books, progress, audio] = await Promise.all([db.books.toArray(), db.progress.toArray(), db.tracks.toCollection().primaryKeys()]);
  const byBook = new Map(progress.map((p) => [p.bookId, p]));
  const heard = new Set(audio.map(([id]) => id));
  const items = await Promise.all(books.map(async (book): Promise<Item> => ({ book, progress: byBook.get(book.id), cover: await coverOf(book), audio: heard.has(book.id) })));
  const recent = (i: Item) => Math.max(i.progress?.updatedAt ?? 0, i.book.addedAt);
  return items.sort((a, b) => recent(b) - recent(a));
}

/** Знаков в минуту при спокойном чтении на неродном языке, около 180 слов. */
const PACE = 1000;
export const time = (chars: number) => {
  const m = Math.max(1, Math.round(chars / PACE));
  return m < 60 ? plural(m, 'минута', 'минуты', 'минут') : `${Math.floor(m / 60)} ч${m % 60 ? ` ${m % 60} мин` : ''}`;
};

export interface Section { title: string; chapter: number; blockId: string; from: number; size: number }
/** Разделы по оглавлению с настоящими длинами: в одном файле книги их бывает несколько. */
export async function sections(book: Book): Promise<Section[]> {
  const starts: Omit<Section, 'size'>[] = [];
  const top = Math.min(...book.toc.map((t) => t.depth));
  const toc = book.toc.length > 90 ? book.toc.filter((t) => t.depth === top) : book.toc;
  const chapters = new Map((await db.chapters.where('bookId').equals(book.id).toArray()).map((c) => [c.index, c]));
  for (const t of toc) {
    const blocks = chapters.get(t.chapter)?.blocks ?? [];
    const at = Math.max(0, blocks.findIndex((b) => b.id === t.blockId));
    starts.push({ title: t.title, chapter: t.chapter, blockId: blocks[at]?.id ?? '', from: (book.offsets[t.chapter] ?? 0) + blocks.slice(0, at).reduce((n, b) => n + b.text.length, 0) });
  }
  starts.sort((x, y) => x.from - y.from);
  const all = book.offsets[book.offsets.length - 1] ?? 0;
  return starts.map((x, i) => ({ ...x, size: (starts[i + 1]?.from ?? all) - x.from })).filter((x) => x.size > 300);
}

/** Дни чтения для «Ежедневника»: местные даты, последние два месяца. */
const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
let marked = '';
export async function markToday(): Promise<void> {
  const today = dayKey(new Date());
  if (marked === today) return;
  marked = today;
  const days = ((await db.settings.get('days'))?.value as string[] | undefined) ?? [];
  if (!days.includes(today)) await db.settings.put({ key: 'days', value: [...days, today].slice(-60) });
}
export async function thisWeek(now = new Date()): Promise<{ name: string; read: boolean; today: boolean }[]> {
  const days = new Set(((await db.settings.get('days'))?.value as string[] | undefined) ?? []);
  return ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((name, i) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7) + i);
    return { name, read: days.has(dayKey(d)), today: dayKey(d) === dayKey(now) };
  });
}
