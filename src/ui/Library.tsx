import { useEffect, useRef, useState } from 'react';
import violin from '../assets/art-violin.jpg';
import letters from '../assets/art-letters.jpg';
import { db, deleteBook } from '../core/db';
import type { Book, Progress } from '../core/model';
import type { LookName } from '../core/appearance';
import { downloadTranslator, translatorStored } from '../translate/engine';
import { openBook } from './App';
import { Dialog } from './Dialog';
import { plural, useLive } from './hooks';
import { Icon } from './icons';

interface Item { book: Book; progress?: Progress; cover?: string }

/** Ссылки на обложки живут, пока открыто приложение: их немного, а мигания при возврате нет. */
const covers = new Map<string, string>();
async function shelf(): Promise<Item[]> {
  const [books, progress] = await Promise.all([db.books.toArray(), db.progress.toArray()]);
  const byBook = new Map(progress.map((p) => [p.bookId, p]));
  const items = await Promise.all(books.map(async (book): Promise<Item> => {
    if (book.coverAsset && !covers.has(book.id)) {
      const a = await db.assets.get([book.id, book.coverAsset]);
      if (a) covers.set(book.id, URL.createObjectURL(new Blob([a.data], { type: a.mime })));
    }
    return { book, progress: byBook.get(book.id), cover: covers.get(book.id) };
  }));
  const recent = (i: Item) => Math.max(i.progress?.updatedAt ?? 0, i.book.addedAt);
  return items.sort((a, b) => recent(b) - recent(a));
}

function Cover({ item }: { item: Item }) {
  if (item.cover) return <img className="cover" src={item.cover} alt="" draggable={false} />;
  const hue = parseInt(item.book.id.slice(0, 4), 16) % 360;
  return (
    <span className={`cover plain tone-${hue % 5}`} style={{ ['--hue' as string]: hue }} aria-hidden="true">
      <span>{item.book.title}</span><small>{item.book.author}</small>
    </span>
  );
}

/** Знаков в минуту при спокойном чтении на неродном языке, около 180 слов. */
const PACE = 1000;
const time = (chars: number) => {
  const m = Math.max(1, Math.round(chars / PACE));
  return m < 60 ? plural(m, 'минута', 'минуты', 'минут') : `${Math.floor(m / 60)} ч${m % 60 ? ` ${m % 60} мин` : ''}`;
};

