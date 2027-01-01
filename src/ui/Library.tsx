import { useEffect, useMemo, useRef, useState } from 'react';
import type { LookName } from '../core/appearance';
import { db, deleteBook } from '../core/db';
import type { Book } from '../core/model';
import { Dialog } from './Dialog';
import { useLive } from './hooks';
import { Classic } from './homes/Classic';
import type { HomeProps } from './homes/common';
import { CoverFlow } from './homes/CoverFlow';
import { Diary } from './homes/Diary';
import { Peak } from './homes/Peak';
import { Room } from './homes/Room';
import { shelf, type Item } from './shelf';

const HOMES: Record<LookName, (p: HomeProps) => React.ReactNode> = { cover: CoverFlow, room: Room, diary: Diary, peak: Peak, classic: Classic };

export function Library({ onFiles, due, look, onLook, onCurrent }: { onFiles: (f: File[]) => void; due: number; look: LookName; onLook: () => void; onCurrent: (i: Item) => void }) {
  const items = useLive(shelf);
  const words = useLive(() => db.words.orderBy('createdAt').reverse().limit(5).toArray());
  const note = useLive(async () => (await db.notes.orderBy('createdAt').last()) ?? null);
  const [picked, setPicked] = useState<string>();
  const [removing, setRemoving] = useState<Book>();
  const input = useRef<HTMLInputElement>(null);
  const greeting = useMemo(() => {
    const h = new Date().getHours();
    return h < 5 ? 'Доброй ночи' : h < 12 ? 'Доброе утро' : h < 18 ? 'Добрый день' : 'Добрый вечер';
  }, []);
  const current = items?.find((i) => i.book.id === picked) ?? items?.find((i) => i.progress) ?? items?.[0];
  useEffect(() => { if (current) onCurrent(current); }, [current, onCurrent]);

  const Home = HOMES[look];
  const add = () => input.current?.click();
  return (
    <>
      <input ref={input} data-testid="book-input" type="file" multiple accept=".epub,.pdf,.txt,application/epub+zip,application/pdf,text/plain" hidden
        onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ''; onFiles(f); }} />
      {items && !current && <div className="home first"><h1>Lume</h1><p>Добавьте книгу: EPUB, PDF или TXT.</p><button className="btn gold" onClick={add}>Добавить книгу</button></div>}
      {items && current && (
        <Home items={items} current={current} onPick={setPicked} onAdd={add} onRemove={setRemoving} onLook={onLook} greeting={greeting} due={due} words={words ?? []}
          note={note ?? undefined} noteBook={items.find((i) => i.book.id === note?.bookId)?.book} />
      )}
      {removing && (
        <Dialog label="Убрать книгу" onClose={() => setRemoving(undefined)}>
          <p>Убрать «{removing.title}» с полки? Место чтения и запись удалятся, заметки и слова останутся.</p>
          <div className="dialog-actions"><span />
            <button className="btn quiet" onClick={() => setRemoving(undefined)}>Оставить</button>
            <button className="btn danger" onClick={() => { const { id } = removing; setRemoving(undefined); void deleteBook(id); }}>Убрать</button>
          </div>
        </Dialog>
      )}
    </>
  );
}
