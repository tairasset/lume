import letters from '../../assets/art-letters.jpg';
import violin from '../../assets/art-violin.jpg';
import { openBook } from '../App';
import { plural } from '../hooks';
import { Continue, Cover, GetTranslator, HomeBar, Listen, Shelf, usePlace, type HomeProps } from './common';

export function Classic({ items, current, onAdd, onRemove, onLook, greeting, due, words, note, noteBook }: HomeProps) {
  const { now, left, percent } = usePlace(current);
  return (
    <div className="home">
      <HomeBar title="Lume" onLook={onLook} onAdd={onAdd} />
      <section className="hero">
        {current.cover && <img className="hero-wash" src={current.cover} alt="" />}
        <div className="hero-text">
          <p>{greeting}</p>
          <h1>{current.book.title}</h1>
          <p className="author">{current.book.author}</p>
          {current.progress && <><div className="track"><i style={{ width: `${percent}%` }} /></div><p className="left">{now?.title}, до конца {left}</p></>}
          <div className="row"><Continue item={current} /><Listen item={current} /></div>
        </div>
        <button className="tome" tabIndex={-1} aria-hidden="true" onClick={() => openBook(current.book.id)}><Cover item={current} /></button>
      </section>
      <GetTranslator />
      <div className="duo">
        <a className="scene" href="#/review" style={{ backgroundImage: `url(${violin})` }}>
          <h2>{due ? `${plural(due, 'слово ждёт', 'слова ждут', 'слов ждут')} повторения` : 'Слова из книг'}</h2>
          <p>{words.length ? words.map((w) => w.term).join(', ') : 'Нажмите на любое слово в книге: появится перевод, и его можно оставить здесь.'}</p>
        </a>
        <a className="scene" href="#/notes" style={{ backgroundImage: `url(${letters})` }}>
          <h2>{note ? 'Последняя заметка' : 'Ваши мысли'}</h2>
          <p>{note ? <>{note.text || `«${note.quote}»`}{noteBook && <small>{noteBook.title}</small>}</> : 'Выделите фразу в книге, чтобы сохранить цитату, написать или надиктовать мысль.'}</p>
        </a>
      </div>
      <Shelf items={items} onAdd={onAdd} onRemove={onRemove} />
    </div>
  );
}
