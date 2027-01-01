import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SpokenWord } from '../audio/align';
import { unpack } from '../audio/sync';
import { db, type Track } from '../core/db';
import { useLive } from './hooks';

export interface At { track: number; ms: number }
export interface Narration {
  tracks: Track[];
  /** Запись открыта на нужном месте, можно включать. */
  ready: boolean;
  on: boolean;
  setOn: (v: boolean) => void;
  playing: boolean;
  /** Запись из сети ещё подгружается. */
  waiting: boolean;
  trouble: string;
  /** Вызывается прямо в нажатии: iPhone разрешает звук только так, а сама запись появится чуть позже. */
  unlock: () => void;
  /** Ждать эту часть от голоса и включить, как только она будет готова. */
  expect: (index: number, voice?: string) => void;
  track: number;
  time: number;
  rate: number;
  setRate: (r: number) => void;
  word?: SpokenWord;
  /** Есть ли разметка хотя бы для части записи. */
  synced: boolean;
  play: (from?: At) => void;
  pause: () => void;
  skip: (seconds: number) => void;
  seek: (track: number, seconds: number) => void;
  /** Где в записи звучит это место книги или ближайшее после него. */
  find: (chapter: number, block: number, offset: number) => At | undefined;
  spoken: () => SpokenWord | undefined;
  sleep: number | 'track' | undefined;
  setSleep: (v: number | 'track' | undefined) => void;
}

/** Пустой звук, одна сотая секунды. */
const SILENCE = 'data:audio/wav;base64,UklGRsQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YaAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

/** Идёт ли следующая часть сразу за этой: голос мог озвучить книгу с пропусками. */
const follows = (list: Track[], t: number) => t + 1 < list.length && (!list[t]!.voice || list[t + 1]!.index === list[t]!.index + 1);

