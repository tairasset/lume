import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { DEFAULT_APPEARANCE, palette, restoreAppearance, skyAt, withLook, type Appearance, type LookName } from '../core/appearance';
import { coverTint, tintOf, type Tint } from '../core/tint';
import { db, getSetting, saveBook, setSetting } from '../core/db';
import { importFile } from '../core/import';
import { dueWords } from '../core/knowledge';
import { SoundError } from '../audio/decode';
import { forgetVoice, resumeVoice } from '../voice/narrate';
import { addRecording, isAudio, syncBook } from '../audio/sync';
import { ImportError, type Anchor } from '../core/model';
import { addSamples } from '../core/samples';
import mill from '../assets/art-mill.jpg';
import { useLive } from './hooks';
import { Icon, type IconName } from './icons';
import { Dialog } from './Dialog';
import { Library } from './Library';
import { LookPicker } from './LookPicker';
import { Notes } from './Notes';
import { Reader } from './Reader';
import { Review } from './Review';
import { Settings } from './Settings';
import { coverOf, type Item } from './shelf';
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
type Route = { name: 'home' | 'words' | 'notes' | 'review' | 'settings' } | { name: 'book'; id: string; at?: Anchor; listen?: boolean };

function readRoute(): Route {
  const [, name = '', id = '', chapter, blockId, offset] = location.hash.split('/').map(decodeURIComponent);
  if (name === 'book' && /^[0-9a-f]+$/.test(id)) {
    return { name, id, ...(blockId ? { at: { chapter: Number(chapter) || 0, blockId, offset: Number(offset) || 0 } } : {}) };
  }
  if (name === 'listen' && /^[0-9a-f]+$/.test(id)) return { name: 'book', id, listen: true };
  return { name: name === 'words' || name === 'notes' || name === 'review' || name === 'settings' ? name : 'home' };
}
export const openBook = (id: string, at?: Anchor) => {
  location.hash = `#/book/${id}${at ? `/${at.chapter}/${encodeURIComponent(at.blockId)}/${at.offset}` : ''}`;
};

export const listenTo = (id: string) => { location.hash = `#/listen/${id}`; };

