import { useState } from 'react';
import art from '../assets/art-letters.jpg';
import { db } from '../core/db';
import { download, wordsCsv } from '../core/knowledge';
import { openBook } from './App';
import { plural, speak, useLive } from './hooks';
import { Icon } from './icons';

export function Words({ due }: { due: number }) {
  const words = useLive(() => db.words.orderBy('createdAt').reverse().toArray());
  const books = useLive(async () => new Map((await db.books.toArray()).map((b) => [b.id, b.title])));
  const [find, setFind] = useState('');
  const q = find.trim().toLowerCase();
  const list = words?.filter((w) => !q || `${w.term} ${w.here} ${w.senses.join(' ')} ${w.sentence}`.toLowerCase().includes(q)) ?? [];
  return (
    <div className="page">
      <header className="banner" style={{ backgroundImage: `url(${art})` }}>
        <h1>Словарь</h1>
        <p>{words?.length ? plural(words.length, 'слово', 'слова', 'слов') : 'Слова из ваших книг'}</p>
      </header>
      {words && !words.length ? (
        <p className="empty">Пока пусто. Откройте книгу, нажмите на незнакомое слово и выберите «В словарь». Предложение, в котором оно встретилось, сохранится вместе с ним.</p>
      ) : (
        <>
          <div className="tools">
            <label className="search"><Icon name="search" /><input type="search" aria-label="Найти слово" placeholder="Найти слово" value={find} onChange={(e) => setFind(e.target.value)} /></label>
            {due > 0 && <a className="btn gold" href="#/review">Повторить {due}</a>}
            <button className="btn quiet" onClick={() => download(new Blob([wordsCsv(words ?? [])], { type: 'text/csv' }), 'lume-words.csv')}><Icon name="down" />Таблица</button>
          </div>
          <ul className="words">
            {list.map((w) => (
              <li key={w.id}>
                <div className="word-main">
                  <h2>{w.term}</h2>
                  <button className="round" aria-label={`Произнести ${w.term}`} onClick={() => speak(w.term)}><Icon name="sound" /></button>
                  <p className="here">{w.here}</p>
                  {w.ipa && <span className="ipa">[{w.ipa}]</span>}
                </div>
                <div className="word-context">
                  <p className="en">{w.sentence.slice(0, w.at[0])}<mark>{w.sentence.slice(...w.at)}</mark>{w.sentence.slice(w.at[1])}</p>
                  {w.sentenceRu && <p className="ru">{w.sentenceRu}</p>}
                  {books?.has(w.bookId) && <button className="link" onClick={() => openBook(w.bookId, { chapter: w.chapter, ...w.spot })}>{books.get(w.bookId)}</button>}
                </div>
                <button className="round" aria-label={`Удалить ${w.term}`} onClick={() => void db.words.delete(w.id)}><Icon name="trash" /></button>
              </li>
            ))}
          </ul>
          {q && !list.length && <p className="empty">Такого слова в словаре нет.</p>}
        </>
      )}
    </div>
  );
}
