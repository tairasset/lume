import { useEffect, useRef, useState } from 'react';
import art from '../assets/art-rome.jpg';
import { AiError, getAi, isReady, listModels, PROVIDERS, setAi, type AiConfig, type Provider } from '../core/ai';
import { FONTS, palette, withLook, type Appearance } from '../core/appearance';
import { exportBackup, restoreBackup } from '../core/backup';
import { download } from '../core/knowledge';
import { ImportError } from '../core/model';
import { fastRanges } from '../core/text';
import { downloadTranslator, TranslatorMissing } from '../translate/engine';
import { AppearancePanel, Choice, Toggle } from './AppearancePanel';
import type { Notice } from './App';
import { plural } from './hooks';
import { Icon } from './icons';

const SAMPLE = 'I went to the woods because I wished to live deliberately, to front only the essential facts of life, and see if I could not learn what it had to teach.';

function Preview({ a }: { a: Appearance }) {
  const p = palette(a, false);
  const parts: React.ReactNode[] = [];
  let at = 0;
  if (a.fast) for (const [s, e] of fastRanges(SAMPLE, a.strength)) { parts.push(SAMPLE.slice(at, s), <b key={s} style={{ fontWeight: Math.min(900, a.weight + 300) }}>{SAMPLE.slice(s, e)}</b>); at = e; }
  parts.push(SAMPLE.slice(at));
  return <p className="preview" lang="en" style={{ background: p.bg, color: p.ink, fontFamily: FONTS[a.font].css, fontSize: a.size, lineHeight: a.line, fontWeight: a.weight, textAlign: a.justify ? 'justify' : 'start', paddingInline: `${a.margin + 3}%` }}>{parts}</p>;
}

function Ai() {
  const [c, setC] = useState<AiConfig>();
  const [models, setModels] = useState<string[]>();
  const [state, setState] = useState<{ busy?: boolean; text?: string; error?: boolean }>({});
  useEffect(() => { void getAi().then((v) => { setC(v ?? { provider: 'gemini', key: '', model: PROVIDERS.gemini.model }); if (isReady(v)) setState({ text: `Подключено: ${v.model}.` }); }); }, []);
  if (!c) return null;
  const p = PROVIDERS[c.provider];
  const change = (patch: Partial<AiConfig>) => { setC({ ...c, ...patch }); setState({}); };
  const connect = async () => {
    setState({ busy: true });
    try {
      const list = await listModels(c);
      setModels(list);
      const model = list.includes(c.model) ? c.model : c.provider === 'gemini' ? (list.findLast((m) => /flash-lite/.test(m)) ?? '') : '';
      const next = { ...c, key: c.key.trim(), model };
      setC(next);
      await setAi(next);
      setState({ text: model ? 'Подключено. В карточке перевода появилась кнопка «Объяснить», а в заметках «Привести в порядок».' : 'Ключ подошёл. Теперь выберите модель.' });
    } catch (e) {
      setState({ error: true, text: e instanceof AiError ? e.message : 'Не получилось подключиться.' });
    }
  };
  return (
    <section className="set">
      <h2>AI-помощник</h2>
      <p>Необязателен: перевод и словарь работают без него и без интернета. AI объясняет трудные места и правит ваши заметки, только когда вы нажимаете кнопку.</p>
      <Choice<Provider> label="Сервис" value={c.provider} options={(Object.entries(PROVIDERS) as [Provider, { label: string }][]).map(([k, v]) => [k, v.label])}
        onChange={(provider) => { setModels(undefined); change({ provider, key: '', model: PROVIDERS[provider].model }); }} />
      <p className="hint">{p.note}</p>
      <label className="field"><span>Ключ API</span>
        <input type="password" autoComplete="off" spellCheck={false} value={c.key} onChange={(e) => change({ key: e.target.value })} /></label>
      <p className="hint"><a href={p.keys} target="_blank" rel="noopener noreferrer">Получить ключ {p.label}</a>. Вставьте его сюда один раз на каждом устройстве. Ключ хранится только в этом браузере и не попадает в резервную копию.</p>
      {models && (
        <label className="field"><span>Модель</span>
          <select value={c.model} onChange={(e) => { const next = { ...c, model: e.target.value }; setC(next); void setAi(next); setState({ text: 'Модель сохранена.' }); }}>
            {!models.includes(c.model) && <option value={c.model}>{c.model || 'Выберите модель'}</option>}
            {models.map((m) => <option key={m}>{m}</option>)}
          </select></label>
      )}
      <div className="row">
        <button className="btn primary" disabled={!c.key.trim() || state.busy} onClick={() => void connect()}>{state.busy ? 'Проверяю…' : 'Подключить'}</button>
        {c.key && <button className="btn quiet" onClick={() => { void setAi(undefined); setModels(undefined); setC({ provider: c.provider, key: '', model: p.model }); setState({ text: 'Ключ удалён.' }); }}>Удалить ключ</button>}
      </div>
      {state.text && <p className={state.error ? 'error' : 'ok'} role="status">{state.text}</p>}
      <p className="warn">Сервису уходят выделенная фраза и её абзац либо текст заметки. На бесплатных условиях их могут использовать для обучения, поэтому не отправляйте личное.</p>
    </section>
  );
}

