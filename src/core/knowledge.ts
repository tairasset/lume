import { createEmptyCard, fsrs, generatorParameters, Rating, type Card, type Grade } from 'ts-fsrs';
import { db } from './db';
import type { Book, Note, NoteColor, NoteKind, StoredCard, Word } from './model';

export const KINDS: Record<NoteKind, string> = { quote: 'Цитата', thought: 'Мысль', question: 'Вопрос', apply: 'Применить', disagree: 'Возражение' };
export const COLORS: Record<NoteColor, string> = { gold: 'Золотой', green: 'Зелёный', rose: 'Розовый', blue: 'Голубой' };

const scheduler = fsrs(generatorParameters({ enable_fuzz: true }));
export const GRADES: [Grade, string][] = [[Rating.Again, 'Забыл'], [Rating.Hard, 'Сложно'], [Rating.Good, 'Хорошо'], [Rating.Easy, 'Легко']];

function store(c: Card): StoredCard {
  const { due, last_review, ...rest } = c;
  return { ...rest, due: due.getTime(), ...(last_review ? { last_review: last_review.getTime() } : {}) } as StoredCard;
}
const load = (c: StoredCard) => ({ ...c, due: new Date(c.due), ...(c.last_review ? { last_review: new Date(c.last_review) } : {}) }) as unknown as Card;

export const newCard = () => store(createEmptyCard());

export function grade(w: Word, g: Grade, now = new Date()): Word {
  return { ...w, card: store(scheduler.next(load(w.card), now, g).card), updatedAt: now.getTime() };
}

export function intervals(w: Word, now = new Date()): string[] {
  return GRADES.map(([g]) => {
    const minutes = (scheduler.next(load(w.card), now, g).card.due.getTime() - now.getTime()) / 60_000;
    if (minutes < 60) return `${Math.max(1, Math.round(minutes))} мин`;
    if (minutes < 1440) return `${Math.round(minutes / 60)} ч`;
    const days = Math.round(minutes / 1440);
    return days < 31 ? `${days} дн` : days < 365 ? `${Math.round(days / 30)} мес` : `${(days / 365).toFixed(1).replace('.', ',')} г`;
  });
}

export const dueWords = async (now = Date.now()) => (await db.words.toArray()).filter((w) => w.card.due <= now).sort((a, b) => a.card.due - b.card.due);

/** Заметки в Markdown: открывается в Obsidian, Notion и любом редакторе. */
export function notesMarkdown(notes: Note[], books: Map<string, Book>): string {
  const groups = Map.groupBy([...notes].sort((a, b) => a.chapter - b.chapter || a.createdAt - b.createdAt), (n) => n.bookId);
  return [...groups].map(([id, list]) => {
    const b = books.get(id);
    return `# ${b?.title ?? 'Удалённая книга'}\n${b?.author ? `\n${b.author}\n` : ''}\n${list.map((n) => [
      `## ${KINDS[n.kind]}${n.page ? `, стр. ${n.page}` : ''}`,
      n.quote && n.quote.split('\n').map((l) => `> ${l}`).join('\n'),
      n.text,
      n.voice && `_Есть голосовая запись, ${n.voice.seconds} с. Она хранится в Lume._`,
    ].filter(Boolean).join('\n\n')).join('\n\n')}`;
  }).join('\n\n');
}

export function wordsCsv(words: Word[]): string {
  const cell = (s: string) => `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
  return `\ufeff${[['Слово', 'Перевод', 'Значения', 'Предложение', 'Перевод предложения'], ...words.map((w) => [w.term, w.here, w.senses.join('; '), w.sentence, w.sentenceRu])]
    .map((r) => r.map(cell).join(';')).join('\r\n')}`;
}

export function download(data: Blob, name: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(data);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