interface Section { title: string; chapter: number; blockId: string; from: number; size: number }
/** Разделы по оглавлению с настоящими длинами: в одном файле книги их бывает несколько. */
async function sections(book: Book): Promise<Section[]> {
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

/** Карта книги: каждый столбец — глава, высота показывает её длину, заливка — прочитанное. */
function BookMap({ book, progress }: { book: Book; progress?: Progress }) {
  const list = useLive(() => sections(book), [book.id]);
  const all = book.offsets[book.offsets.length - 1] ?? 0;
  const read = (progress?.fraction ?? 0) * all;
  const longest = Math.max(1, ...(list ?? []).map((c) => c.size));
  const now = list?.findLast((c) => c.from <= read + 1) ?? list?.[0];
  return (
    <div className="map">
      <div className="bars">
        {(list?.length ?? 0) > 3 && list!.map((c) => (
          <button key={c.from} title={`${c.title}, ${time(c.size)}`} aria-label={`Открыть «${c.title}»`} aria-current={progress && c === now ? 'true' : undefined}
            onClick={() => openBook(book.id, { chapter: c.chapter, blockId: c.blockId, offset: 0 })}>
            <i style={{ height: `${14 + 86 * Math.sqrt(c.size / longest)}%`, ['--done' as string]: `${Math.min(1, Math.max(0, (read - c.from) / c.size)) * 100}%` }} />
          </button>
        ))}
      </div>
      <p>{progress && now ? <><b>{now.title}</b>, до конца {time(now.from + now.size - read)}</> : `Вся книга: ${time(all)}`}</p>
    </div>
  );
}

/** Переводчик нужен без интернета, поэтому предлагаем скачать его заранее, пока сеть есть. */
function GetTranslator() {
  const [state, setState] = useState<'ask' | 'busy' | 'error'>();
  useEffect(() => { void translatorStored().then((ok) => setState(ok ? undefined : 'ask')).catch(() => undefined); }, []);
  if (!state) return null;
  const load = () => {
    setState('busy');
    downloadTranslator().then(() => setState(undefined), (e: unknown) => { console.error(e); setState('error'); });
  };
  return (
    <div className="offline">
      <p>{state === 'error' ? 'Переводчик не скачался. Проверьте интернет и попробуйте ещё раз.' : 'Скачайте переводчик, 34 МБ, и перевод будет работать без интернета.'}</p>
      <button className="btn quiet" disabled={state === 'busy'} onClick={load}><Icon name="down" />{state === 'busy' ? 'Скачиваю…' : 'Скачать'}</button>
    </div>
  );
}

export function Library({ onFiles, due, look }: { onFiles: (f: File[]) => void; due: number; look: LookName }) {
  const items = useLive(shelf);
  const words = useLive(() => db.words.orderBy('createdAt').reverse().limit(5).toArray());
  const note = useLive(async () => (await db.notes.orderBy('createdAt').last()) ?? null);
  const noteBook = items?.find((i) => i.book.id === note?.bookId)?.book;
  const [removing, setRemoving] = useState<Book>();
  const input = useRef<HTMLInputElement>(null);
  const [greeting, setGreeting] = useState('');
  useEffect(() => {
    const h = new Date().getHours();
    setGreeting(h < 5 ? 'Доброй ночи' : h < 12 ? 'Доброе утро' : h < 18 ? 'Добрый день' : 'Добрый вечер');
  }, []);

  const current = items?.find((i) => i.progress) ?? items?.[0];
  const begun = !!current?.progress;
  const work = look === 'work';
  return (
    <div className="home">
      <input ref={input} data-testid="book-input" type="file" multiple accept=".epub,.pdf,.txt,application/epub+zip,application/pdf,text/plain" hidden
        onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ''; onFiles(f); }} />

      <section className="hero" data-ready={!!current}>
        {!work && current?.cover && <img className="hero-wash" src={current.cover} alt="" />}
        {current && (
          <>
            <div className="hero-text">
              <p>{greeting}</p>
              <h1>{current.book.title}</h1>
              <p className="author">{current.book.author}</p>
              {!work && begun && <div className="track"><i style={{ width: `${current.progress!.fraction * 100}%` }} /></div>}
              <button className="btn gold" onClick={() => openBook(current.book.id)}>
                {begun ? `Читать дальше, ${Math.floor(current.progress!.fraction * 100)}%` : 'Начать читать'}
              </button>
            </div>
            <button className="tome" tabIndex={-1} aria-hidden="true" onClick={() => openBook(current.book.id)}><Cover item={current} /></button>
            {work && <BookMap book={current.book} progress={current.progress} />}
          </>
        )}
      </section>

      <GetTranslator />

      <div className="duo">
        <a className="scene" href="#/review" style={work ? undefined : { backgroundImage: `url(${violin})` }}>
          <h2>{due ? `${plural(due, 'слово ждёт', 'слова ждут', 'слов ждут')} повторения` : 'Слова из книг'}</h2>
          {work && !!words?.length ? <ul>{words.map((w) => <li key={w.id}><b lang="en">{w.term}</b> <span>{w.here}</span></li>)}</ul> : <p>{words?.length ? words.map((w) => w.term).join(', ') : 'Нажмите на любое слово в книге: появится перевод, и его можно оставить здесь.'}</p>}
        </a>
        <a className="scene" href="#/notes" style={work ? undefined : { backgroundImage: `url(${letters})` }}>
          <h2>{note ? 'Последняя заметка' : 'Ваши мысли'}</h2>
          <p>{note ? <>{note.text || `«${note.quote}»`}{noteBook && <small>{noteBook.title}</small>}</> : 'Выделите фразу в книге, чтобы сохранить цитату, написать или надиктовать мысль.'}</p>
        </a>
      </div>

      <section>
        <div className="section-head">
          <h2>Полка</h2>
          <button className="btn quiet" onClick={() => input.current?.click()}><Icon name="plus" />Добавить книгу</button>
        </div>
        <ul className="shelf">
          {items?.map((i) => (
            <li key={i.book.id}>
              <button className="book" onClick={() => openBook(i.book.id)}>
                <span className="stand"><Cover item={i} /></span>
                <span className="title">{i.book.title}</span>
                <span className="author">{i.book.author}</span>
                <span className="state">{i.progress ? `${Math.floor(i.progress.fraction * 100)}%` : 'Новая'}</span>
              </button>
              <button className="round remove" aria-label={`Убрать «${i.book.title}»`} onClick={() => setRemoving(i.book)}><Icon name="trash" /></button>
            </li>
          ))}
          <li>
            <button className="book add" onClick={() => input.current?.click()}>
              <span className="stand"><span className="cover slot"><Icon name="plus" />Перетащите книгу сюда или нажмите</span></span>
              <span className="title">Ваша книга</span><span className="author">EPUB, PDF, TXT</span>
            </button>
          </li>
        </ul>
      </section>

      {removing && (
        <Dialog label="Убрать книгу" onClose={() => setRemoving(undefined)}>
          <p>Убрать «{removing.title}» с полки? Место чтения удалится, заметки и слова останутся.</p>
          <div className="dialog-actions"><span />
            <button className="btn quiet" onClick={() => setRemoving(undefined)}>Оставить</button>
            <button className="btn danger" onClick={() => { const { id } = removing; setRemoving(undefined); void deleteBook(id); }}>Убрать</button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