const NAV: [Exclude<Route['name'], 'book'>, string, IconName][] = [
  ['home', 'Книги', 'shelf'], ['words', 'Слова', 'words'], ['notes', 'Мысли', 'notes'], ['review', 'Повторение', 'cards'], ['settings', 'Настройки', 'gear'],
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
    void addSamples(() => undefined).catch((e: unknown) => console.error(e)).then(resumeVoice);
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

  /** Запись, которую бросили на полку: нужно выбрать книгу. */
  const [homeless, setHomeless] = useState<File[]>();
  const attach = useCallback(async (bookId: string, files: File[]) => {
    setHomeless(undefined);
    setNotice({ busy: true, text: 'Открываю запись…' });
    try {
      await forgetVoice(bookId);
      await addRecording(bookId, files);
      void navigator.storage?.persist?.();
      void syncBook(bookId);
      setNotice(undefined);
      listenTo(bookId);
    } catch (e) {
      console.error(e);
      setNotice({ error: true, text: e instanceof SoundError ? e.message : 'Не получилось добавить запись. Возможно, на устройстве не хватает места.' });
    }
  }, []);

  const importing = useRef(false);
  const addBooks = useCallback(async (dropped: File[]) => {
    const sounds = dropped.filter(isAudio);
    const files = dropped.filter((f) => !isAudio(f));
    if (sounds.length && !files.length) {
      const here = readRoute();
      return here.name === 'book' ? void attach(here.id, sounds) : setHomeless(sounds);
    }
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
    if (opens && sounds.length) void attach(last, sounds);
    else if (opens) openBook(last);
  }, [attach]);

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
  /** Книга, которая красит «Обложку»: открытая или выбранная на домашнем экране. */
  const [lead, setLead] = useState<{ id: string; cover?: string }>();
  const [tint, setTint] = useState<Tint>();
  const onCurrent = useCallback((i: Item) => setLead({ id: i.book.id, cover: i.cover }), []);
  const bookId = route.name === 'book' ? route.id : undefined;
  useEffect(() => {
    let live = true;
    void (async () => {
      const id = bookId ?? (await db.progress.orderBy('updatedAt').last())?.bookId;
      const b = id && (await db.books.get(id));
      if (b && live) setLead({ id: b.id, cover: await coverOf(b) });
    })();
    return () => { live = false; };
  }, [bookId]);
  useEffect(() => {
    let live = true;
    if (lead) void coverTint(lead.id, lead.cover).then((t) => { if (live) setTint(t); });
    return () => { live = false; };
  }, [lead]);

  const colors = palette(look, systemDark, tint);
  const sky = skyAt(new Date().getHours());
  const evening = look.look === 'classic' ? look.app === 'evening' || (look.app === 'auto' && systemDark)
    : look.look === 'peak' ? sky === 'night' || sky === 'dusk' : look.look !== 'diary';
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--page', colors.bg);
    root.style.setProperty('--ink', colors.ink);
    root.style.setProperty('--page-accent', colors.accent ?? (colors.dark ? '#e8b75e' : '#1f6a55'));
    root.style.setProperty('--hue', String((tint ?? tintOf(20)).hue));
    root.dataset.page = colors.dark ? 'dark' : 'light';
    root.dataset.app = evening ? 'evening' : 'morning';
    root.dataset.look = look.look;
    root.dataset.sky = sky;
    const chrome = route.name === 'book' && innerWidth < 760 ? colors.bg : getComputedStyle(root).getPropertyValue('--bar').trim() || '#10211b';
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', chrome);
  }, [colors.bg, colors.ink, colors.dark, colors.accent, evening, look.look, route.name, sky, tint]);

  const [choosing, setChoosing] = useState(false);
  const setLook = (l: LookName) => {
    const apply = () => change(withLook(look, l));
    if (l === look.look) return;
    // Плавная смена, где браузер её умеет.
    if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(() => flushSync(apply));
    else apply();
  };

  if (failed) return <p className="fatal">Браузер не даёт сохранить данные. Откройте Lume в обычном окне, не в приватном.</p>;
  if (!appearance) return null;

  const overlay = (
    <>
      {dragging && <div className="drop"><div><Icon name="down" /><p>Отпустите файл здесь</p><span>Книга: EPUB, PDF, TXT. Аудиокнига: MP3, M4B, M4A</span></div></div>}
      {homeless && <ChooseBook files={homeless} onPick={(id) => void attach(id, homeless)} onClose={() => setHomeless(undefined)} />}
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
        <Reader key={location.hash} bookId={route.id} at={route.at} listen={route.listen} appearance={appearance} onAppearance={change} onClose={() => { location.hash = '#/'; }} />
        {overlay}
      </>
    );
  }
  return (
    <div className="app">
      {look.look === 'cover' && lead?.cover && <img key={lead.cover} className="ambient" src={lead.cover} alt="" />}
      <nav className="rail" aria-label="Разделы">
        <a className="logo" href="#/">Lume</a>
        {NAV.map(([name, label, icon]) => (
          <a key={name} data-tab={name} href={name === 'home' ? '#/' : `#/${name}`} aria-current={route.name === name ? 'page' : undefined}>
            <Icon name={icon} /><span>{label}</span>{name === 'review' && due > 0 && <b className="badge">{due}</b>}
          </a>
        ))}
        <button className="look-btn" onClick={() => setChoosing(!choosing)}><Icon name="look" /><span>Сменить вид</span></button>
        {look.look === 'classic' && <img className="rail-art" src={mill} alt="" />}
      </nav>
      <main data-route={route.name}>
        {route.name === 'home' && <Library onFiles={(f) => void addBooks(f)} due={due} look={look.look} onLook={() => setChoosing(!choosing)} onCurrent={onCurrent} />}
        {route.name === 'words' && <Words due={due} />}
        {route.name === 'notes' && <Notes />}
        {route.name === 'review' && <Review />}
        {route.name === 'settings' && <Settings onLook={setLook} value={appearance} onChange={change} onRestored={reload} onNotice={setNotice} />}
      </main>
      {choosing && <LookPicker value={look.look} onChange={setLook} onClose={() => setChoosing(false)} />}
      {overlay}
    </div>
  );
}

/** Какой книге принадлежит запись: сначала те, чьё название похоже на имя файла. */
function ChooseBook({ files, onPick, onClose }: { files: File[]; onPick: (id: string) => void; onClose: () => void }) {
  const books = useLive(() => db.books.toArray());
  const words = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu));
  const name = words(files.map((f) => f.name.replace(/([a-z])([A-Z])/g, '$1 $2')).join(' '));
  const near = (title: string) => { const t = [...words(title)].filter((w) => w !== 'the'); return t.filter((w) => name.has(w)).length / (t.length || 1); };
  return (
    <Dialog label="Выбрать книгу" onClose={onClose}>
      <p><b>К какой книге эта запись?</b></p>
      <ul className="toc">{books?.sort((a, b) => near(b.title) - near(a.title)).map((b) => <li key={b.id}><button onClick={() => onPick(b.id)}><span>{b.title}</span><small>{b.author}</small></button></li>)}</ul>
    </Dialog>
  );
}
