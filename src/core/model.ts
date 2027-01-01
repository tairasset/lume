/**
 * Канонический текст книги. Оформление (шрифт, Fast Serif, страницы) никогда его не меняет:
 * всё, что ссылается на место в книге, хранит {chapterId, blockId, offset} по этому тексту.
 */
export const EXTRACTOR_VERSION = 1;

export type MarkKind = 'em' | 'strong' | 'sup' | 'sub' | 'code' | 'link';

export interface Mark {
  start: number;
  end: number;
  kind: MarkKind;
  /** Для link: внешний https-адрес или внутренний якорь "#chapterId/blockId". */
  href?: string;
}

export type BlockType = 'h1' | 'h2' | 'h3' | 'h4' | 'p' | 'quote' | 'li' | 'pre' | 'row' | 'img' | 'hr';

export interface Block {
  /** Устойчивый ID внутри книги, например "c3.b12". */
  id: string;
  type: BlockType;
  text: string;
  marks: Mark[];
  /** Предложения: [start, end) по text, вместе покрывают его целиком. */
  sentences: [number, number][];
  dir?: 'rtl';
  /** Для img: ключ в таблице assets, подпись в alt. */
  asset?: string;
  alt?: string;
  /** Страница исходного PDF, с единицы. */
  page?: number;
}

export interface Chapter {
  bookId: string;
  index: number;
  id: string;
  title: string;
  blocks: Block[];
  chars: number;
}

export interface TocEntry {
  title: string;
  depth: number;
  chapter: number;
  blockId?: string;
}

export interface Book {
  /** Первые 32 hex-символа SHA-256 исходного файла: один файл даёт один ID на всех устройствах. */
  id: string;
  checksum: string;
  extractorVersion: number;
  title: string;
  author: string;
  language: string;
  format: 'epub' | 'txt' | 'pdf';
  fileName: string;
  addedAt: number;
  chapterCount: number;
  /** Символов до начала каждой главы; последний элемент — всего. */
  offsets: number[];
  toc: TocEntry[];
  coverAsset?: string;
  /** Книга из комплекта приложения. */
  sample?: boolean;
}

export interface Asset {
  bookId: string;
  key: string;
  mime: string;
  data: ArrayBuffer;
}

export interface Anchor {
  chapter: number;
  blockId: string;
  offset: number;
}

export interface Progress extends Anchor {
  bookId: string;
  fraction: number;
  deviceId: string;
  updatedAt: number;
}

export interface ImportedBook {
  book: Book;
  chapters: Chapter[];
  assets: Asset[];
  original: ArrayBuffer;
}

export class ImportError extends Error {}

export type NoteKind = 'quote' | 'thought' | 'question' | 'apply' | 'disagree';
export type NoteColor = 'gold' | 'green' | 'rose' | 'blue';
export interface Spot { blockId: string; offset: number }

export interface Note {
  id: string;
  bookId: string;
  chapter: number;
  start: Spot;
  end: Spot;
  quote: string;
  text: string;
  /** Текст до правки AI: исходная мысль не теряется. */
  original?: string;
  kind: NoteKind;
  color: NoteColor;
  page?: number;
  voice?: { data: ArrayBuffer; mime: string; seconds: number };
  createdAt: number;
  updatedAt: number;
}

export interface Word {
  /** Лемма или выражение в нижнем регистре: одно значение — одна карточка. */
  id: string;
  term: string;
  ipa: string;
  /** Перевод, который подошёл в предложении, и словарные значения. */
  here: string;
  senses: string[];
  sentence: string;
  /** Где слово стоит в предложении. */
  at: [number, number];
  sentenceRu: string;
  bookId: string;
  chapter: number;
  spot: Spot;
  /** Состояние FSRS; даты хранятся числами. */
  card: StoredCard;
  createdAt: number;
  updatedAt: number;
}

export interface StoredCard {
  due: number;
  last_review?: number;
  [field: string]: number | undefined;
}
