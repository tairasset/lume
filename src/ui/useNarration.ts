import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SpokenWord } from '../audio/align';
import { unpack } from '../audio/sync';
import { db, type Track } from '../core/db';
import { useLive } from './hooks';

export interface At { track: number; ms: number }
export interface Narration {
  tracks: Track[];
  on: boolean;
  setOn: (v: boolean) => void;
  playing: boolean;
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
  const [track, setTrack] = useState(0);
  const [time, setTime] = useState(0);
  const [rate, setRateState] = useState(1);
  const [word, setWord] = useState<SpokenWord>();
  const [sleep, setSleepState] = useState<number | 'track'>();
  const sleepAt = useRef<number>(undefined);
  const live = useRef({ tracks, maps, track, rate, sleep });
  live.current = { tracks, maps, track, rate, sleep };
  const loaded = useRef<{ hash: string; url: string }>(undefined);

  const remember = useCallback(() => {
    const a = audio.current;
    if (a && loaded.current) void db.listening.put({ bookId, track: live.current.track, time: a.currentTime, rate: live.current.rate });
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
    const started = () => { setPlaying(true); clearInterval(timer); timer = window.setInterval(tick, 80); };
    const paused = () => { setPlaying(false); clearInterval(timer); tick(); remember(); };
    const ended = () => {
      const { tracks: list, track: t, sleep: s } = live.current;
      if (s === 'track') return setSleepState(undefined);
      if (t + 1 < list.length) { load(t + 1, 0); void a.play().catch(() => undefined); }
    };
    a.addEventListener('play', started);
    a.addEventListener('pause', paused);
    a.addEventListener('ended', ended);
    a.addEventListener('seeked', tick);
    return () => {
      remember();
      clearInterval(timer);
      a.pause();
      for (const [n, f] of [['play', started], ['pause', paused], ['ended', ended], ['seeked', tick]] as const) a.removeEventListener(n, f);
      a.removeAttribute('src');
      if (loaded.current) URL.revokeObjectURL(loaded.current.url);
      loaded.current = undefined;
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
      loaded.current = { hash: t.hash, url: URL.createObjectURL(t.file) };
      a.src = loaded.current.url;
    }
    a.currentTime = seconds;
    a.defaultPlaybackRate = a.playbackRate = live.current.rate;
    a.preservesPitch = true;
    setTime(seconds);
    return true;
  }, []);

  /** Новая запись или первое открытие: встаём туда, где остановились. */
  const key = tracks.map((t) => t.hash).join();
  useEffect(() => {
    if (!key) { audio.current?.pause(); setOn(false); return; }
    void db.listening.get(bookId).then((l) => {
      if (l) { live.current.rate = l.rate; setRateState(l.rate); }
      load(Math.min(l?.track ?? 0, live.current.tracks.length - 1), l?.time ?? 0);
    });
  }, [key, bookId, load]);

  const play = useCallback((from?: At) => {
    if (from) load(from.track, from.ms / 1000);
    void audio.current?.play().catch(() => undefined);
  }, [load]);
  const pause = useCallback(() => audio.current?.pause(), []);
  const skip = useCallback((s: number) => {
    const a = audio.current;
    if (!a) return;
    const next = a.currentTime + s;
    const { track: t, tracks: list } = live.current;
    if (next < 0 && t > 0) load(t - 1, Math.max(0, list[t - 1]!.seconds + next));
    else if (next > (list[t]?.seconds ?? 0) && t + 1 < list.length) load(t + 1, 0);
    else { a.currentTime = Math.max(0, next); return; }
    if (playing) void a.play().catch(() => undefined);
  }, [load, playing]);
  const seek = useCallback((t: number, s: number) => {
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
    m.metadata = new MediaMetadata({ title, artist: author, album: tracks.length > 1 ? `${track + 1} из ${tracks.length}` : 'Lume', ...(cover ? { artwork: [{ src: cover }] } : {}) });
    const acts: [MediaSessionAction, MediaSessionActionHandler][] = [
      ['play', () => play()], ['pause', pause], ['seekbackward', () => skip(-15)], ['seekforward', () => skip(15)], ['previoustrack', () => skip(-15)], ['nexttrack', () => skip(15)],
    ];
    for (const [n, f] of acts) try { m.setActionHandler(n, f); } catch { /* браузер не знает такой кнопки */ }
    return () => { for (const [n] of acts) try { m.setActionHandler(n, null); } catch { /* то же */ } };
  }, [on, tracks.length, track, title, author, cover, play, pause, skip]);

  return { tracks, on: on && tracks.length > 0, setOn, playing, track, time, rate, setRate, word, synced: maps.some((m) => m.length > 0), play, pause, skip, seek, find, spoken, sleep, setSleep };
}
