import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_APPEARANCE, palette, restoreAppearance, type Appearance } from '../core/appearance';
import { getSetting, saveBook, setSetting } from '../core/db';
import { importFile } from '../core/import';
import { dueWords } from '../core/knowledge';
import { ImportError, type Anchor } from '../core/model';
import { addSamples } from '../core/samples';
import mill from '../assets/art-mill.jpg';
import bridge from '../assets/art-bridge.jpg';
import { useLive } from './hooks';
import { Icon, type IconName } from './icons';
import { Library } from './Library';
import { Notes } from './Notes';
import { Reader } from './Reader';
import { Review } from './Review';
import { Settings } from './Settings';
import { Words } from './Words';

function useSystemDark(): boolean {
  const [query] = useState(() => matchMedia('(prefers-color-scheme: dark)'));
  const [dark, setDark] = useState(query.matches);
  useEffect(() => {
    const on = () => setDark(query.matches);
    query.addEventListener('change', on);
    return () => query.removeEventListener('change', on);
  }, [query]);
  return dark;
}

export interface Notice { text: string; error?: boolean; busy?: boolean }
type Route = { name: 'home' | 'words' | 'notes' | 'review' | 'settings' } | { name: 'book'; id: string; at?: Anchor };

function readRoute(): Route {
  const [, name = '', id = '', chapter, blockId, offset] = location.hash.split('/').map(decodeURIComponent);
  if (name === 'book' && /^[0-9a-f]+$/.test(id)) {
    return { name, id, ...(blockId ? { at: { chapter: Number(chapter) || 0, blockId, offset: Number(offset) || 0 } } : {}) };
  }
  return { name: name === 'words' || name === 'notes' || name === 'review' || name === 'settings' ? name : 'home' };
}
export const openBook = (id: string, at?: Anchor) => {
  location.hash = `#/book/${id}${at ? `/${at.chapter}/${encodeURIComponent(at.blockId)}/${at.offset}` : ''}`;
};

const NAV: [Exclude<Route['name'], 'book'>, string, IconName][] = [
  ['home', 'Библиотека', 'shelf'], ['words', 'Словарь', 'words'], ['review', 'Повторение', 'cards'], ['notes', 'Заметки', 'notes'], ['settings', 'Настройки', 'gear'],
];

