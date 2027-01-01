import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Spot } from '../core/model';
import { translate, TranslatorMissing } from '../translate/context';

/** Предложение, на которое навели курсор или положили палец. */
export interface PeekAt {
  start: Spot;
  end: Spot;
  text: string;
  /** Видимая часть предложения на экране и колонка, в которой оно стоит. */
  box: { top: number; bottom: number; left: number; width: number };
  touch: boolean;
}

/** Русский текст рядом с английским предложением. Переводит само устройство. */
export function Peek({ at }: { at: PeekAt }) {
  const [text, setText] = useState<string>();
  const [slow, setSlow] = useState(false);
  const [fail, setFail] = useState<string>();
  const el = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState<number>();

  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => alive && setSlow(true), 2500);
    translate({ sentence: at.text, start: 0, end: at.text.length }).then(
      (r) => { if (alive) setText(r.text); },
      (e: unknown) => {
        console.error(e);
        if (alive) setFail(!(e instanceof TranslatorMissing) ? 'Не удалось перевести это предложение.'
          : __SINGLE__ ? 'Переводчик лежит в папке lume-data. Она должна быть рядом с файлом Lume.html.'
          : 'Переводчик ещё не скачан. Подключитесь к интернету один раз, дальше он работает без сети.');
      },
    );
    return () => { alive = false; clearTimeout(t); };
  }, [at.text]);

  useLayoutEffect(() => {
    const h = el.current!.offsetHeight;
    const above = at.box.top - h - 8;
    const below = at.box.bottom + 8;
    const fitsAbove = above >= 8;
    const fitsBelow = below + h <= innerHeight - 8;
    // Под пальцем перевода не видно, поэтому на телефоне он встаёт сверху.
    setTop(at.touch ? (fitsAbove ? above : fitsBelow ? below : 8) : fitsBelow ? below : fitsAbove ? above : innerHeight - h - 8);
  }, [at, text, fail, slow]);

  return (
    <div ref={el} className="peek" role="status" data-testid="peek" lang="ru"
      style={{ left: at.box.left, width: at.box.width, top: top ?? 0, visibility: top === undefined ? 'hidden' : 'visible' }}>
      {text ?? fail ?? (slow ? 'Готовлю переводчик. Это нужно один раз за чтение…' : 'Перевожу…')}
    </div>
  );
}
