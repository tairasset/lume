import { useEffect, useRef, useState } from 'react';
import { openBook } from '../App';
import { Dialog } from '../Dialog';
import { time } from '../shelf';
import { Continue, Cover, done, GetTranslator, HomeBar, Listen, openSection, Shelf, usePlace, type HomeProps } from './common';

/** «Обложка»: экран окрашен книгой, обложки листаются, как пластинки. */
export function CoverFlow({ items, current, onPick, onAdd, onRemove, onLook }: HomeProps) {
  const { list, read, now, left, percent } = usePlace(current);
  const [toc, setToc] = useState(false);
  const at = items.indexOf(current);
  /** Ряд замкнут: слева от первой книги стоит последняя. */
  const offset = (n: number) => { const half = Math.floor((items.length - 1) / 2); return items.length < 3 ? n - at : ((n - at + half + items.length) % items.length) - half; };
  const move = (step: number) => { const next = items[(at + step + items.length) % items.length]; if (next) onPick(next.book.id); };
  const moveRef = useRef(move);
  moveRef.current = move;
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]') || (e.target as HTMLElement).closest?.('input,textarea')) return;
      if (e.key === 'ArrowRight') moveRef.current(1);
      if (e.key === 'ArrowLeft') moveRef.current(-1);
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, []);
  const from = useRef<number>(undefined);
  const swiped = useRef(false);
  return (
    <div className="home">
      <HomeBar title="Lume" onLook={onLook} onAdd={onAdd} />
      <section className="stagefront">
        <div className="coverflow" aria-label="Книги"
          onPointerDown={(e) => { from.current = e.clientX; swiped.current = false; }}
          onPointerUp={(e) => { const d = e.clientX - (from.current ?? e.clientX); from.current = undefined; if (Math.abs(d) > 32) { swiped.current = true; move(d < 0 ? 1 : -1); } }}>
          {items.map((i, n) => {
            const o = offset(n);
            if (Math.abs(o) > 4) return null;
            return (
              <button key={i.book.id} style={{ ['--o' as string]: o, ['--d' as string]: Math.abs(o), zIndex: 9 - Math.abs(o) }} data-far={Math.abs(o) > 3 || undefined}
                aria-label={o ? `Выбрать «${i.book.title}»` : `Открыть «${i.book.title}»`} tabIndex={Math.abs(o) > 2 ? -1 : 0}
                onClick={() => { if (swiped.current) return; if (o) onPick(i.book.id); else openBook(i.book.id); }}>
                <Cover item={i} />
              </button>
            );
          })}
        </div>
        <h1>{current.book.title}</h1>
        <p className="author">{current.book.author}</p>
        <div className="scrub">
          {list.map((s) => (
            <button key={s.from} style={{ flexGrow: s.size, ['--done' as string]: `${done(s, read) * 100}%` }} title={`${s.title}, ${time(s.size)}`} aria-label={`Открыть «${s.title}»`} onClick={() => openSection(current.book, s)}><i /></button>
          ))}
        </div>
        <p className="times"><span>{current.progress ? `${now?.title ?? ''}, ${percent}%` : 'Ещё не начата'}</span><span>{current.progress ? `${left} до конца главы` : `Вся книга, ${left}`}</span></p>
        <div className="controls">
          <button className="btn quiet" onClick={() => setToc(true)}>Оглавление</button>
          <Continue item={current} />
          <Listen item={current} />
        </div>
      </section>
      <GetTranslator />
      <Shelf items={items} onAdd={onAdd} onRemove={onRemove} title="Все книги" />
      {toc && (
        <Dialog label="Оглавление" onClose={() => setToc(false)}>
          <ol className="toc">
            {list.map((s) => <li key={s.from}><button aria-current={(current.progress && s === now) || undefined} onClick={() => openSection(current.book, s)}><span>{s.title}</span><small>{time(s.size)}</small></button></li>)}
          </ol>
        </Dialog>
      )}
    </div>
  );
}
