import { openBook } from '../App';
import { plural, useLive } from '../hooks';
import { thisWeek } from '../shelf';
import { Continue, Cover, GetTranslator, HomeBar, Listen, Shelf, usePlace, type HomeProps } from './common';

/** «Ежедневник»: страница тетради с вклеенной обложкой, стикером и неделей чтения. */
export function Diary({ items, current, onAdd, onRemove, onLook, due, words, note, noteBook }: HomeProps) {
  const { now, left, percent } = usePlace(current);
  const week = useLive(thisWeek);
  return (
    <div className="home">
      <HomeBar title="Читаю сейчас" onLook={onLook} onAdd={onAdd} />
      <div className="spreadpage">
        <section className="reading-now">
          <button className="photo" tabIndex={-1} aria-hidden="true" onClick={() => openBook(current.book.id)}><Cover item={current} /></button>
          <div>
            <h1><span>{current.book.title}</span></h1>
            <p className="author">{current.book.author}</p>
            <p className="hand">{current.progress ? `«${now?.title ?? ''}», ещё ${left}` : `новая книга, ${left}`}</p>
            <div className="meter" role="img" aria-label={`Прочитано ${percent}%`}><i style={{ width: `${percent}%` }} /></div>
            <div className="row"><Continue item={current} /><Listen item={current} /></div>
          </div>
        </section>
        <aside>
          <a className="sticky" href="#/notes">
            <b>{note ? 'Последняя мысль' : 'Место для мысли'}</b>
            <p className="hand">{note ? note.text || note.quote : 'Выделите фразу в книге, и она окажется здесь.'}</p>
            {noteBook && <small>{noteBook.title}</small>}
          </a>
          <div className="week"><b>Эта неделя</b><ul>{week?.map((d) => <li key={d.name} data-read={d.read || undefined} data-today={d.today || undefined} aria-label={`${d.name}: ${d.read ? 'чтение было' : 'чтения не было'}`}>{d.name}</li>)}</ul></div>
          <a className="due" href="#/review">{due ? `Повторить ${plural(due, 'слово', 'слова', 'слов')}: ${words.slice(0, 3).map((w) => w.term).join(', ')}` : words.length ? 'Слова на сегодня повторены' : 'Нажмите на слово в книге, и оно попадёт в словарь'}</a>
        </aside>
      </div>
      <GetTranslator />
      <Shelf items={items} onAdd={onAdd} onRemove={onRemove} />
    </div>
  );
}
