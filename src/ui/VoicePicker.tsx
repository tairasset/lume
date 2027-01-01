import { useEffect, useRef, useState } from 'react';
import heart from '../assets/voice-heart.mp3';
import michael from '../assets/voice-michael.mp3';
import { getAi } from '../core/ai';
import { SPEAKER_MB, speakerStored } from '../voice/kokoro';
import { VOICES, type Voice } from '../voice/voices';
import { useLive } from './hooks';
import { Icon } from './icons';

const SAMPLE: Record<string, string> = { 'kokoro-heart': heart, 'kokoro-michael': michael };

/** Выбор голоса, которым Lume прочитает книгу сама. */
export function VoicePicker({ value, onPick }: { value?: string; onPick: (v: Voice) => void }) {
  const ai = useLive(getAi);
  const [stored, setStored] = useState(true);
  useEffect(() => { void speakerStored().then(setStored); }, []);
  const gemini = ai?.provider === 'gemini' && !!ai.key;
  const player = useRef<HTMLAudioElement>(undefined);
  const [sample, setSample] = useState<string>();
  useEffect(() => () => player.current?.pause(), []);
  const listen = (id: string) => {
    player.current?.pause();
    if (sample === id) return setSample(undefined);
    const a = player.current = new Audio(SAMPLE[id]);
    a.onended = () => setSample(undefined);
    setSample(id);
    void a.play().catch(() => setSample(undefined));
  };
  const row = (v: Voice, off = false) => (
    <div className="voice-row" key={v.id}>
      {SAMPLE[v.id] && <button className="round" aria-label={sample === v.id ? 'Остановить образец' : `Образец: ${v.label.toLowerCase()} голос`} onClick={() => listen(v.id)}><Icon name={sample === v.id ? 'pause' : 'play'} /></button>}
      <span>{v.label}</span>
      <button className="btn quiet" disabled={off || value === v.id} onClick={() => { player.current?.pause(); onPick(v); }}>{value === v.id ? 'Читает' : 'Выбрать'}</button>
    </div>
  );
  return (
    <div className="voices">
      <section>
        <b>Голос на устройстве</b>
        <p className="hint">Без ограничений и без интернета{stored ? '' : `, но сначала скачается ${SPEAKER_MB} МБ`}. Текст никуда не отправляется.</p>
        {VOICES.filter((v) => v.engine === 'kokoro').map((v) => row(v))}
      </section>
      <section>
        <b>Голос Gemini</b>
        <p className="hint">Самый живой, с ударениями и эмоциями. Текст книги частями уходит в Google, на бесплатных условиях его могут использовать для обучения. Бесплатный дневной лимит небольшой: Lume озвучит сколько получится, а на следующий день продолжит, когда вы её откроете.</p>
        {!gemini && <p className="hint">Нужен ваш бесплатный ключ Gemini: <a href="#/settings">добавьте его в настройках</a>, в разделе «AI-помощник».</p>}
        {VOICES.filter((v) => v.engine === 'gemini').map((v) => row(v, !gemini))}
      </section>
    </div>
  );
}
