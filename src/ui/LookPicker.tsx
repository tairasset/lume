import { useEffect } from 'react';
import { LOOKS, type LookName } from '../core/appearance';
import classic from '../assets/look-classic.webp';
import cover from '../assets/look-cover.webp';
import diary from '../assets/look-diary.webp';
import peak from '../assets/look-peak.webp';
import room from '../assets/look-room.webp';
import { Icon } from './icons';

const SHOTS: Record<LookName, string> = { cover, room, diary, peak, classic };

export function LookCards({ value, onChange }: { value: LookName; onChange: (l: LookName) => void }) {
  return (
    <div className="look-cards" role="group" aria-label="Вид приложения">
      {(Object.keys(LOOKS) as LookName[]).map((l) => (
        <button key={l} aria-pressed={l === value} onClick={() => onChange(l)}><img src={SHOTS[l]} alt="" /><span>{LOOKS[l].label}</span></button>
      ))}
    </div>
  );
}

/** Полоса внизу, а не окно: новый вид сразу целиком виден за ней. */
export function LookPicker({ value, onChange, onClose }: { value: LookName; onChange: (l: LookName) => void; onClose: () => void }) {
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, [onClose]);
  return (
    <aside className="look-tray" aria-label="Сменить вид">
      <LookCards value={value} onChange={onChange} />
      <button className="round" aria-label="Закрыть" onClick={onClose}><Icon name="close" /></button>
    </aside>
  );
}
