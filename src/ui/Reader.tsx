import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import type { Appearance } from '../core/appearance';
import { db, deviceId } from '../core/db';
import type { Anchor, Block, Book, Chapter, Note, NoteColor, Spot } from '../core/model';
import { hitAt, offsetAt, rangeOf, spotOf, yOf } from '../reader/flow';
import { checkBook, columnWidth, layoutChapter, type BookCheck, type Layout, type Viewport } from '../reader/layout';
import { pageAt } from '../reader/paginate';
import { AppearancePanel } from './AppearancePanel';
import { AudioPanel } from './AudioPanel';
import { useLive } from './hooks';
import { Icon } from './icons';
import { NoteEditor } from './NoteEditor';
import { Peek, type PeekAt } from './Peek';
import { PdfPages } from './PdfPages';
import { Player } from './Player';
import { coverOf, markToday } from './shelf';
import { TranslateCard, type Pick } from './TranslateCard';
import { useNarration } from './useNarration';
import { ensureVoice, getPlan, piecesOf, startVoice, voiceFrom } from '../voice/narrate';
import { pieceAt } from '../voice/pieces';
import type { Voice } from '../voice/voices';

interface Props { bookId: string; at?: Anchor; listen?: boolean; appearance: Appearance; onAppearance: (p: Partial<Appearance>) => void; onClose: () => void }
type Target = Anchor | { chapter: number; end: true };

const number = new Intl.NumberFormat('ru');
/** Есть ли у устройства курсор: от этого зависит, что включает кнопка RU. */
const CURSOR = matchMedia('(hover: hover)');
const WIDE = matchMedia('(min-width: 1100px) and (min-height: 560px)');

/** Подсветка без изменения разметки книги: CSS Custom Highlight API. */
function paint(name: string, ranges: (Range | undefined)[]): void {
  if (!('highlights' in CSS)) return;
  const list = ranges.filter((r): r is Range => !!r);
  if (list.length) CSS.highlights.set(name, new Highlight(...list));
  else CSS.highlights.delete(name);
}

