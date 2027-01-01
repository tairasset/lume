import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AiError, explainInContext, getAi, isReady } from '../core/ai';
import { db } from '../core/db';
import { COLORS, newCard } from '../core/knowledge';
import type { Book, NoteColor, Spot, Word } from '../core/model';
import { explainWord, translate, TranslatorMissing, type Gloss, type Query, type Translation } from '../translate/context';
import { Icon } from './icons';
import { speak, useLive } from './hooks';

export interface Pick {
  chapter: number;
  start: Spot;
  end: Spot;
  quote: string;
  /** Предложение с выделением; у выделения из нескольких абзацев — весь кусок. */
  query: Query;
  sentenceAt: Spot;
  paragraph: string;
  page?: number;
  /** Где на экране показать карточку. */
  rect: { left: number; right: number; top: number; bottom: number };
}

interface Props {
  pick: Pick;
  book: Book;
  auto: boolean;
  onSpan: (start: number, end: number) => void;
  onHighlight: (c: NoteColor) => void;
  onNote: () => void;
  /** Есть, если это место прозвучало в записи. */
  onListen?: () => void;
  onClose: () => void;
}

const WIDTH = 410;

export function TranslateCard({ pick, book, auto, onSpan, onHighlight, onNote, onListen, onClose }: Props) {
  const { query } = pick;
  const english = /^en/i.test(book.language);
  const [gloss, setGloss] = useState<Gloss | null>();
  const [tr, setTr] = useState<Translation>();
  const [fail, setFail] = useState<'missing' | 'error'>();
  const [all, setAll] = useState(false);
  const [ai, setAi] = useState<{ on: boolean; busy?: boolean; text?: string; error?: string }>({ on: false });
  const card = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<React.CSSProperties>({ visibility: 'hidden' });

  useEffect(() => { void getAi().then((c) => setAi((v) => ({ ...v, on: isReady(c) }))); }, []);
  useEffect(() => {
    if (!english) return setGloss(null);
    let alive = true;
    void (async () => {
      const g = await explainWord(query).catch(() => undefined);
      if (!alive) return;
      setGloss(g ?? null);
      const span = g ? { ...query, start: g.start, end: g.end } : query;
      if (g) onSpan(g.start, g.end);
      try {
        const t = await translate(span);
        if (alive) setTr(t);
      } catch (e) {
        console.error(e);
        if (alive) setFail(e instanceof TranslatorMissing ? 'missing' : 'error');
      }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, english]);

  useLayoutEffect(() => {
    if (innerWidth < 760) return setPos({});
    const h = card.current!.offsetHeight;
    const { rect } = pick;
    const left = Math.min(innerWidth - WIDTH - 16, Math.max(16, rect.left));
    const below = innerHeight - rect.bottom;
    setPos(below > h + 24 || below > rect.top
      ? { left, top: Math.max(16, Math.min(rect.bottom + 10, innerHeight - h - 16)) }
      : { left, bottom: Math.max(16, Math.min(innerHeight - rect.top + 10, innerHeight - h - 16)) });
  }, [pick, gloss, tr, fail, all, ai]);

  const id = gloss?.term.toLowerCase() ?? '';
  const saved = useLive(async () => (id ? ((await db.words.get(id)) ?? null) : null), [id]);
  const here = tr?.here || gloss?.senses[0]?.replace(/^(сущ|гл|прил|нареч|предл|союз|межд|мест|числ|мн\. ч)\.\s/, '').split(/[;,]/)[0] || '';
  const save = () => {
    if (!gloss) return;
    const now = Date.now();
    const w: Word = {
      id, term: gloss.term, ipa: gloss.ipa, here, senses: gloss.senses.slice(0, 6), sentence: query.sentence, at: [gloss.start, gloss.end],
      sentenceRu: tr?.text ?? '', bookId: book.id, chapter: pick.chapter, spot: pick.start, card: newCard(), createdAt: now, updatedAt: now,
    };
    void db.words.add(w).catch(() => undefined);
  };
  const autoDone = useRef(false);
  useEffect(() => {
    if (!auto || autoDone.current || !gloss || !here || (!tr && !fail) || saved !== null) return;
    autoDone.current = true;
    save();
  });

  const explain = async () => {
    setAi({ on: true, busy: true });
    try {
      setAi({ on: true, text: await explainInContext(pick.quote, query.sentence, pick.paragraph) });
    } catch (e) {
      setAi({ on: true, error: e instanceof AiError ? e.message : 'Не получилось. Попробуйте ещё раз.' });
    }
  };

  return (
    <div ref={card} className={`tcard${pick.rect.bottom > innerHeight * 0.48 ? ' above' : ''}`} style={pos} role="dialog" aria-label="Перевод" data-testid="tcard">
      <button className="round tcard-close" aria-label="Закрыть перевод" onClick={onClose}><Icon name="close" /></button>
      {gloss && (
        <div className="tcard-head">
          <h2>{gloss.term}</h2>
          {gloss.ipa && <span className="ipa">[{gloss.ipa}]</span>}
          <button className="round" aria-label="Произнести" onClick={() => speak(gloss.term)}><Icon name="sound" /></button>
        </div>
      )}
      {gloss && here && <p className="here" data-testid="here">{here}</p>}
      {english && (
        <p className={`sentence-ru${gloss ? '' : ' big'}`} data-testid="sentence-ru">
          {tr ? (tr.mark ? <>{tr.text.slice(0, tr.mark[0])}<mark>{tr.text.slice(...tr.mark)}</mark>{tr.text.slice(tr.mark[1])}</> : tr.text)
            : fail === 'missing' ? 'Перевод предложений лежит в папке lume-data. Она должна быть рядом с файлом Lume.html.'
            : fail ? 'Не удалось перевести предложение.'
            : <span className="waiting">Перевожу…</span>}
        </p>
      )}
      {gloss && gloss.senses.length > 0 && (
        <ol className="senses">
          {gloss.senses.slice(0, all ? 30 : 3).map((s, i) => <li key={i}>{s}</li>)}
          {gloss.senses.length > 3 && !all && <li className="more"><button className="link" onClick={() => setAll(true)}>Ещё {gloss.senses.length - 3}</button></li>}
        </ol>
      )}
      {ai.text && <p className="ai-text">{ai.text}</p>}
      {ai.error && <p className="error" role="alert">{ai.error}</p>}
      <div className="tcard-actions">
        {gloss && (saved
          ? <button className="btn quiet" onClick={() => void db.words.delete(id)}><Icon name="check" />В словаре</button>
          : <button className="btn primary" disabled={saved === undefined || (!here && !fail)} onClick={save}><Icon name="plus" />В словарь</button>)}
        <button className={`btn ${gloss ? 'quiet' : 'primary'}`} onClick={onNote}><Icon name="notes" />Заметка</button>
        {onListen && <button className="btn quiet" onClick={onListen}><Icon name="ears" />Слушать отсюда</button>}
        {ai.on && !ai.text && <button className="btn quiet" disabled={ai.busy} onClick={() => void explain()}><Icon name="spark" />{ai.busy ? 'Думаю…' : 'Объяснить'}</button>}
        <div className="swatches" role="group" aria-label="Выделить цветом">
          {(Object.entries(COLORS) as [NoteColor, string][]).map(([c, label]) => <button key={c} className={`swatch bg-${c}`} aria-label={`Выделить: ${label}`} onClick={() => onHighlight(c)} />)}
        </div>
      </div>
    </div>
  );
}
