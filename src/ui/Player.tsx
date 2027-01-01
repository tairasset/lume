import { Icon } from './icons';
import { useJob, useWork, workNote } from './AudioPanel';
import type { Narration } from './useNarration';

const clock = (s: number) => { const t = Math.max(0, Math.floor(s)); const h = Math.floor(t / 3600); return `${h ? `${h}:` : ''}${String(Math.floor(t / 60) % 60).padStart(h ? 2 : 1, '0')}:${String(t % 60).padStart(2, '0')}`; };
const RATES = [0.75, 0.9, 1, 1.15, 1.3, 1.5, 1.75, 2];
const SLEEP: (number | 'track' | undefined)[] = [undefined, 15, 30, 60, 'track'];

export function Player({ n, bookId, onPlay, onRepeat, onMore, onClose }: { n: Narration; bookId: string; onPlay: () => void; onRepeat: () => void; onMore: () => void; onClose: () => void }) {
  const t = n.tracks[n.track];
  const job = useJob();
  const working = useWork();
  const work = working?.bookId === bookId && (n.waiting || working.stage === 'error' || working.stage === 'limit') ? working : undefined;
  const next = <T,>(list: T[], v: T) => list[(list.indexOf(v) + 1) % list.length]!;
  return (
    <footer className={`player${n.waiting ? ' waiting' : ''}`} data-testid="player">
      <div className="seek">
        <span>{clock(n.time)}</span>
        <input type="range" aria-label="Место в записи" min={0} max={Math.round(t?.seconds ?? 1)} value={Math.round(n.time)} onChange={(e) => n.seek(n.track, Number(e.target.value))} />
        <span>{clock((t?.seconds ?? 0) - n.time)}</span>
      </div>
      <div className="keys">
        <button className="text" aria-label="Скорость" onClick={() => n.setRate(next(RATES, n.rate))}>{String(n.rate).replace('.', ',')}×</button>
        <button className="round" aria-label="Повторить предложение" onClick={onRepeat}><Icon name="repeat" /></button>
        <button className="text" aria-label="Назад на 15 секунд" onClick={() => n.skip(-15)}>−15</button>
        <button className="play" aria-label={n.playing ? 'Пауза' : 'Слушать'} onClick={n.playing ? n.pause : onPlay}><Icon name={n.playing ? 'pause' : 'play'} /></button>
        <button className="text" aria-label="Вперёд на 15 секунд" onClick={() => n.skip(15)}>+15</button>
        <button className={n.sleep ? 'text' : 'round'} aria-label="Таймер сна" aria-pressed={!!n.sleep} onClick={() => n.setSleep(next(SLEEP, n.sleep))}><Icon name="moon" />{n.sleep && <small>{n.sleep === 'track' ? 'конец части' : n.sleep}</small>}</button>
        <button className="round" aria-label="Запись" onClick={onMore}><Icon name="more" /></button>
      </div>
      {job?.bookId === bookId && !job.error && <p className="note">Сопоставляю с текстом, {Math.floor((job.done / job.total) * 100)}%</p>}
      {work && <p className={`note${work.stage === 'error' ? ' error' : ''}`} role="status">{work.stage === 'read' ? 'Голос готовит продолжение…' : workNote(work)}</p>}
      {n.trouble && <p className="note error" role="alert">{n.trouble}</p>}
      <button className="round shut" aria-label="Закрыть плеер" onClick={onClose}><Icon name="close" /></button>
    </footer>
  );
}
