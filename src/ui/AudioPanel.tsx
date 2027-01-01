import { useRef, useState, useSyncExternalStore } from 'react';
import { SoundError } from '../audio/decode';
import { fetchReady, readyFor } from '../audio/ready';
import { addRecording, currentJob, pendingTracks, stopSync, syncBook, watchJob } from '../audio/sync';
import { removeAudio } from '../core/db';
import type { Book } from '../core/model';
import { plural, useLive } from './hooks';
import { Icon } from './icons';
import type { Narration } from './useNarration';

const hours = (s: number) => { const m = Math.round(s / 60); return m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч ${m % 60} мин`; };
export const useJob = () => useSyncExternalStore(watchJob, currentJob);
export const ACCEPT = '.mp3,.m4b,.m4a,.aac,audio/mpeg,audio/mp4,audio/x-m4b';

/** Запись к книге: добавить свою, скачать готовую, сопоставить с текстом. */
export function AudioPanel({ book, n, onListen }: { book: Book; n: Narration; onListen: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [sure, setSure] = useState(false);
  const job = useJob();
  const pending = useLive(() => pendingTracks(book.id), [book.id, n.tracks.length, job?.bookId]);
  const ready = readyFor(book.fileName);
  const mine = job?.bookId === book.id ? job : undefined;
  const total = n.tracks.reduce((a, t) => a + t.seconds, 0);

  const add = async (files: File[]) => {
    if (!files.length) return;
    setError('');
    setBusy('Открываю запись…');
    try {
      await addRecording(book.id, files);
      void navigator.storage?.persist?.();
      void syncBook(book.id);
    } catch (e) {
      console.error(e);
      setError(e instanceof SoundError ? e.message : e instanceof Error && /quota/i.test(e.name + e.message) ? 'На устройстве не хватает места для этой записи.' : 'Не получилось добавить запись.');
    }
    setBusy('');
  };
  const take = async () => {
    if (!ready) return;
    setError('');
    setBusy('Скачиваю запись…');
    try {
      await fetchReady(book.id, book.fileName, ready, (k) => setBusy(`Скачиваю запись, ${k} из ${ready.files.length}`));
      void navigator.storage?.persist?.();
      void syncBook(book.id);
    } catch (e) {
      console.error(e);
      setError('Запись не скачалась. Проверьте интернет и попробуйте ещё раз.');
    }
    setBusy('');
  };

  return (
    <div className="audio-panel">
      <h2>Слушать книгу</h2>
      <input ref={input} data-testid="audio-input" type="file" hidden multiple accept={ACCEPT} onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ''; void add(f); }} />
      {busy ? <p className="busy" role="status"><i className="spin" />{busy}</p> : n.tracks.length > 0 ? (
        <>
          <p>{n.tracks.length > 1 ? `${plural(n.tracks.length, 'файл', 'файла', 'файлов')}, ${hours(total)}` : `${n.tracks[0]!.name}, ${hours(total)}`}</p>
          <button className="btn gold" onClick={onListen}><Icon name="play" />Слушать с этой страницы</button>
          {mine && !mine.error && (
            <div className="syncing" role="status">
              <p>{mine.stage === 'load' ? 'Готовлю распознавание, первый раз это 30 МБ…' : `Сопоставляю с текстом: ${Math.floor((mine.done / mine.total) * 100)}%. Слушать и читать можно уже сейчас, Lume закрывать не нужно.`}</p>
              <div className="track"><i style={{ width: `${(mine.done / mine.total) * 100}%` }} /></div>
              <button className="link" onClick={stopSync}>Остановить</button>
            </div>
          )}
          {!mine && !!pending?.length && <div className="syncing"><p>Запись ещё не вся сопоставлена с текстом.</p><button className="btn quiet" disabled={!!job && !job.error} onClick={() => void syncBook(book.id)}>{n.synced ? 'Продолжить' : 'Сопоставить с текстом'}</button></div>}
          {!mine && pending && !pending.length && <p className="ok">{n.synced ? 'Текст и голос идут вместе.' : 'Запись не совпала с текстом книги. Слушать можно, но без подсветки: возможно, это другой перевод или другая книга.'}</p>}
          {mine?.error && <div className="syncing"><p className="error">{mine.error}</p><button className="btn quiet" onClick={() => void syncBook(book.id)}>Продолжить</button></div>}
          <hr />
          <div className="row">
            <button className="btn quiet" onClick={() => input.current?.click()}>Заменить запись</button>
            {sure ? <button className="btn danger" onClick={() => { setSure(false); if (mine) stopSync(); n.pause(); void removeAudio(book.id); }}>Точно убрать</button> : <button className="btn quiet" onClick={() => setSure(true)}><Icon name="trash" />Убрать</button>}
          </div>
        </>
      ) : (
        <>
          {ready && (
            <div className="ready">
              <b>Есть живая запись</b>
              <p>Читает {ready.reader}, {hours(ready.seconds)}, {ready.mb} МБ. LibriVox, бесплатно.</p>
              <button className="btn gold" onClick={() => void take()}><Icon name="down" />Скачать запись</button>
            </div>
          )}
          <button className={`btn ${ready ? 'quiet' : 'gold'}`} onClick={() => input.current?.click()}><Icon name="plus" />Добавить свой файл</button>
          <p className="hint">MP3, M4B или M4A, можно несколько файлов сразу. На компьютере запись можно просто перетащить на книгу. Lume сам найдёт в тексте то, что читает диктор, и будет подсвечивать. Запись никуда не отправляется.</p>
          {!ready && <p className="hint">Бесплатные записи старых книг есть на <a href={`https://librivox.org/search?q=${encodeURIComponent(book.title)}&search_form=advanced`} target="_blank" rel="noopener noreferrer">LibriVox</a>.</p>}
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