export function App() {
  const [appearance, setAppearance] = useState<Appearance>();
  const [route, setRoute] = useState(readRoute);
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const [dragging, setDragging] = useState(false);
  const systemDark = useSystemDark();
  const due = useLive(() => dueWords().then((w) => w.length)) ?? 0;

  const reload = useCallback(() => {
    getSetting<Partial<Appearance>>('appearance')
      .then((saved) => setAppearance(restoreAppearance(saved)))
      .catch(() => setFailed(true));
  }, []);
  useEffect(() => {
    reload();
    void addSamples(() => undefined).catch((e: unknown) => console.error(e));
  }, [reload]);

  useEffect(() => {
    const on = () => { setRoute(readRoute()); scrollTo(0, 0); };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);

  const change = useCallback((patch: Partial<Appearance>) => {
    setAppearance((a) => {
      const next = { ...(a ?? DEFAULT_APPEARANCE), ...patch };
      void setSetting('appearance', next);
      return next;
    });
  }, []);

  const importing = useRef(false);
  const addBooks = useCallback(async (files: File[]) => {
    if (!files.length || importing.current) return;
    importing.current = true;
    const messages: string[] = [];
    let error = false;
    let last = '';
    for (const f of files) {
      setNotice({ busy: true, text: `Ставлю на полку «${f.name}»…` });
      try {
        const b = await importFile(f, (done, all) => setNotice({ busy: true, text: `Читаю «${f.name}»: страница ${done} из ${all}` }));
        last = b.book.id;
        messages.push((await saveBook(b)) === 'exists' ? `«${b.book.title}» уже на полке.` : `«${b.book.title}» на полке.`);
      } catch (e) {
        error = true;
        const quota = e instanceof Error && /quota/i.test(e.name + e.message);
        if (!(e instanceof ImportError)) console.error(e);
        messages.push(`${f.name}: ${e instanceof ImportError ? e.message : quota ? 'на устройстве не хватает места.' : 'не получилось добавить. Попробуйте ещё раз.'}`);
      }
    }
    importing.current = false;
    const opens = files.length === 1 && !!last && !error;
    setNotice(opens ? undefined : { text: messages.join(' '), error });
    // Просим браузер не вытеснять книги при нехватке места.
    void navigator.storage?.persist?.();
    if (opens) openBook(last);
  }, []);

  useEffect(() => {
    let depth = 0;
    const files = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    const enter = (e: DragEvent) => { if (files(e)) { depth++; setDragging(true); } };
    const leave = (e: DragEvent) => { if (files(e) && --depth <= 0) { depth = 0; setDragging(false); } };
    const over = (e: DragEvent) => { if (files(e)) e.preventDefault(); };
    const drop = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      void addBooks(Array.from(e.dataTransfer!.files));
    };
    addEventListener('dragenter', enter);
    addEventListener('dragleave', leave);
    addEventListener('dragover', over);
    addEventListener('drop', drop);
    return () => {
      removeEventListener('dragenter', enter);
      removeEventListener('dragleave', leave);
      removeEventListener('dragover', over);
      removeEventListener('drop', drop);
    };
  }, [addBooks]);

  useEffect(() => {
    if (!notice || notice.busy || notice.error) return;
    const t = setTimeout(() => setNotice(undefined), 5000);
    return () => clearTimeout(t);
  }, [notice]);

  const look = appearance ?? DEFAULT_APPEARANCE;
  const colors = palette(look, systemDark);
  const evening = look.app === 'evening' || (look.app === 'auto' && systemDark);
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--page', colors.bg);
    root.style.setProperty('--ink', colors.ink);
    root.dataset.page = colors.dark ? 'dark' : 'light';
    root.dataset.app = evening ? 'evening' : 'morning';
    root.dataset.look = look.look;
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', route.name === 'book' && innerWidth < 760 ? colors.bg : look.look === 'work' ? (evening ? '#0e1630' : '#e7ecf3') : evening ? '#10211b' : '#dfe7d8');
  }, [colors.bg, colors.ink, colors.dark, evening, look.look, route.name]);

  if (failed) return <p className="fatal">Браузер не даёт сохранить данные. Откройте Lume в обычном окне, не в приватном.</p>;
  if (!appearance) return null;

  const overlay = (
    <>
      {dragging && <div className="drop"><div><Icon name="down" /><p>Отпустите, и книга встанет на полку</p><span>EPUB, PDF или TXT</span></div></div>}
      {notice && (
        <div className={`toast${notice.error ? ' error' : ''}`} role="status">
          {notice.busy && <i className="spin" />}<span>{notice.text}</span>
          {!notice.busy && <button className="round" aria-label="Скрыть" onClick={() => setNotice(undefined)}><Icon name="close" /></button>}
        </div>
      )}
    </>
  );

  if (route.name === 'book') {
    return (
      <>
        <Reader key={location.hash} bookId={route.id} at={route.at} appearance={appearance} onAppearance={change} onClose={() => { location.hash = '#/'; }} />
        {overlay}
      </>
    );
  }
  return (
    <div className="app">
      <nav className="rail" aria-label="Разделы">
        <a className="logo" href="#/">Lume</a>
        {NAV.map(([name, label, icon]) => (
          <a key={name} href={name === 'home' ? '#/' : `#/${name}`} aria-current={route.name === name ? 'page' : undefined}>
            <Icon name={icon} /><span>{label}</span>{name === 'review' && due > 0 && <b className="badge">{due}</b>}
          </a>
        ))}
        <img className="rail-art" src={look.look === 'work' ? bridge : mill} alt="" />
      </nav>
      <main>
        {route.name === 'home' && <Library onFiles={(f) => void addBooks(f)} due={due} look={look.look} />}
        {route.name === 'words' && <Words due={due} />}
        {route.name === 'notes' && <Notes />}
        {route.name === 'review' && <Review />}
        {route.name === 'settings' && <Settings value={appearance} onChange={change} onRestored={reload} onNotice={setNotice} />}
      </main>
      {overlay}
    </div>
  );
}
