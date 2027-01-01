import { useRef, useState, useSyncExternalStore } from 'react';
import { SoundError } from '../audio/decode';
import { currentDownload, downloadReady, forgetFiles, readyFor, stopDownload, streamReady, watchDownload } from '../audio/ready';
import { addRecording, currentJob, pendingTracks, stopSync, syncBook, watchJob } from '../audio/sync';
import { removeAudio } from '../core/db';
import { currentWork, forgetVoice, getPlan, pauseVoice, watchWork, type Work } from '../voice/narrate';
import { voiceOf, type Voice } from '../voice/voices';
import type { Book } from '../core/model';
import { plural, useLive } from './hooks';
import { Icon } from './icons';
import type { Narration } from './useNarration';
import { VoicePicker } from './VoicePicker';

const hours = (s: number) => { const m = Math.round(s / 60); return m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч ${m % 60} мин`; };
export const useJob = () => useSyncExternalStore(watchJob, currentJob);
export const useWork = () => useSyncExternalStore(watchWork, currentWork);
const when = (t: number) => `${new Date(t).toDateString() === new Date().toDateString() ? '' : 'завтра '}после ${new Date(t).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })}`;
/** Чем сейчас занят голос, одной строкой. */
export const workNote = (w: Work): string => ({
  load: w.part === undefined ? 'Загружаю голос…' : `Скачиваю голос, ${Math.round(w.part * 100)}%. Это только в первый раз.`,
  read: 'Читаю вперёд…',
  ahead: 'Запас готов, дальше озвучу по ходу чтения.',
  limit: `${w.note} Продолжу ${when(w.until ?? 0)}, если Lume будет открыта.`,
  done: 'Озвучено до конца книги.',
  error: w.note ?? '',
})[w.stage];
export const ACCEPT = '.mp3,.m4b,.m4a,.aac,audio/mpeg,audio/mp4,audio/x-m4b';

/** Запись к книге: добавить свою, скачать готовую, сопоставить с текстом. */
export function AudioPanel({ book, n, onListen, onStream, onVoice }: { book: Book; n: Narration; onListen: () => void; onStream: () => void; onVoice: (v: Voice, whole?: boolean) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [sure, setSure] = useState(false);
  const job = useJob();
  const working = useWork();
  const work = working?.bookId === book.id ? working : undefined;
  const plan = useLive(() => getPlan(book.id).then((p) => p ?? null), [book.id]);
  const reader = voiceOf(plan?.voice);
  const [choose, setChoose] = useState(false);
  const english = /^en/i.test(book.language);
  const load = useSyncExternalStore(watchDownload, currentDownload);
  const pending = useLive(() => pendingTracks(book.id), [book.id, n.tracks.length, job?.bookId]);
  const ready = readyFor(book.fileName);
  const mine = job?.bookId === book.id ? job : undefined;
  const online = n.tracks.filter((t) => t.url);
  const left = online.filter((t) => !t.file).length;
  const loading = load?.bookId === book.id ? load : undefined;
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
  /** Запись звучит из сети: скачивать её заранее не нужно. */
  const stream = async () => {
    if (!ready) return;
    n.unlock();
    setError('');
    setBusy('Подключаю запись…');
    try {
      await streamReady(book.id, book.fileName, ready);
      onStream();
    } catch (e) {
      console.error(e);
      setError('Не получилось подключить запись. Проверьте интернет и попробуйте ещё раз.');
    }
    setBusy('');
  };

  return (
    <div className="audio-panel">
      <h2>Слушать книгу</h2>
      <input ref={input} data-testid="audio-input" type="file" hidden multiple accept={ACCEPT} onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ''; void add(f); }} />
      {busy ? <p className="busy" role="status"><i className="spin" />{busy}</p> : reader ? (
        <>
          <p>Читает Lume: {reader.label.toLowerCase()} голос{reader.engine === 'gemini' ? ' Gemini' : ''}. {total >= 60 ? `Озвучено ${hours(total)}.` : ''}</p>
          <button className="btn gold" onClick={onListen}><Icon name="play" />Слушать с этой страницы</button>
          <div className="syncing">
            <p role="status" className={work?.stage === 'error' ? 'error' : undefined}>{work ? workNote(work) : plan?.paused ? 'Озвучивание остановлено. Готовое можно слушать.' : 'Озвучу дальше, когда начнёте слушать.'}</p>
            {work && work.stage !== 'error' ? work.stage !== 'done' && <button className="link" onClick={() => void pauseVoice(book.id)}>Остановить</button>
              : <button className="btn quiet" onClick={() => onVoice(reader, plan?.whole)}>Озвучивать дальше</button>}
            {!plan?.whole && work?.stage !== 'done' && <button className="btn quiet" onClick={() => onVoice(reader, true)}>Озвучить всю книгу</button>}
            {plan?.whole && reader.engine === 'kokoro' && work && <p className="hint">Озвучиваю всю книгу. Это долго, держите Lume открытой. Готовое сохраняется.</p>}
          </div>
          {choose ? <VoicePicker value={reader.id} onPick={(v) => { setChoose(false); onVoice(v); }} /> : <button className="link" onClick={() => setChoose(true)}>Сменить голос</button>}
          <hr />
          <div className="row">
            {sure ? <button className="btn danger" onClick={() => { setSure(false); n.pause(); void forgetVoice(book.id); }}>Точно убрать озвученное</button> : <button className="btn quiet" onClick={() => setSure(true)}><Icon name="trash" />Убрать голос</button>}
          </div>
        </>
      ) : n.tracks.length > 0 ? (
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
          {online.length > 0 && (
            <div className="syncing">
              {loading && !loading.error ? (
                <>
                  <p role="status">Скачиваю, {loading.done} из {loading.total}. Слушать и читать можно уже сейчас.</p>
                  <div className="track"><i style={{ width: `${(loading.done / loading.total) * 100}%` }} /></div>
                  <button className="link" onClick={stopDownload}>Остановить</button>
                </>
              ) : left ? (
                <>
                  <p>{loading?.error ?? 'Запись звучит из интернета. Чтобы слушать без сети, скачайте её.'}</p>
                  <button className="btn quiet" disabled={!!load && !load.error} onClick={() => void downloadReady(book.id)}><Icon name="down" />{left < online.length ? 'Докачать' : 'Скачать'}{ready && left === online.length ? `, ${ready.mb} МБ` : ''}</button>
                </>
              ) : (
                <>
                  <p>Запись скачана, можно слушать без интернета.</p>
                  <button className="link" onClick={() => void forgetFiles(book.id)}>Удалить файлы и слушать из сети</button>
                </>
              )}
            </div>
          )}
          <hr />
          <div className="row">
            <button className="btn quiet" onClick={() => input.current?.click()}>Заменить запись</button>
            {sure ? <button className="btn danger" onClick={() => { setSure(false); if (mine) stopSync(); if (loading) stopDownload(); n.pause(); void removeAudio(book.id); }}>Точно убрать</button> : <button className="btn quiet" onClick={() => setSure(true)}><Icon name="trash" />Убрать</button>}
          </div>
        </>
      ) : (
        <>
          {ready && (
            <div className="ready">
              <b>Есть живая запись</b>
              <p>Читает {ready.reader}, {hours(ready.seconds)}. LibriVox, бесплатно. Текст подсвечивается вслед за голосом.</p>
              <button className="btn gold" onClick={() => void stream()}><Icon name="play" />Слушать сейчас</button>
              <p className="hint">Скачивать не нужно. Если понадобится слушать без интернета, запись можно будет скачать здесь же, это {ready.mb} МБ.</p>
            </div>
          )}
          <button className={`btn ${ready ? 'quiet' : 'gold'}`} onClick={() => input.current?.click()}><Icon name="plus" />Добавить свой файл</button>
          <p className="hint">MP3, M4B или M4A, можно несколько файлов сразу. На компьютере запись можно просто перетащить на книгу. Lume сама найдёт в тексте то, что читает диктор, и будет подсвечивать. Запись никуда не отправляется.</p>
          {english && (choose ? <VoicePicker onPick={(v) => { setChoose(false); onVoice(v); }} /> : <button className="btn quiet" onClick={() => setChoose(true)}><Icon name="ears" />Пусть читает Lume</button>)}
          {!ready && <p className="hint">Бесплатные записи старых книг есть на <a href={`https://librivox.org/search?q=${encodeURIComponent(book.title)}&search_form=advanced`} target="_blank" rel="noopener noreferrer">LibriVox</a>.</p>}
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
