import { useEffect, useState } from 'react';
import art from '../assets/art-mill.jpg';
import { db } from '../core/db';
import { download, KINDS, notesMarkdown } from '../core/knowledge';
import type { Note, NoteKind } from '../core/model';
import { openBook } from './App';
import { plural, useLive } from './hooks';
import { Icon } from './icons';
import { NoteEditor } from './NoteEditor';

function Sound({ voice }: { voice: NonNullable<Note['voice']> }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const u = URL.createObjectURL(new Blob([voice.data], { type: voice.mime }));
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [voice]);
  return <audio controls src={url} />;
}

export function Notes() {
  const notes = useLive(() => db.notes.orderBy('createdAt').reverse().toArray());
  const books = useLive(async () => new Map((await db.books.toArray()).map((b) => [b.id, b])));
  const [kind, setKind] = useState<NoteKind>();
  const [book, setBook] = useState('');
  const [find, setFind] = useState('');
  const [editing, setEditing] = useState<Note>();
  const q = find.trim().toLowerCase();
  const list = notes?.filter((n) => (!kind || n.kind === kind) && (!book || n.bookId === book) && (!q || `${n.text} ${n.quote}`.toLowerCase().includes(q))) ?? [];
  const used = [...new Set(notes?.map((n) => n.bookId))];
  return (
    <div className="page">
      <header className="banner" style={{ backgroundImage: `url(${art})` }}>
        <h1>Заметки</h1>
        <p>{notes?.length ? plural(notes.length, 'запись', 'записи', 'записей') : 'Цитаты и ваши мысли о них'}</p>
      </header>
      {notes && !notes.length ? (
        <p className="empty">Пока пусто. Выделите фразу в книге: её можно отметить цветом, дополнить своей мыслью или голосом.</p>
      ) : (
        <>
          <div className="tools">
            <label className="search"><Icon name="search" /><input type="search" aria-label="Найти в заметках" placeholder="Найти в заметках" value={find} onChange={(e) => setFind(e.target.value)} /></label>
            {used.length > 1 && (
              <select aria-label="Книга" value={book} onChange={(e) => setBook(e.target.value)}>
                <option value="">Все книги</option>
                {used.map((id) => <option key={id} value={id}>{books?.get(id)?.title ?? 'Удалённая книга'}</option>)}
              </select>
            )}
            <button className="btn quiet" onClick={() => download(new Blob([notesMarkdown(list, books ?? new Map())], { type: 'text/markdown' }), 'lume-notes.md')}><Icon name="down" />Markdown</button>
          </div>
          <div className="chips" role="group" aria-label="Вид заметок">
            <button className="chip" aria-pressed={!kind} onClick={() => setKind(undefined)}>Все</button>
            {(Object.entries(KINDS) as [NoteKind, string][]).map(([k, label]) => <button key={k} className="chip" aria-pressed={kind === k} onClick={() => setKind(k)}>{label}</button>)}
          </div>
          <ul className="notes">
            {list.map((n) => (
              <li key={n.id}>
                {n.text && <p className="thought">{n.text}</p>}
                {n.quote && <blockquote><span className={`ink-${n.color}`}>{n.quote}</span></blockquote>}
                {n.voice && <Sound voice={n.voice} />}
                <footer>
                  <span>{KINDS[n.kind]}</span>
                  {books?.has(n.bookId) && <button className="link" onClick={() => openBook(n.bookId, { chapter: n.chapter, ...n.start })}>{books.get(n.bookId)!.title}{n.page ? `, стр. ${n.page}` : ''}</button>}
                  <button className="link" onClick={() => setEditing(n)}>Изменить</button>
                </footer>
              </li>
            ))}
          </ul>
          {!list.length && <p className="empty">Ничего не нашлось. Попробуйте другой фильтр.</p>}
        </>
      )}
      {editing && <NoteEditor note={editing} isNew={false} onClose={() => setEditing(undefined)} />}
    </div>
  );
}
