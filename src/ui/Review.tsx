import { useCallback, useEffect, useState } from 'react';
import art from '../assets/art-violin.jpg';
import { db } from '../core/db';
import { dueWords, grade, GRADES, intervals } from '../core/knowledge';
import type { Word } from '../core/model';
import { plural, speak } from './hooks';
import { Icon } from './icons';

export function Review() {
  const [queue, setQueue] = useState<Word[]>();
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(0);
  const [total, setTotal] = useState(0);
  useEffect(() => {
    void dueWords().then(setQueue);
    void db.words.count().then(setTotal);
  }, []);
  const word = queue?.[0];
  // Сначала узнаём слово, со второго раза вспоминаем его по пропуску в предложении.
  const cloze = !!word && (word.card.reps ?? 0) % 2 === 1 && !!word.sentence;

  const answer = useCallback(async (i: number) => {
    if (!word) return;
    const next = grade(word, GRADES[i]![0]);
    await db.words.put(next);
    setOpen(false);
    setDone((n) => n + 1);
    // Забытое возвращается в конец этой же очереди.
    setQueue((q) => [...q!.slice(1), ...(next.card.due - Date.now() < 20 * 60_000 ? [next] : [])]);
  }, [word]);

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!word || (e.target instanceof HTMLElement && e.target.closest('button,a') && e.key !== 'Escape' && !/^[1-4]$/.test(e.key))) return;
      if (!open && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); setOpen(true); }
      else if (open && /^[1-4]$/.test(e.key)) void answer(Number(e.key) - 1);
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, [word, open, answer]);

  const steps = word && open ? intervals(word) : [];
  return (
    <div className="review" style={{ backgroundImage: `url(${art})` }}>
      <h1 className="sr">Повторение</h1>
      {queue && !word && (
        <div className="card rest">
          <h2>{done ? 'На сегодня всё' : 'Повторять пока нечего'}</h2>
          <p>{done ? `Ответов: ${done}. Слова вернутся, когда начнут забываться.` : total ? `В словаре ${plural(total, 'слово', 'слова', 'слов')}, и все ещё свежи в памяти.` : 'Сохраните в книге несколько слов, и здесь появятся карточки.'}</p>
          <a className="btn gold" href="#/">К книгам</a>
        </div>
      )}
      {word && (
        <div className="card" key={word.id + done}>
          <p className="left">Осталось {queue!.length}</p>
          {cloze ? (
            <>
              <p className="ask">Какое слово пропущено?</p>
              <p className="context">{word.sentence.slice(0, word.at[0])}{open ? <mark>{word.sentence.slice(...word.at)}</mark> : <span className="gap" aria-label="пропуск" />}{word.sentence.slice(word.at[1])}</p>
              <p className="ru">{word.sentenceRu || word.here}</p>
            </>
          ) : (
            <>
              <h2>{word.term}</h2>
              <p className="context">{word.sentence.slice(0, word.at[0])}<mark>{word.sentence.slice(...word.at)}</mark>{word.sentence.slice(word.at[1])}</p>
            </>
          )}
          {open ? (
            <>
              <div className="answer">
                <p className="here">{cloze ? word.term : word.here}<button className="round" aria-label="Произнести" onClick={() => speak(word.term)}><Icon name="sound" /></button></p>
                {word.senses.length > 0 && <p className="ru">{word.senses.slice(0, 3).join('; ')}</p>}
              </div>
              <div className="grades">
                {GRADES.map(([, label], i) => <button key={label} className={`btn g${i}`} onClick={() => void answer(i)}>{label}<small>{steps[i]}</small></button>)}
              </div>
            </>
          ) : <button className="btn gold" onClick={() => setOpen(true)}>Показать ответ</button>}
        </div>
      )}
    </div>
  );
}
