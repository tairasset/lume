import { useEffect, useRef, useState } from 'react';
import { AiError, getAi, isReady, tidyNote } from '../core/ai';
import { db } from '../core/db';
import { COLORS, KINDS } from '../core/knowledge';
import type { Note, NoteColor, NoteKind } from '../core/model';
import { Dialog } from './Dialog';
import { Icon } from './icons';

const LIMIT = 10 * 60;

function Voice({ value, onChange }: { value: Note['voice']; onChange: (v: Note['voice']) => void }) {
  const [recorder, setRecorder] = useState<MediaRecorder>();
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState('');
  const [url, setUrl] = useState('');
  const live = useRef<MediaRecorder>(undefined);
  useEffect(() => {
    if (!value) return setUrl('');
    const u = URL.createObjectURL(new Blob([value.data], { type: value.mime }));
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [value]);
  useEffect(() => {
    if (!recorder) return;
    const from = Date.now();
    const t = setInterval(() => {
      const s = Math.round((Date.now() - from) / 1000);
      setSeconds(s);
      if (s >= LIMIT && recorder.state === 'recording') recorder.stop();
    }, 250);
    return () => clearInterval(t);
  }, [recorder]);
  useEffect(() => () => live.current?.stream.getTracks().forEach((t) => t.stop()), []);

  const start = async () => {
    setError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const r = new MediaRecorder(stream);
      const parts: Blob[] = [];
      const from = Date.now();
      r.ondataavailable = (e) => parts.push(e.data);
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        setRecorder(undefined);
        const mime = r.mimeType || 'audio/webm';
        void new Blob(parts, { type: mime }).arrayBuffer().then((data) => onChange({ data, mime, seconds: Math.max(1, Math.round((Date.now() - from) / 1000)) }));
      };
      r.start(1000);
      live.current = r;
      setSeconds(0);
      setRecorder(r);
    } catch {
      setError('Нет доступа к микрофону. Разрешите его в браузере и попробуйте снова.');
    }
  };
  return (
    <div className="voice">
      {recorder ? (
        <button className="btn rec" onClick={() => recorder.stop()}><i />Остановить, {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</button>
      ) : value ? (
        <><audio controls src={url} /><button className="round" aria-label="Удалить запись" onClick={() => onChange(undefined)}><Icon name="trash" /></button></>
      ) : (
        <button className="btn quiet" onClick={() => void start()}><Icon name="mic" />Надиктовать</button>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

export function NoteEditor({ note, isNew, onClose }: { note: Note; isNew: boolean; onClose: () => void }) {
  const [n, setN] = useState(note);
  const [ai, setAi] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { void getAi().then((c) => setAi(isReady(c))); }, []);
  const patch = (p: Partial<Note>) => setN((v) => ({ ...v, ...p }));
  const save = async () => {
    await db.notes.put({ ...n, text: n.text.trim(), updatedAt: Date.now() });
    onClose();
  };
  const tidy = async () => {
    setBusy(true);
    setError('');
    try {
      const text = await tidyNote(n.text);
      setN((v) => ({ ...v, original: v.original ?? v.text, text }));
    } catch (e) {
      setError(e instanceof AiError ? e.message : 'Не получилось. Попробуйте ещё раз.');
    }
    setBusy(false);
  };
  return (
    <Dialog label="Заметка" onClose={onClose} wide>
      {n.quote && <blockquote className="quote"><span className={`ink-${n.color}`}>{n.quote}</span></blockquote>}
      <div className="chips" role="group" aria-label="Вид заметки">
        {(Object.entries(KINDS) as [NoteKind, string][]).map(([k, label]) => <button key={k} className="chip" aria-pressed={n.kind === k} onClick={() => patch({ kind: k })}>{label}</button>)}
      </div>
      <textarea autoFocus aria-label="Ваша мысль" placeholder="Что вы об этом думаете?" value={n.text} rows={5}
        onChange={(e) => patch({ text: e.target.value, ...(n.kind === 'quote' && e.target.value ? { kind: 'thought' as const } : {}) })} />
      {n.original !== undefined && n.original !== n.text && (
        <p className="hint">Исправлено AI. <button className="link" onClick={() => patch({ text: n.original!, original: undefined })}>Вернуть мой вариант</button></p>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="note-tools">
        <Voice value={n.voice} onChange={(voice) => patch({ voice })} />
        {ai && n.text.trim() && <button className="btn quiet" disabled={busy} onClick={() => void tidy()}><Icon name="spark" />{busy ? 'Правлю…' : 'Привести в порядок'}</button>}
        <div className="swatches" role="group" aria-label="Цвет">
          {(Object.entries(COLORS) as [NoteColor, string][]).map(([c, label]) => <button key={c} className={`swatch bg-${c}`} aria-label={label} aria-pressed={n.color === c} onClick={() => patch({ color: c })} />)}
        </div>
      </div>
      <div className="dialog-actions">
        {!isNew && <button className="btn danger" onClick={() => void db.notes.delete(n.id).then(onClose)}>Удалить</button>}
        <span />
        <button className="btn quiet" onClick={onClose}>Отмена</button>
        <button className="btn primary" onClick={() => void save()}>Сохранить</button>
      </div>
    </Dialog>
  );
}