interface Props { value: Appearance; onChange: (p: Partial<Appearance>) => void; onRestored: () => void; onNotice: (n: Notice) => void }

export function Settings({ value, onChange, onRestored, onNotice }: Props) {
  const [translator, setTranslator] = useState<'idle' | 'busy' | 'ready' | 'missing' | 'error'>('idle');
  const [space, setSpace] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { void navigator.storage?.estimate?.().then((e) => setSpace(`${Math.round((e.usage ?? 0) / 1048576)} МБ`)); }, []);
  const test = async () => {
    setTranslator('busy');
    try { await downloadTranslator(); setTranslator('ready'); } catch (e) { setTranslator(e instanceof TranslatorMissing ? 'missing' : 'error'); }
  };
  const fail = (e: unknown) => { console.error(e); onNotice({ error: true, text: e instanceof ImportError ? e.message : 'Не получилось. Попробуйте ещё раз.' }); };
  const backup = async () => {
    onNotice({ busy: true, text: 'Собираю копию…' });
    try {
      download(await exportBackup(), `lume-${new Date().toISOString().slice(0, 10)}.lume`);
      onNotice({ text: 'Копия сохранена в загрузки.' });
    } catch (e) { fail(e); }
  };
  const restore = async (f?: File) => {
    if (!f) return;
    onNotice({ busy: true, text: 'Восстанавливаю…' });
    try {
      const r = await restoreBackup(await f.arrayBuffer());
      onRestored();
      onNotice({ text: `Восстановлено: ${plural(r.added, 'книга', 'книги', 'книг')}, ${plural(r.notes, 'заметка', 'заметки', 'заметок')}, ${plural(r.words, 'слово', 'слова', 'слов')}.` });
    } catch (e) { fail(e); }
  };
  return (
    <div className="page">
      <header className="banner" style={{ backgroundImage: `url(${art})` }}><h1>Настройки</h1><p>Всё сохраняется сразу</p></header>
      <div className="sets">
        <div>
          <section className="set">
            <h2>Облик приложения</h2>
            <div className="looks" role="group" aria-label="Стиль">
              <button className="look-work" aria-pressed={value.look === 'work'} onClick={() => onChange(withLook(value, 'work'))}><b>Дело</b><span>Бизнес, саморазвитие, нон‑фикшн</span></button>
              <button className="look-classic" aria-pressed={value.look === 'classic'} onClick={() => onChange(withLook(value, 'classic'))}><b>Классика</b><span>Романы, философия, мемуары</span></button>
            </div>
            <Choice label="Свет" value={value.app} options={[['morning', 'Светлый'], ['evening', 'Тёмный'], ['auto', 'Как в системе']]} onChange={(app) => onChange({ app })} />
          </section>
          <section className="set">
            <h2>Страница книги</h2>
            <Preview a={value} />
            <AppearancePanel value={value} onChange={onChange} />
          </section>
        </div>
        <div>
          <section className="set">
            <h2>Перевод</h2>
            <p>Английский на русский, без интернета. Текст книги не покидает устройство.</p>
            <Toggle label="Показывать перевод предложения под курсором" on={value.hover} onChange={(hover) => onChange({ hover })} />
            <p className="hint">На телефоне наведения нет: в книге нажмите RU вверху, затем касайтесь предложений или удерживайте палец и ведите по строкам.</p>
            <Toggle label="Сразу сохранять слова в словарь" on={value.autoWords} onChange={(autoWords) => onChange({ autoWords })} />
            <button className="btn quiet" disabled={translator === 'busy'} onClick={() => void test()}>{translator === 'busy' ? 'Загружаю…' : 'Скачать для чтения без интернета'}</button>
            <p role="status" className={translator === 'ready' ? 'ok' : 'error'}>
              {translator === 'ready' ? 'Переводчик на устройстве и работает без интернета.' : translator === 'missing' ? 'Нет папки lume-data. Положите её рядом с файлом Lume.html.' : translator === 'error' ? 'Переводчик не запустился в этом браузере.' : ''}
            </p>
          </section>
          <Ai />
          <section className="set">
            <h2>Данные</h2>
            <p>Книги, слова и заметки хранятся в этом браузере{space && `, занято ${space}`}. Если очистить его данные, они пропадут, поэтому иногда сохраняйте копию.</p>
            <div className="row">
              <button className="btn primary" onClick={() => void backup()}><Icon name="down" />Сохранить копию</button>
              <button className="btn quiet" onClick={() => input.current?.click()}>Восстановить</button>
            </div>
            <input ref={input} data-testid="backup-input" type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void restore(f); }} />
          </section>
          <section className="set about">
            <h2>Из чего сделано</h2>
            <p>Книги комплекта: Standard Ebooks, общественное достояние. Картины: Иван Шишкин, Томас Икинс, Дэвид Мартин, Джозеф Стелла, Лоуренс Альма-Тадема. Словарь: В. К. Мюллер, 7-е издание (GPL). Переводчик: Mozilla Firefox Translations и Bergamot (MPL).</p>
          </section>
        </div>
      </div>
    </div>
  );
}