export function Reader({ bookId, at, listen, appearance, onAppearance, onClose }: Props) {
  const [book, setBook] = useState<Book | null>();
  const [chapter, setChapter] = useState<Chapter>();
  const [shown, setShown] = useState<{ layout: Layout; chapter: Chapter; spread: boolean }>();
  const [page, setPage] = useState(0);
  const [box, setBox] = useState<Viewport>();
  const [panel, setPanel] = useState<'toc' | 'look' | 'audio'>();
  const [back, setBack] = useState<Anchor>();
  const [fraction, setFraction] = useState(0);
  const [pick, setPick] = useState<Pick>();
  const [editing, setEditing] = useState<{ note: Note; isNew: boolean }>();
  const [original, setOriginal] = useState<number>();
  const [total, setTotal] = useState(0);
  const layout = shown?.layout;
  const art = useLive(async () => (book ? await coverOf(book) : undefined), [book?.id]);
  const voice = useNarration(bookId, book?.title ?? '', book?.author ?? '', art);
  /** Страница идёт за диктором, пока читатель сам не уйдёт в другое место. */
  const [follow, setFollow] = useState(true);

  const stage = useRef<HTMLDivElement>(null);
  const left = useRef<HTMLDivElement>(null);
  const right = useRef<HTMLDivElement>(null);
  /** Глава на экране и, в развороте, её копия для правой страницы. */
  const flows = useRef<HTMLElement[]>([]);
  /** Куда нужно встать после разбивки. Меняется только действиями читателя, не пересчётом страниц. */
  const target = useRef<Target>(undefined);
  const urls = useRef(new Map<string, string>());
  const device = useRef('');
  const run = useRef(0);
  const settling = useRef(false);

  const { mode, fast, strength, font, size, weight, line, margin, justify } = appearance;
  const [wide, setWide] = useState(WIDE.matches);
  useEffect(() => {
    const on = () => setWide(WIDE.matches);
    WIDE.addEventListener('change', on);
    return () => WIDE.removeEventListener('change', on);
  }, []);
  const spread = mode === 'pages' && appearance.spread && wide;
  const view = useMemo(() => box && { width: spread ? box.width / 2 : box.width, height: box.height }, [box, spread]);
  const perTurn = spread ? 2 : 1;

  const assetUrl = useCallback((key: string) => urls.current.get(key), []);
  const loadAssets = useCallback(async (blocks: Block[]) => {
    for (const b of blocks) {
      if (!b.asset || urls.current.has(b.asset)) continue;
      const a = await db.assets.get([bookId, b.asset]);
      if (a) urls.current.set(b.asset, URL.createObjectURL(new Blob([a.data], { type: a.mime })));
    }
  }, [bookId]);

  const go = useCallback(async (to: Target) => {
    const c = await db.chapters.get([bookId, to.chapter]);
    if (!c) return;
    await loadAssets(c.blocks);
    target.current = to;
    setPick(undefined);
    // Новый объект главы запускает разбивку, даже если глава та же.
    setChapter({ ...c });
  }, [bookId, loadAssets]);

  const initial = useRef(at);
  useEffect(() => {
    const map = urls.current;
    void (async () => {
      const [b, p, d] = await Promise.all([db.books.get(bookId), db.progress.get(bookId), deviceId()]);
      device.current = d;
      setBook(b ?? null);
      if (!b) return;
      if (initial.current && p) setBack({ chapter: p.chapter, blockId: p.blockId, offset: p.offset });
      // Книги комплекта начинаются с титула и выходных данных: первый раз открываем сразу текст.
      const text = b.sample ? b.toc.find((t) => !/^(titlepage|imprint|dedication|epigraph|endnotes|colophon|uncopyright)$/i.test(t.title)) : undefined;
      await go(initial.current ?? p ?? { chapter: text?.chapter ?? 0, blockId: text?.blockId ?? '', offset: 0 });
    })();
    return () => {
      map.forEach((u) => URL.revokeObjectURL(u));
      map.clear();
      ['lume-pick', 'lume-sentence', 'note-gold', 'note-green', 'note-rose', 'note-blue', 'lume-peek', 'lume-voice', 'lume-voiced'].forEach((n) => paint(n, []));
    };
  }, [bookId, go]);

  const ready = !!book && original === undefined;
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const read = () => setBox((v) => {
      const next = { width: el.clientWidth, height: el.clientHeight };
      return v && v.width === next.width && v.height === next.height ? v : next;
    });
    read();
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ready, mode]);

  const remember = useCallback((a: Anchor, atEnd: boolean) => {
    if (!book || !chapter) return;
    target.current = a;
    let before = 0;
    for (const b of chapter.blocks) {
      if (b.id === a.blockId) break;
      before += b.text.length;
    }
    const all = book.offsets[book.offsets.length - 1] || 1;
    const f = atEnd && a.chapter === book.chapterCount - 1 ? 1 : Math.min(1, (book.offsets[a.chapter]! + before + a.offset) / all);
    setFraction(f);
    void db.progress.put({ bookId, ...a, fraction: f, deviceId: device.current, updatedAt: Date.now() });
  }, [book, chapter, bookId]);

  /** Якорь первой строки, стоящей не выше y. */
  const anchorAt = useCallback((l: Layout, y: number): Anchor => {
    const c = chapter!;
    const atom = l.atoms.find((a) => (a.top + a.bottom) / 2 >= y) ?? l.atoms[l.atoms.length - 1];
    const block = c.blocks[atom?.block ?? 0]!;
    const main = flows.current[0]!;
    const el = main.children[atom?.block ?? 0]!;
    return { chapter: c.index, blockId: block.id, offset: atom && atom.line > 0 ? offsetAt(main, el, block.text.length, atom.top) : 0 };
  }, [chapter]);

  // Разбивка: новая глава, другой размер экрана или другое оформление.
  useEffect(() => {
    if (!book || !chapter || !view?.width || !view.height || !left.current) return;
    const token = ++run.current;
    const node = document.createElement('div');
    // Готовим главу в стороне и подменяем разом: читатель не видит промежуточных состояний.
    const measureHost = document.createElement('div');
    measureHost.className = 'measure';
    measureHost.append(node);
    document.body.append(measureHost);
    void layoutChapter(node, chapter.blocks, view, appearance, book.language, assetUrl).then((l) => {
      if (token !== run.current || !left.current) return;
      settling.current = true;
      setPick(undefined);
      left.current.replaceChildren(node);
      flows.current = [node];
      if (spread) {
        const copy = node.cloneNode(true) as HTMLElement;
        right.current!.replaceChildren(copy);
        flows.current.push(copy);
      } else right.current?.replaceChildren();
      const to = target.current;
      let y = 0;
      if (to && 'end' in to) y = Infinity;
      else if (to?.blockId) {
        const i = chapter.blocks.findIndex((b) => b.id === to.blockId);
        if (i >= 0) y = to.offset ? yOf(node, node.children[i]!, to.offset) : (l.atoms.find((a) => a.block === i)?.top ?? 0);
      }
      const exact = y === Infinity ? l.pages.length - 1 : pageAt(l.pages, y);
      const p = exact - (exact % perTurn);
      setShown({ layout: l, chapter, spread });
      setPage(p);
      const keep = to && !('end' in to) && to.blockId ? to : undefined;
      if (mode === 'pages') remember(keep ?? anchorAt(l, l.pages[p]!.top), p + perTurn >= l.pages.length);
      else {
        requestAnimationFrame(() => {
          const host = stage.current;
          if (!host) return;
          // y указывает в середину строки, а показать её нужно целиком.
          const lineTop = l.atoms.find((a) => a.bottom > y)?.top ?? y;
          host.scrollTop = y === Infinity ? node.offsetHeight - view.height : lineTop;
          remember(keep ?? anchorAt(l, host.scrollTop), false);
          requestAnimationFrame(() => { settling.current = false; });
        });
      }
    }).finally(() => measureHost.remove());
    // appearance разложен на поля: смена темы не требует пересчёта.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book, chapter, view, mode, fast, strength, font, size, weight, line, margin, justify]);

  const notes = useLive(() => db.notes.where('bookId').equals(bookId).toArray(), [bookId]);
  const shownNotes = useMemo(() => notes?.filter((n) => n.chapter === shown?.chapter.index) ?? [], [notes, shown]);
  useEffect(() => {
    for (const c of ['gold', 'green', 'rose', 'blue'] as NoteColor[]) {
      paint(`note-${c}`, shownNotes.filter((n) => n.color === c).flatMap((n) => flows.current.map((f) => rangeOf(f, n.start, n.end))));
    }
    // Страница пересаживает текст в новое окно, и прежние диапазоны при этом схлопываются.
  }, [shownNotes, shown, page]);

  const mark = useCallback((name: string, start?: Spot, end?: Spot) =>
    paint(name, start && end ? flows.current.map((f) => rangeOf(f, start, end)) : []), []);
  useEffect(() => {
    if (!pick) {
      mark('lume-pick');
      mark('lume-sentence');
      return;
    }
    mark('lume-pick', pick.start, pick.end);
    const { sentenceAt: s, query: q } = pick;
    if (pick.start.blockId === pick.end.blockId) mark('lume-sentence', s, { blockId: s.blockId, offset: s.offset + q.sentence.length });
  }, [pick, mark]);

  /** Собирает предложение вокруг выделения и открывает карточку перевода. */
  const openPick = useCallback((start: Spot, end: Spot, rect: DOMRect) => {
    if (!shown) return;
    const { blocks, index } = shown.chapter;
    const a = blocks.findIndex((b) => b.id === start.blockId);
    const b = blocks.findIndex((x) => x.id === end.blockId);
    const first = blocks[a];
    if (!first || b < a) return;
    const base = { chapter: index, start, end, ...(first.page ? { page: first.page } : {}) };
    const place = { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    if (a === b) {
      const quote = first.text.slice(start.offset, end.offset);
      if (!quote.trim()) return;
      const from = first.sentences.findLast(([s]) => s <= start.offset) ?? [0, first.text.length];
      const one = end.offset <= from[1];
      const s0 = one ? from[0] : start.offset;
      const sentence = first.text.slice(s0, one ? from[1] : end.offset).trimEnd();
      setPick({ ...base, quote, rect: place, paragraph: first.text, sentenceAt: { blockId: first.id, offset: s0 }, query: { sentence, start: start.offset - s0, end: Math.min(sentence.length, end.offset - s0) } });
    } else {
      const quote = blocks.slice(a, b + 1).map((x, i, all) => x.text.slice(i ? 0 : start.offset, i === all.length - 1 ? end.offset : undefined)).filter(Boolean).join('\n');
      setPick({ ...base, quote, rect: place, paragraph: quote, sentenceAt: start, query: { sentence: quote, start: 0, end: quote.length } });
    }
  }, [shown]);

  const openSelection = useCallback(() => {
    const s = getSelection();
    if (!s || s.isCollapsed || !s.rangeCount) return false;
    const r = s.getRangeAt(0);
    if (!stage.current?.contains(r.commonAncestorContainer)) return false;
    const start = spotOf(r.startContainer, r.startOffset);
    const end = spotOf(r.endContainer, r.endOffset);
    if (!start || !end) return false;
    const text = r.toString();
    const lead = text.length - text.trimStart().length;
    const tail = text.length - text.trimEnd().length;
    if (!text.trim()) return false;
    openPick({ ...start, offset: start.offset + lead }, { ...end, offset: Math.max(0, end.offset - tail) }, r.getBoundingClientRect());
    return true;
  }, [openPick]);

  const touch = useRef(false);
  useEffect(() => {
    let timer = 0;
    const on = () => {
      clearTimeout(timer);
      if (touch.current) timer = window.setTimeout(openSelection, 500);
    };
    document.addEventListener('selectionchange', on);
    return () => { clearTimeout(timer); document.removeEventListener('selectionchange', on); };
  }, [openSelection]);

  const [peek, setPeek] = useState<PeekAt>();
  const peekTimer = useRef(0);
  /** Палец ведёт по строкам, перевод идёт следом. */
  const gliding = useRef(false);
  const english = /^en/i.test(book?.language ?? '');
  const byTap = english && appearance.tapLine;
  const hidePeek = useCallback(() => {
    clearTimeout(peekTimer.current);
    setPeek(undefined);
  }, []);
  const peekAt = useCallback((x: number, y: number, byFinger: boolean): boolean => {
    const hit = hitAt(x, y);
    const block = hit && shown?.chapter.blocks.find((b) => b.id === hit.blockId);
    if (!hit || !block) return false;
    const [from, to] = block.sentences.findLast(([s]) => s <= hit.offset) ?? [0, block.text.length];
    const text = block.text.slice(from, to).trimEnd();
    if (!/\p{L}/u.test(text)) return false;
    const start = { blockId: block.id, offset: from };
    const end = { blockId: block.id, offset: from + text.length };
    const host = flows.current.find((f) => f.contains(document.elementFromPoint(x, y))) ?? flows.current[0]!;
    const column = host.parentElement!.getBoundingClientRect();
    const area = stage.current!.getBoundingClientRect();
    const lines = Array.from(rangeOf(host, start, end)?.getClientRects() ?? []).filter((q) => q.width && q.bottom > Math.max(column.top, area.top) + 1 && q.top < Math.min(column.bottom, area.bottom) - 1);
    if (!lines.length) return false;
    const pad = innerWidth < 760 ? 8 : 18;
    const left = Math.max(pad, column.left - pad);
    const box = {
      top: Math.min(...lines.map((q) => q.top)), bottom: Math.max(...lines.map((q) => q.bottom)),
      left, width: Math.min(innerWidth - pad, column.right + pad) - left,
    };
    setPeek((p) => (p && p.start.blockId === start.blockId && p.start.offset === from && p.box.top === box.top && p.box.left === box.left ? p : { start, end, text, box, touch: byFinger }));
    return true;
  }, [shown]);
  useEffect(hidePeek, [hidePeek, page, shown, pick, panel, editing, original, appearance.hover, appearance.tapLine]);
  useEffect(() => () => clearTimeout(peekTimer.current), []);
  useEffect(() => mark('lume-peek', peek?.start, peek?.end), [peek, mark]);

  const onPointerMove = (e: PointerEvent) => {
    const { clientX: x, clientY: y } = e;
    if (e.pointerType !== 'mouse') {
      const d = down.current;
      if (gliding.current) peekAt(x, y, true);
      else if (d && Math.hypot(x - d.x, y - d.y) > 10) clearTimeout(peekTimer.current);
      return;
    }
    if (!appearance.hover || !english) return;
    clearTimeout(peekTimer.current);
    if (e.buttons || pick || panel || editing) return;
    // Первый перевод ждёт, пока курсор остановится; дальше он следует за курсором почти сразу.
    peekTimer.current = window.setTimeout(() => { if (!peekAt(x, y, false)) setPeek(undefined); }, peek ? 110 : 320);
  };
  const [hint, setHint] = useState(false);
  useEffect(() => {
    if (!hint) return;
    const t = setTimeout(() => setHint(false), 6000);
    return () => clearTimeout(t);
  }, [hint]);
  const toggleRu = () => {
    if (CURSOR.matches) return onAppearance({ hover: !appearance.hover });
    setHint(!appearance.tapLine);
    onAppearance({ tapLine: !appearance.tapLine });
  };
  const ruOn = CURSOR.matches ? appearance.hover : appearance.tapLine;

  const closePick = useCallback(() => {
    setPick(undefined);
    getSelection()?.removeAllRanges();
  }, []);

  const { word: said, on: listening, playing, play, pause } = voice;
  const moving = useRef('');
  // Подсветка предложения и слова, которые звучат.
  useEffect(() => {
    const block = listening && said && said.chapter === shown?.chapter.index ? shown.chapter.blocks[said.block] : undefined;
    if (!block || !said) { mark('lume-voice'); return mark('lume-voiced'); }
    const [a, b] = block.sentences.findLast(([x]) => x <= said.start) ?? [0, block.text.length];
    mark('lume-voice', { blockId: block.id, offset: a }, { blockId: block.id, offset: a + block.text.slice(a, b).trimEnd().length });
    mark('lume-voiced', { blockId: block.id, offset: said.start }, { blockId: block.id, offset: said.end });
  }, [said, listening, shown, mark, page]);
  // Страница сама переходит туда, где читает диктор.
  useEffect(() => {
    if (!listening || !said || !follow || pick || editing || !shown || shown.chapter !== chapter || original !== undefined) return;
    if (said.chapter !== shown.chapter.index) {
      const key = `${said.chapter}`;
      if (moving.current === key) return;
      moving.current = key;
      void db.chapters.get([bookId, said.chapter]).then((c) => go({ chapter: said.chapter, blockId: c?.blocks[said.block]?.id ?? '', offset: said.start }));
      return;
    }
    moving.current = '';
    const main = flows.current[0];
    const el = main?.children[said.block];
    if (!main || !el) return;
    const y = yOf(main, el, said.start);
    const l = shown.layout;
    if (mode === 'scroll') {
      const host = stage.current!;
      if (y < host.scrollTop || y > host.scrollTop + host.clientHeight - 70) host.scrollTo({ top: y - host.clientHeight * 0.2, behavior: 'smooth' });
      return;
    }
    const exact = pageAt(l.pages, y);
    const p = exact - (exact % perTurn);
    if (p === page) return;
    setPage(p);
    remember(anchorAt(l, l.pages[p]!.top), p + perTurn >= l.pages.length);
    void markToday();
  }, [said, listening, follow, pick, editing, shown, chapter, original, mode, page, perTurn, bookId, go, remember, anchorAt]);

  /** Открытая карточка ставит голос на паузу, закрытая возвращает. */
  const held = useRef(false);
  const busy = !!pick || !!editing || !!peek?.touch;
  useEffect(() => {
    if (busy && playing) { held.current = true; pause(); }
    if (!busy && held.current) { held.current = false; play(); }
  }, [busy, playing, play, pause]);

  /** Голос начинает с открытой страницы, а если он остановился на ней же, продолжает. */
  const playHere = useCallback(() => {
    setFollow(true);
    voice.setOn(true);
    const w = voice.spoken();
    const main = flows.current[0];
    if (!layout || !shown || !main || (!voice.synced && voice.tracks.length)) return play();
    const top = mode === 'scroll' ? stage.current!.scrollTop : layout.pages[page]!.top;
    const bottom = mode === 'scroll' ? top + stage.current!.clientHeight : layout.pages[Math.min(layout.pages.length, page + perTurn) - 1]!.bottom;
    const el = w && w.chapter === shown.chapter.index ? main.children[w.block] : undefined;
    const y = el && voice.time > 1 ? yOf(main, el, w!.start) : -1;
    if (y >= top && y < bottom) return play();
    const a = anchorAt(layout, top);
    const place = { chapter: a.chapter, block: shown.chapter.blocks.findIndex((b) => b.id === a.blockId), offset: a.offset };
    // Голос Lume мог ещё не дойти до этого места: тогда ждём нужную часть, а не перескакиваем к готовой.
    if (!voice.tracks.length || voice.tracks[0]!.voice) {
      voice.unlock();
      void ensureVoice(bookId, place);
      return void piecesOf(bookId).then((list) => {
        const index = pieceAt(list, place.chapter, place.block, place.offset);
        if (voice.tracks.some((t) => t.index === index)) play(voice.find(place.chapter, place.block, place.offset));
        else voice.expect(index);
      });
    }
    play(voice.find(place.chapter, place.block, place.offset));
  }, [bookId, voice, play, layout, shown, mode, page, perTurn, anchorAt]);
  /** Выбран голос Lume: он читает с открытой страницы. */
  const readAloud = async (v: Voice, whole?: boolean) => {
    if (!layout || !shown) return;
    voice.unlock();
    const a = anchorAt(layout, mode === 'scroll' ? stage.current!.scrollTop : layout.pages[page]!.top);
    const place = { chapter: a.chapter, block: shown.chapter.blocks.findIndex((b) => b.id === a.blockId), offset: a.offset };
    const same = voice.tracks.some((t) => t.voice === v.id);
    void startVoice(bookId, { voice: v.id, whole: whole ?? v.engine !== 'kokoro' }, place);
    if (whole && same) return;
    setPanel(undefined);
    setFollow(true);
    voice.setOn(true);
    voice.expect(pieceAt(await piecesOf(bookId), place.chapter, place.block, place.offset), v.id);
  };
  // Голос готовит части вперёд от того места, которое звучит или открыто.
  useEffect(() => {
    if (!shown) return;
    if (listening && said) return voiceFrom(bookId, said.chapter, said.block, said.start);
    const t = target.current;
    if (!playing && t && !('end' in t)) voiceFrom(bookId, t.chapter, Math.max(0, shown.chapter.blocks.findIndex((b) => b.id === t.blockId)), t.offset);
  }, [said, listening, playing, shown, page, bookId]);
  /** Запись только что подключили: включаем её, как только она встала на место. */
  const autoplay = useRef(false);
  useEffect(() => {
    if (!autoplay.current || !voice.ready || !voice.synced) return;
    autoplay.current = false;
    playHere();
  }, [voice, playHere]);
  const toVoice = () => { moving.current = ''; setFollow(true); };
  const repeat = () => {
    const w = voice.spoken();
    const block = w && w.chapter === shown?.chapter.index ? shown.chapter.blocks[w.block] : undefined;
    if (!w || !block) return voice.skip(-8);
    const from = block.sentences.findLast(([x]) => x <= w.start)?.[0] ?? 0;
    play(voice.find(w.chapter, w.block, from));
  };
  const startListening = useRef(listen);
  useEffect(() => {
    if (!startListening.current || !shown) return;
    startListening.current = false;
    void db.tracks.where('bookId').equals(bookId).count().then(async (c) => (c || (await getPlan(bookId)) ? voice.setOn(true) : setPanel('audio')));
  }, [shown, bookId, voice]);

  const turn = useCallback((step: 1 | -1) => {
    setFollow(false);
    void markToday();
    if (original !== undefined) return setOriginal((n) => Math.min(total || 1, Math.max(1, n! + step)));
    if (!book || !chapter || !shown || shown.chapter !== chapter) return;
    closePick();
    const l = shown.layout;
    if (mode === 'scroll') {
      const host = stage.current!;
      host.scrollBy({ top: step * host.clientHeight * 0.88, behavior: 'smooth' });
      return;
    }
    const next = page + step * perTurn;
    if (next >= 0 && next < l.pages.length) {
      setPage(next);
      remember(anchorAt(l, l.pages[next]!.top), next + perTurn >= l.pages.length);
    } else if (step > 0 && chapter.index + 1 < book.chapterCount) void go({ chapter: chapter.index + 1, blockId: '', offset: 0 });
    else if (step < 0 && chapter.index > 0) void go({ chapter: chapter.index - 1, end: true });
  }, [book, chapter, shown, mode, page, perTurn, go, remember, anchorAt, closePick, original, total]);

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (editing) return;
      if (e.key === 'Escape') return peek ? hidePeek() : pick ? closePick() : panel ? setPanel(undefined) : onClose();
      if (panel || (e.target instanceof HTMLElement && e.target.closest('input,button,textarea') && e.key === ' ')) return;
      const step = ['ArrowRight', 'PageDown', ' '].includes(e.key) ? 1 : ['ArrowLeft', 'PageUp'].includes(e.key) ? -1 : 0;
      if (!step || e.ctrlKey || e.metaKey || e.altKey || (e.shiftKey && e.key !== ' ')) return;
      e.preventDefault();
      turn(e.shiftKey ? -1 : step);
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, [turn, panel, pick, peek, hidePeek, editing, closePick, onClose]);

  const scrollTimer = useRef(0);
  const onScroll = () => {
    if (mode !== 'scroll' || !layout || settling.current) return;
    if (pick) setPick(undefined);
    hidePeek();
    clearTimeout(scrollTimer.current);
    scrollTimer.current = window.setTimeout(() => {
      const host = stage.current;
      if (host) remember(anchorAt(layout, host.scrollTop), host.scrollTop + host.clientHeight >= host.scrollHeight - 4);
    }, 120);
  };
  useEffect(() => () => clearTimeout(scrollTimer.current), [layout]);

  const wheelAt = useRef(0);
  const down = useRef<{ x: number; y: number }>(undefined);
  const handled = useRef(false);
  const onPointerUp = (e: PointerEvent) => {
    const d = down.current;
    down.current = undefined;
    if (e.pointerType !== 'mouse') clearTimeout(peekTimer.current);
    if (gliding.current) {
      gliding.current = false;
      handled.current = true;
      return;
    }
    if (!d) return;
    const dx = e.clientX - d.x;
    if (e.pointerType === 'mouse') {
      if (Math.abs(dx) > 3 || Math.abs(e.clientY - d.y) > 3) handled.current = openSelection();
      return;
    }
    if (mode !== 'pages' || !getSelection()?.isCollapsed) return;
    if (Math.abs(dx) > 40 && Math.abs(dx) > 1.5 * Math.abs(e.clientY - d.y)) {
      handled.current = true;
      turn(dx < 0 ? 1 : -1);
    }
  };
  const onClick = (e: MouseEvent) => {
    if (handled.current) {
      handled.current = false;
      return;
    }
    if (!getSelection()?.isCollapsed) return;
    const href = (e.target as Element).closest<HTMLElement>('[data-href]')?.dataset.href;
    if (href?.startsWith('#')) {
      const [c, blockId = ''] = href.slice(1).split('/');
      const from = target.current;
      setFollow(false);
      if (from && !('end' in from)) setBack(from);
      return void go({ chapter: Number(c), blockId, offset: 0 });
    }
    if (href && /^https?:/i.test(href)) return void window.open(href, '_blank', 'noopener,noreferrer');

    const area = stage.current!.getBoundingClientRect();
    const x = (e.clientX - area.left) / area.width;
    const edge = touch.current && mode === 'pages' && (x < 0.14 || x > 0.86);
    const hit = edge ? undefined : hitAt(e.clientX, e.clientY);
    const block = hit && shown?.chapter.blocks.find((b) => b.id === hit.blockId);
    if (touch.current && byTap && !edge) {
      // Второе касание того же предложения открывает карточку слова.
      const again = peek && hit?.blockId === peek.start.blockId && hit.offset >= peek.start.offset && hit.offset < peek.end.offset;
      if (!again) {
        if (peekAt(e.clientX, e.clientY, true)) return pick && closePick();
        if (peek) return hidePeek();
      }
    }
    if (hit && block) {
      const order = (id: string) => shown!.chapter.blocks.findIndex((b) => b.id === id);
      const within = (n: Note) => {
        const i = order(hit.blockId);
        const s = order(n.start.blockId);
        const t = order(n.end.blockId);
        return i >= s && i <= t && (i > s || hit.offset >= n.start.offset) && (i < t || hit.offset < n.end.offset);
      };
      const note = shownNotes.find(within);
      if (note && !pick) return setEditing({ note, isNew: false });
      const word = Array.from(block.text.matchAll(/[\p{L}\p{M}\p{N}]+(?:['’-][\p{L}\p{M}\p{N}]+)*/gu)).find((m) => m.index <= hit.offset && hit.offset < m.index + m[0].length);
      if (word) {
        const start = { blockId: block.id, offset: word.index };
        const end = { blockId: block.id, offset: word.index + word[0].length };
        const host = flows.current.find((f) => f.contains(document.elementFromPoint(e.clientX, e.clientY))) ?? flows.current[0]!;
        const rect = rangeOf(host, start, end)?.getBoundingClientRect();
        if (rect) return openPick(start, end, rect);
      }
    }
    if (pick) return closePick();
    if (mode === 'pages') turn(x < 0.4 ? -1 : 1);
  };

  const makeNote = (color: NoteColor, kind: Note['kind']): Note => {
    const now = Date.now();
    return {
      id: crypto.randomUUID(), bookId, chapter: pick!.chapter, start: pick!.start, end: pick!.end, quote: pick!.quote, text: '', kind, color,
      ...(pick!.page ? { page: pick!.page } : {}), createdAt: now, updatedAt: now,
    };
  };

  const [check, setCheck] = useState<{ done: number; result?: BookCheck }>();
  const checking = useRef(0);
  useEffect(() => { checking.current++; setCheck(undefined); }, [mode, fast, strength, font, size, weight, line, margin, justify, panel, view]);
  const runCheck = async () => {
    if (!book || !view) return;
    const token = ++checking.current;
    setCheck({ done: 0 });
    const chapters = async function* () {
      for (let i = 0; i < book.chapterCount; i++) {
        const c = await db.chapters.get([bookId, i]);
        if (!c) throw new Error(`Нет главы ${i}`);
        await loadAssets(c.blocks);
        yield c;
      }
    };
    const stale = () => token !== checking.current;
    const result = await checkBook(chapters, view, appearance, book.language, assetUrl, (done) => { if (!stale()) setCheck({ done }); }, stale);
    if (!stale()) setCheck({ done: book.chapterCount, result });
  };

  const current = useMemo(() => {
    if (!book || !chapter) return -1;
    return book.toc.findLastIndex((t) => t.chapter <= chapter.index);
  }, [book, chapter]);

  const toggleOriginal = () => {
    if (original === undefined) {
      closePick();
      const t = target.current;
      const b = chapter?.blocks.find((x) => t && !('end' in t) && x.id === t.blockId) ?? chapter?.blocks[0];
      return setOriginal(b?.page ?? 1);
    }
    const n = original;
    setOriginal(undefined);
    void db.chapters.where('bookId').equals(bookId).each((c) => {
      const b = c.blocks.find((x) => x.page === n);
      const t = target.current;
      if (b && (!t || 'end' in t || chapter?.blocks.find((x) => x.id === t.blockId)?.page !== n)) void go({ chapter: c.index, blockId: b.id, offset: 0 });
      else setChapter((v) => v && { ...v });
    });
  };

  if (book === null) {
    return <div className="fatal"><p>Этой книги нет на устройстве.</p><button className="btn primary" onClick={onClose}>В библиотеку</button></div>;
  }
  if (!book) return null;

  const bad = check?.result ? check.result.missing + check.result.repeated + check.result.altered : 0;
  const windowStyle = (i: number): React.CSSProperties => {
    const w = layout?.pages[page + i];
    return {
      width: view && columnWidth(view, appearance),
      ...(mode === 'pages' ? (w ? { height: w.bottom - w.top, ['--shift' as string]: `${-w.top}px` } : { height: 0 }) : {}),
      visibility: layout ? 'visible' : 'hidden',
    };
  };
  const leftInChapter = layout ? Math.max(0, layout.pages.length - page - perTurn) : 0;
  return (
    <div className={`reader ${mode}${spread ? ' spread' : ''}${original !== undefined ? ' original' : ''}${byTap ? ' by-tap' : ''}${listening ? ' listening' : ''}`}>
      <header className="top">
        <button className="top-btn" onClick={onClose}><Icon name="back" /><span>Полка</span></button>
        <span className="where"><b>{book.title}</b><span>{chapter?.title}</span></span>
        {book.format === 'pdf' && <button className="top-btn" aria-pressed={original !== undefined} onClick={toggleOriginal}><Icon name="page" /><span>{original === undefined ? 'Как в PDF' : 'Читать'}</span></button>}
        {english && original === undefined && <button className="top-btn ru" aria-label="Перевод предложений" title="Перевод предложений" aria-pressed={ruOn} onClick={toggleRu}><b>RU</b></button>}
        {original === undefined && <button className="top-btn" aria-label="Слушать" aria-pressed={listening} onClick={() => { if (listening) { pause(); voice.setOn(false); } else if (voice.tracks.length) voice.setOn(true); else setPanel('audio'); }}><Icon name="ears" /><span>Слушать</span></button>}
        <button className="top-btn" aria-label="Оглавление" onClick={() => setPanel(panel === 'toc' ? undefined : 'toc')}><Icon name="list" /><span>Оглавление</span></button>
        <button className="top-btn" aria-label="Оформление" onClick={() => setPanel(panel === 'look' ? undefined : 'look')}><i className="aa">Аа</i><span>Оформление</span></button>
      </header>

      <div className="desk">
        <button className="side prev" aria-label="Назад" onClick={() => turn(-1)}><Icon name="back" /></button>
        {original !== undefined ? <PdfPages bookId={bookId} page={original} onTotal={setTotal} /> : (
          <div className="sheet">
            <div
              className="stage" ref={stage} data-testid="stage" data-page={page} data-pages={layout?.pages.length ?? 0} data-chapter={shown?.chapter.index} data-per={perTurn}
              onClick={onClick} onScroll={onScroll}
              onPointerDown={(e) => {
                const { clientX: x, clientY: y } = e;
                handled.current = gliding.current = false;
                touch.current = e.pointerType !== 'mouse';
                down.current = { x, y };
                clearTimeout(peekTimer.current);
                if (!touch.current) hidePeek();
                else if (byTap) peekTimer.current = window.setTimeout(() => { gliding.current = peekAt(x, y, true); }, 230);
              }}
              onPointerUp={onPointerUp} onPointerMove={onPointerMove}
              onPointerCancel={() => { down.current = undefined; gliding.current = false; clearTimeout(peekTimer.current); }}
              onPointerLeave={(e) => { if (e.pointerType === 'mouse') hidePeek(); }}
              onWheel={(e) => {
                if (mode !== 'pages' || e.ctrlKey || Math.abs(e.deltaY) < 8 || e.timeStamp - wheelAt.current < 350) return;
                wheelAt.current = e.timeStamp;
                turn(e.deltaY > 0 ? 1 : -1);
              }}
            >
              <div className="half"><div className="window" key={`l${page}-${shown?.chapter.index}`} ref={(el) => { left.current = el; const f = flows.current[0]; if (el && f && f.parentNode !== el) el.replaceChildren(f); }} style={windowStyle(0)} /></div>
              <div className="half" hidden={!spread}><div className="window" key={`r${page}-${shown?.chapter.index}`} ref={(el) => { right.current = el; const f = flows.current[1]; if (el && f && f.parentNode !== el) el.replaceChildren(f); }} style={windowStyle(1)} /></div>
              {mode === 'scroll' && chapter && layout && (
                <nav className="chapter-nav" onClick={(e) => e.stopPropagation()}>
                  {chapter.index > 0 && <button className="btn quiet" onClick={() => void go({ chapter: chapter.index - 1, end: true })}>Предыдущая глава</button>}
                  {chapter.index + 1 < book.chapterCount && <button className="btn primary" onClick={() => void go({ chapter: chapter.index + 1, blockId: '', offset: 0 })}>Следующая глава</button>}
                </nav>
              )}
            </div>
            {mode === 'pages' && layout && (
              <div className="folios" aria-hidden="true"><span>{page + 1}</span>{spread && <span>{layout.pages[page + 1] ? page + 2 : ''}</span>}</div>
            )}
          </div>
        )}
        <button className="side nextp" aria-label="Вперёд" onClick={() => turn(1)}><Icon name="next" /></button>
      </div>

      {listening && original === undefined ? (
        <>
          {!follow && voice.word && <button className="to-voice" onClick={toVoice}><Icon name="here" />К диктору</button>}
          <Player n={voice} bookId={bookId} onPlay={playHere} onRepeat={repeat} onMore={() => setPanel('audio')} onClose={() => { pause(); voice.setOn(false); }} />
        </>
      ) : <footer className="bottom">
        {original !== undefined ? <span className="solo">Страница {original}{total ? ` из ${total}` : ''}</span>
          : back ? <button className="link" onClick={() => { const b = back; setBack(undefined); void go(b); }}><Icon name="undo" />Вернуться к месту чтения</button>
          : <>
            <span>{mode === 'pages' && layout ? (leftInChapter ? `До конца главы ${leftInChapter} стр.` : 'Конец главы') : ''}</span>
            <span className="track"><i style={{ width: `${fraction * 100}%` }} /></span>
            <span>{Math.floor(fraction * 100)}%</span>
          </>}
      </footer>}

      {peek && <Peek key={`${peek.start.blockId}:${peek.start.offset}`} at={peek} />}
      {hint && !peek && <p className="peek-hint" role="status">Коснитесь предложения, и появится перевод. Или удерживайте палец и ведите по строкам. Второе касание откроет слово.</p>}
      {pick && !editing && (
        <TranslateCard
          key={`${pick.start.blockId}:${pick.start.offset}-${pick.end.blockId}:${pick.end.offset}`} pick={pick} book={book} auto={appearance.autoWords}
          onListen={pick.start && voice.tracks.length && shown ? (() => { const at = voice.find(pick.chapter, shown.chapter.blocks.findIndex((b) => b.id === pick.start.blockId), pick.start.offset); return at && (() => { held.current = false; closePick(); setFollow(true); voice.setOn(true); play(at); }); })() : undefined}
          onSpan={(s, e) => mark('lume-pick', { blockId: pick.sentenceAt.blockId, offset: pick.sentenceAt.offset + s }, { blockId: pick.sentenceAt.blockId, offset: pick.sentenceAt.offset + e })}
          onHighlight={(c) => void db.notes.put(makeNote(c, 'quote')).then(closePick)}
          onNote={() => setEditing({ note: makeNote('gold', 'thought'), isNew: true })} onClose={closePick}
        />
      )}
      {editing && <NoteEditor {...editing} onClose={() => { setEditing(undefined); closePick(); }} />}

      {panel && (
        <>
          <div className="scrim clear" onClick={() => setPanel(undefined)} />
          <aside className="panel" aria-label={panel === 'toc' ? 'Оглавление' : panel === 'audio' ? 'Слушать книгу' : 'Оформление'}>
            <button className="round panel-close" aria-label="Закрыть" onClick={() => setPanel(undefined)}><Icon name="close" /></button>
            {panel === 'audio' ? <AudioPanel book={book} n={voice} onListen={() => { setPanel(undefined); playHere(); }} onVoice={(v, whole) => void readAloud(v, whole)} onStream={() => { autoplay.current = true; setPanel(undefined); }} /> : panel === 'toc' ? (
              <>
                <h2>Оглавление</h2>
                <ol className="toc">
                  {book.toc.map((t, i) => (
                    <li key={i}>
                      <button style={{ paddingLeft: `${12 + Math.min(t.depth, 4) * 18}px` }} aria-current={i === current || undefined}
                        ref={i === current ? (el) => el?.scrollIntoView({ block: 'center' }) : undefined}
                        onClick={() => { setPanel(undefined); setBack(undefined); setOriginal(undefined); setFollow(false); void go({ chapter: t.chapter, blockId: t.blockId ?? '', offset: 0 }); }}>
                        {t.title}
                      </button>
                    </li>
                  ))}
                </ol>
              </>
            ) : (
              <>
                <h2>Оформление</h2>
                <AppearancePanel value={appearance} onChange={onAppearance}>
                  <hr />
                  <div className="check">
                    <button className="btn quiet" disabled={!!check && !check.result} onClick={() => void runCheck()}>Проверить книгу на пропуски</button>
                    <p role="status" data-testid="check">
                      {!check ? 'Пройдёт по всем страницам с текущим оформлением и сверит их с текстом книги.'
                        : !check.result ? `Проверено глав: ${check.done} из ${book.chapterCount}`
                        : bad === 0 ? `Пропусков нет. Проверено ${number.format(check.result.chars)} знаков на ${number.format(check.result.pages)} стр.`
                        : `Найдено расхождений: ${number.format(bad)}. Например: «${check.result.samples[0] ?? ''}»`}
                    </p>
                  </div>
                </AppearancePanel>
              </>
            )}
          </aside>
        </>
      )}
    </div>
  );
}
