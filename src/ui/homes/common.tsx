import { useEffect, useState } from 'react';
import type { Book, Note, Word } from '../../core/model';
import { downloadTranslator, translatorStored } from '../../translate/engine';
import { listenTo, openBook } from '../App';
import { useLive } from '../hooks';
import { Icon } from '../icons';
import { sections, time, type Item, type Section } from '../shelf';

/** Всё, что видам нужно знать о библиотеке. Каждый вид рисует это по-своему. */
export interface HomeProps {
  items: Item[];
  current: Item;
  onPick: (id: string) => void;
  onAdd: () => void;
  onRemove: (b: Book) => void;
  onLook: () => void;
  greeting: string;
  due: number;
  words: Word[];
  note?: Note;
  noteBook?: Book;
}

export interface Place { list: Section[]; read: number; now?: Section; left: string; percent: number }
export function usePlace({ book, progress }: Item): Place {
  const list = useLive(() => sections(book), [book.id]) ?? [];
  const all = book.offsets[book.offsets.length - 1] ?? 0;
  const read = (progress?.fraction ?? 0) * all;
  const now = list.findLast((c) => c.from <= read + 1) ?? list[0];
  return { list, read, now, left: progress && now ? time(Math.max(0, now.from + now.size - read)) : time(all), percent: Math.floor((progress?.fraction ?? 0) * 100) };
}
export const done = (s: Section, read: number) => Math.min(1, Math.max(0, (read - s.from) / s.size));
export const openSection = (b: Book, s: Section) => openBook(b.id, { chapter: s.chapter, blockId: s.blockId, offset: 0 });

export function Cover({ item }: { item: Item }) {
  if (item.cover) return <img className="cover" src={item.cover} alt="" draggable={false} />;
  const hue = parseInt(item.book.id.slice(0, 4), 16) % 360;
  return (
    <span className={`cover plain tone-${hue % 5}`} style={{ ['--hue' as string]: hue }} aria-hidden="true">
      <span>{item.book.title}</span><small>{item.book.author}</small>
    </span>
  );
}

export function Continue({ item, className = 'btn gold' }: { item: Item; className?: string }) {
  return <button className={className} data-testid="continue" onClick={() => openBook(item.book.id)}>{item.progress ? 'Читать дальше' : 'Начать читать'}</button>;
}
export function Listen({ item, className = 'btn quiet' }: { item: Item; className?: string }) {
  return <button className={className} onClick={() => listenTo(item.book.id)}><Icon name="ears" />Слушать</button>;
}

/** Верхняя строка домашнего экрана: на телефоне меню внизу, поэтому смена вида и добавление книги живут здесь. */
export function HomeBar({ title, onLook, onAdd }: { title: string; onLook: () => void; onAdd: () => void }) {
  return (
    <header className="home-bar">
      <b>{title}</b>
      <button className="look-btn" onClick={onLook}><Icon name="look" /><span>Сменить вид</span></button>
      <button className="add-btn" onClick={onAdd}><Icon name="plus" /><span>Добавить книгу</span></button>
    </header>
  );
}

/** Переводчик нужен без интернета, поэтому предлагаем скачать его заранее, пока сеть есть. */
export function GetTranslator() {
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

/** Вся полка: нажатие открывает книгу. */
export function Shelf({ items, onAdd, onRemove, title = 'Полка' }: Pick<HomeProps, 'items' | 'onAdd' | 'onRemove'> & { title?: string }) {
  return (
    <section className="shelf-part">
      <div className="section-head">
        <h2>{title}</h2>
        <button className="btn quiet" onClick={onAdd}><Icon name="plus" />Добавить книгу</button>
      </div>
      <ul className="shelf">
        {items.map((i) => (
          <li key={i.book.id}>
            <button className="book" onClick={() => openBook(i.book.id)}>
              <span className="stand"><Cover item={i} /></span>
              <span className="title">{i.book.title}</span>
              <span className="author">{i.book.author}</span>
              <span className="state">{i.progress ? `${Math.floor(i.progress.fraction * 100)}%` : 'Новая'}{i.audio && <Icon name="ears" />}</span>
            </button>
            <button className="round remove" aria-label={`Убрать «${i.book.title}»`} onClick={() => onRemove(i.book)}><Icon name="trash" /></button>
          </li>
        ))}
        <li>
          <button className="book add" onClick={onAdd}>
            <span className="stand"><span className="cover slot"><Icon name="plus" />Перетащите книгу сюда или нажмите</span></span>
            <span className="title">Ваша книга</span><span className="author">EPUB, PDF, TXT</span>
          </button>
        </li>
      </ul>
    </section>
  );
}

/** Размер блока в точках экрана: сцены рисуются под него, а не растягиваются. */
export function useSize(): [(el: HTMLElement | null) => void, { w: number; h: number } | undefined] {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number }>();
  useEffect(() => {
    if (!el) return;
    const read = () => setSize((s) => (s && s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    read();
    const o = new ResizeObserver(read);
    o.observe(el);
    return () => o.disconnect();
  }, [el]);
  return [setEl, size];
}