/** Воспроизведение записи книги: один звук, место, скорость, таймер сна и слово, которое звучит. */
export function useNarration(bookId: string, title: string, author: string, cover?: string): Narration {
  const tracks = useLive(() => db.tracks.where('bookId').equals(bookId).sortBy('index'), [bookId]) ?? [];
  const syncs = useLive(() => db.syncs.where('bookId').equals(bookId).toArray(), [bookId]);
  const maps = useMemo(() => {
    const by = new Map(syncs?.map((s) => [s.hash, s.data]));
    return tracks.map((t) => { const d = by.get(t.hash); return d ? unpack(d) : []; });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncs, tracks.map((t) => t.hash).join()]);

  const audio = useRef<HTMLAudioElement>(undefined);
  const [on, setOn] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [trouble, setTrouble] = useState('');
  const [track, setTrack] = useState(0);
  const [time, setTime] = useState(0);
  const [rate, setRateState] = useState(1);
  const [word, setWord] = useState<SpokenWord>();
  const [sleep, setSleepState] = useState<number | 'track'>();
  const sleepAt = useRef<number>(undefined);
  const live = useRef({ tracks, maps, track, rate, sleep });
  live.current = { tracks, maps, track, rate, sleep };
  /** Часть, которую ждём от голоса. Если указан голос, прежняя запись этой части не подходит. */
  const hungry = useRef<{ index: number; voice?: string }>(undefined);
  /** То же, но слушатель поставил на паузу. */
  const parked = useRef<{ index: number; voice?: string }>(undefined);
  const again = useRef<{ index: number; seconds: number }>(undefined);
  const [settled, setSettled] = useState('');
  const loaded = useRef<{ hash: string; url: string }>(undefined);

  const remember = useCallback(() => {
    const a = audio.current;
    if (a && loaded.current) void db.listening.put({ bookId, track: live.current.tracks[live.current.track]?.index ?? 0, time: a.currentTime, rate: live.current.rate });
  }, [bookId]);

  useEffect(() => {
    const a = audio.current = new Audio();
    a.preload = 'auto';
    let saved = 0;
    const tick = () => {
      const { maps: m, track: t } = live.current;
      const ms = a.currentTime * 1000;
      setTime(a.currentTime);
      const list = m[t] ?? [];
      let lo = 0, hi = list.length - 1, at = -1;
      while (lo <= hi) { const mid = (lo + hi) >> 1; if (list[mid]!.from <= ms + 40) { at = mid; lo = mid + 1; } else hi = mid - 1; }
      // В длинной паузе и во вступлении диктора подсветки нет.
      const w = list[at];
      setWord(w && ms < Math.max(w.to, Math.min(list[at + 1]?.from ?? 0, w.to + 2500)) ? w : undefined);
      if (sleepAt.current && Date.now() > sleepAt.current) { sleepAt.current = undefined; setSleepState(undefined); a.pause(); }
      if (Date.now() - saved > 5000) { saved = Date.now(); remember(); }
    };
    let timer = 0;
    const started = () => { if (!loaded.current) return; setPlaying(true); setTrouble(''); clearInterval(timer); timer = window.setInterval(tick, 80); };
    const paused = () => { setPlaying(hungry.current !== undefined); clearInterval(timer); tick(); remember(); };
    const ended = () => {
      if (!loaded.current) return;
      const { tracks: list, track: t, sleep: s } = live.current;
      if (s === 'track') return setSleepState(undefined);
      if (follows(list, t)) { load(t + 1, 0); void a.play().catch(() => undefined); }
      // Голос Lume ещё читает следующую часть: продолжим, как только она появится.
      else if (list[t]?.voice) { hungry.current = { index: list[t]!.index + 1 }; setWaiting(true); setPlaying(true); }
    };
    const stuck = () => { if (loaded.current) setWaiting(true); };
    const moving = () => setWaiting(false);
    const failed = () => {
      if (!loaded.current) return;
      setWaiting(false);
      const from = a.currentTime;
      const index = live.current.track;
      // Следующее нажатие начнёт загрузку заново с того же места.
      loaded.current = undefined;
      again.current = { index, seconds: from };
      setPlaying(false);
      setTrouble(live.current.tracks[index]?.file ? 'Эту часть записи не получилось открыть.' : 'Нет связи с archive.org. Проверьте интернет и нажмите ещё раз.');
    };
    a.addEventListener('play', started);
    a.addEventListener('pause', paused);
    a.addEventListener('ended', ended);
    a.addEventListener('seeked', tick);
    a.addEventListener('waiting', stuck);
    a.addEventListener('playing', moving);
    a.addEventListener('error', failed);
    return () => {
      remember();
      clearInterval(timer);
      a.pause();
      for (const [n, f] of [['play', started], ['pause', paused], ['ended', ended], ['seeked', tick], ['waiting', stuck], ['playing', moving], ['error', failed]] as const) a.removeEventListener(n, f);
      a.removeAttribute('src');
      if (loaded.current) URL.revokeObjectURL(loaded.current.url);
      loaded.current = undefined;
      again.current = undefined;
      if ('mediaSession' in navigator) navigator.mediaSession.metadata = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookId]);

  const load = useCallback((index: number, seconds: number) => {
    const a = audio.current;
    const t = live.current.tracks[index];
    if (!a || !t) return false;
    live.current.track = index;
    setTrack(index);
    if (loaded.current?.hash !== t.hash) {
      if (loaded.current) URL.revokeObjectURL(loaded.current.url);
      loaded.current = { hash: t.hash, url: t.file ? URL.createObjectURL(t.file) : t.url! };
      a.src = loaded.current.url;
    }
    a.currentTime = seconds;
    // Пока запись не открылась, Safari может не запомнить место.
    if (seconds && a.readyState < 1) a.addEventListener('loadedmetadata', () => { if (loaded.current?.hash === t.hash && a.currentTime < 1) a.currentTime = seconds; }, { once: true });
    a.defaultPlaybackRate = a.playbackRate = live.current.rate;
    a.preservesPitch = true;
    setTime(seconds);
    return true;
  }, []);

  /** Включает часть, которую ждали, если она готова. */
  const feed = useCallback((): boolean => {
    const h = hungry.current;
    const next = h ? live.current.tracks.findIndex((t) => t.index === h.index && (!h.voice || t.voice === h.voice)) : -1;
    if (next < 0) return false;
    hungry.current = undefined;
    setWaiting(false);
    load(next, 0);
    void audio.current?.play().catch(() => setPlaying(false));
    return true;
  }, [load]);
  const expect = useCallback((index: number, voice?: string) => {
    parked.current = undefined;
    hungry.current = { index, ...(voice ? { voice } : {}) };
    if (feed()) return;
    audio.current?.pause();
    setWord(undefined);
    setTrouble('');
    setWaiting(true);
    setPlaying(true);
  }, [feed]);

  /** Новая запись или первое открытие: встаём туда, где остановились. */
  const key = tracks.map((t) => t.hash).join();
  useEffect(() => {
    if (!key && hungry.current) return;
    if (!key) { audio.current?.pause(); loaded.current = undefined; again.current = undefined; setOn(false); return; }
    // Голос добавляет части по одной: то, что уже звучит, не трогаем.
    const here = live.current.tracks.findIndex((t) => t.hash === loaded.current?.hash);
    if (here >= 0) { live.current.track = here; setTrack(here); }
    if (hungry.current) feed();
    if (here >= 0 || hungry.current || parked.current) return setSettled(key);
    void db.listening.get(bookId).then((l) => {
      if (l) { live.current.rate = l.rate; setRateState(l.rate); }
      const at = live.current.tracks.findIndex((t) => t.index === l?.track);
      load(Math.max(0, at), at < 0 ? 0 : l!.time);
      setSettled(key);
    });
  }, [key, bookId, load]);

  const play = useCallback((from?: At) => {
    const wait = parked.current;
    parked.current = hungry.current = undefined;
    if (!from && wait) return expect(wait.index, wait.voice);
    if (from) load(from.track, from.ms / 1000);
    else if (again.current) load(again.current.index, again.current.seconds);
    again.current = undefined;
    void audio.current?.play().catch(() => undefined);
  }, [load, expect]);
  const pause = useCallback(() => {
    if (hungry.current) { parked.current = hungry.current; hungry.current = undefined; setWaiting(false); setPlaying(false); }
    audio.current?.pause();
  }, []);
  const unlock = useCallback(() => {
    const a = audio.current;
    if (!a || loaded.current) return;
    a.src = SILENCE;
    void a.play().catch(() => undefined);
  }, []);
  const skip = useCallback((s: number) => {
    const a = audio.current;
    if (!a) return;
    const next = a.currentTime + s;
    const { track: t, tracks: list } = live.current;
    if (next < 0 && t > 0) load(t - 1, Math.max(0, list[t - 1]!.seconds + next));
    else if (next > (list[t]?.seconds ?? 0) && follows(list, t)) load(t + 1, 0);
    else { a.currentTime = Math.max(0, next); return; }
    if (playing) void a.play().catch(() => undefined);
  }, [load, playing]);
  const seek = useCallback((t: number, s: number) => {
    parked.current = undefined;
    const was = !audio.current?.paused;
    load(t, s);
    if (was) void audio.current?.play().catch(() => undefined);
  }, [load]);
  const setRate = useCallback((r: number) => {
    setRateState(r);
    live.current.rate = r;
    if (audio.current) audio.current.defaultPlaybackRate = audio.current.playbackRate = r;
    remember();
  }, [remember]);
  const setSleep = useCallback((v: number | 'track' | undefined) => {
    setSleepState(v);
    sleepAt.current = typeof v === 'number' ? Date.now() + v * 60_000 : undefined;
  }, []);

  const find = useCallback((chapter: number, block: number, offset: number): At | undefined => {
    const before = (w: SpokenWord) => w.chapter - chapter || w.block - block || w.end - 1 - offset;
    let best: { at: At; word: SpokenWord } | undefined;
    maps.forEach((list, t) => {
      const w = list.find((x) => before(x) >= 0);
      if (w && (!best || before(w) < 0 || w.chapter < best.word.chapter || (w.chapter === best.word.chapter && (w.block < best.word.block || (w.block === best.word.block && w.start < best.word.start))))) best = { at: { track: t, ms: w.from }, word: w };
    });
    // Далеко от этого места диктор мог и не читать: предисловия и сноски часто пропускают.
    return best && best.word.chapter <= chapter + 1 ? best.at : undefined;
  }, [maps]);
  const spoken = useCallback(() => {
    const list = live.current.maps[live.current.track] ?? [];
    const ms = (audio.current?.currentTime ?? 0) * 1000;
    return list.findLast((w) => w.from <= ms + 40) ?? list[0];
  }, []);

  // Экран блокировки и кнопки наушников.
  useEffect(() => {
    if (!('mediaSession' in navigator) || !on || !tracks.length) return;
    const m = navigator.mediaSession;
    m.metadata = new MediaMetadata({ title, artist: author, album: tracks.length > 1 && !tracks[0]!.voice ? `${track + 1} из ${tracks.length}` : 'Lume', ...(cover ? { artwork: [{ src: cover }] } : {}) });
    const acts: [MediaSessionAction, MediaSessionActionHandler][] = [
      ['play', () => play()], ['pause', pause], ['seekbackward', () => skip(-15)], ['seekforward', () => skip(15)], ['previoustrack', () => skip(-15)], ['nexttrack', () => skip(15)],
    ];
    for (const [n, f] of acts) try { m.setActionHandler(n, f); } catch { /* браузер не знает такой кнопки */ }
    return () => { for (const [n] of acts) try { m.setActionHandler(n, null); } catch { /* то же */ } };
  }, [on, tracks.length, track, title, author, cover, play, pause, skip]);

  return { tracks, ready: !!key && settled === key, expect, on: on && (tracks.length > 0 || waiting || !!parked.current), setOn, playing, waiting, trouble, unlock, track, time, rate, setRate, word, synced: maps.some((m) => m.length > 0), play, pause, skip, seek, find, spoken, sleep, setSleep };
}
