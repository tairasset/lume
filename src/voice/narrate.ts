import type { SpokenWord } from '../audio/align';
import { pack } from '../audio/sync';
import { db, getSetting, setSetting, type Track } from '../core/db';
import { BATCH, readGemini } from './gemini';
import { openKokoro, type Made } from './kokoro';
import { toMp3 } from './mp3';
import { pieceAt, pieces, type Piece } from './pieces';
import { VoiceError, VoiceLimit, voiceOf, type Voice } from './voices';

/**
 * Lume читает книгу сама: озвучивает части вперёд от места чтения и складывает их к книге обычными файлами.
 * Готовое не пропадает: после перерыва или смены голоса работа идёт дальше с первой недостающей части.
 */
/** whole — озвучить книгу до конца; paused — слушатель остановил сам, без него не продолжаем. */
export interface Plan { voice: string; whole?: boolean; paused?: boolean }
export interface Work {
  bookId: string;
  voice: Voice;
  /** Что происходит: загрузка голоса, чтение, пауза до лимита или «впереди достаточно». */
  stage: 'load' | 'read' | 'limit' | 'ahead' | 'done' | 'error';
  note?: string;
  until?: number;
  part?: number;
}
export interface Place { chapter: number; block: number; offset: number }
const planKey = (bookId: string) => `voice:${bookId}`;
export const getPlan = (bookId: string) => getSetting<Plan>(planKey(bookId));

/** На сколько минут вперёд готовить, если не просили всю книгу. */
const AHEAD = 12;
/** Минут речи в тысяче знаков. */
const PACE = 1.1;

let work: Work | undefined;
let life: { stop: AbortController; bookId: string; at: number; wake: () => void } | undefined;
const watchers = new Set<() => void>();
const tell = (w?: Work) => { work = w; watchers.forEach((f) => f()); };
export const watchWork = (w: () => void) => { watchers.add(w); return () => { watchers.delete(w); }; };
export const currentWork = () => work;

const cache: { bookId?: string; list: Piece[] } = { list: [] };
export async function piecesOf(bookId: string): Promise<Piece[]> {
  if (cache.bookId !== bookId) {
    cache.list = pieces(await db.chapters.where('bookId').equals(bookId).sortBy('index'));
    cache.bookId = bookId;
  }
  return cache.list;
}

export function stopVoice(): void {
  life?.stop.abort();
  life?.wake();
  life = undefined;
  tell(undefined);
}
/** Останавливает и запоминает это: сама Lume потом не продолжит. */
export async function pauseVoice(bookId: string): Promise<void> {
  if (life?.bookId === bookId) stopVoice();
  const plan = await getPlan(bookId);
  if (plan) await setSetting(planKey(bookId), { ...plan, paused: true });
}
/** Продолжает озвучивать книгу, если для неё выбран голос. */
export async function ensureVoice(bookId: string, at: Place): Promise<void> {
  if (life?.bookId === bookId) return voiceFrom(bookId, at.chapter, at.block, at.offset);
  const plan = await getPlan(bookId);
  if (plan && !life) void startVoice(bookId, { ...plan, paused: false }, at);
}
/** При запуске Lume берётся за книгу, которую просили озвучить целиком: так работа идёт день за днём по бесплатному лимиту. */
export async function resumeVoice(): Promise<void> {
  const plans = (await db.settings.where('key').startsWith('voice:').toArray()).map((s) => ({ bookId: s.key.slice(6), plan: s.value as Plan })).filter((p) => p.plan.whole && !p.plan.paused);
  const places = await Promise.all(plans.map(async (p) => ({ ...p, progress: await db.progress.get(p.bookId) })));
  const next = places.sort((a, b) => (b.progress?.updatedAt ?? 0) - (a.progress?.updatedAt ?? 0))[0];
  if (!next || life || !(await db.books.get(next.bookId))) return;
  const { progress: p } = next;
  const block = p ? (await db.chapters.get([next.bookId, p.chapter]))?.blocks.findIndex((b) => b.id === p.blockId) ?? 0 : 0;
  void startVoice(next.bookId, next.plan, { chapter: p?.chapter ?? 0, block: Math.max(0, block), offset: p?.offset ?? 0 });
}
/** Слушатель перешёл в другое место: озвучивать нужно оттуда. */
export function voiceFrom(bookId: string, chapter: number, block: number, offset: number): void {
  if (life?.bookId !== bookId || cache.bookId !== bookId) return;
  const at = pieceAt(cache.list, chapter, block, offset);
  if (at === life.at) return;
  life.at = at;
  life.wake();
}

async function save(bookId: string, voice: Voice, made: { piece: Piece; file: Blob; seconds: number; words: SpokenWord[] }): Promise<void> {
  const hash = `voice:${voice.id}:${made.piece.index}`;
  const track: Track = { bookId, index: made.piece.index, name: voice.label, file: made.file, seconds: made.seconds, hash, voice: voice.id };
  await db.transaction('rw', db.tracks, db.syncs, async () => {
    const old = await db.tracks.get([bookId, track.index]);
    if (old && old.hash !== hash) await db.syncs.delete([bookId, old.hash]);
    await db.syncs.put({ bookId, hash, data: pack(made.words), until: Infinity });
    await db.tracks.put(track);
  });
}
const store = async (bookId: string, voice: Voice, m: Made) => save(bookId, voice, { piece: m.piece, file: await toMp3(m.pcm), seconds: m.pcm.length / 24000, words: m.words });

/** Начинает или продолжает озвучивать книгу. Запись живого диктора при этом убирается: у книги один звук. */
export async function startVoice(bookId: string, plan: Plan, at: Place): Promise<void> {
  const voice = voiceOf(plan.voice);
  if (!voice) return;
  stopVoice();
  const stop = new AbortController();
  let wake = () => {};
  const me = life = { stop, bookId, at: 0, wake: () => wake() };
  const on = () => life === me && !stop.signal.aborted;
  tell({ bookId, voice, stage: 'load' });
  void navigator.storage?.persist?.();
  const sleep = (ms: number) => new Promise<void>((ok) => { const t = setTimeout(ok, Math.min(ms, 2 ** 31 - 1)); wake = () => { clearTimeout(t); ok(); }; });
  let kokoro: Awaited<ReturnType<typeof openKokoro>> | undefined;
  const awake = await navigator.wakeLock?.request('screen').catch(() => undefined);
  try {
    await setSetting(planKey(bookId), plan);
    await db.transaction('rw', db.tracks, db.listening, async () => {
      const old = await db.tracks.where('bookId').equals(bookId).filter((t) => !t.voice).primaryKeys();
      if (old.length) { await db.tracks.bulkDelete(old); await db.listening.delete(bookId); }
    });
    const list = await piecesOf(bookId);
    me.at = pieceAt(list, at.chapter, at.block, at.offset);
    const busy = new Set<number>();
    let failure: unknown;
    const jobs = new Set<Promise<void>>();
    if (voice.engine === 'kokoro') kokoro = await openKokoro((n, all) => { if (on()) tell({ bookId, voice, stage: 'load', part: n / all }); });
    while (on()) {
      if (failure) throw failure;
      // Части другим голосом впереди заменяются, позади остаются как есть.
      const have = new Map((await db.tracks.where('bookId').equals(bookId).toArray()).map((t) => [t.index, t.voice]));
      const need = (p: Piece) => p.lines.length > 0 && have.get(p.index) !== voice.id && !busy.has(p.index);
      const first = list.slice(me.at).find(need) ?? (plan.whole ? list.find(need) : undefined);
      if (!first) {
        if (busy.size) { await Promise.race(jobs); continue; }
        tell({ bookId, voice, stage: 'done' });
        await sleep(1e9);
        continue;
      }
      const ahead = (list.slice(me.at, first.index).reduce((n, p) => n + p.chars, 0) / 1000) * PACE;
      if (!plan.whole && first.index >= me.at && ahead >= AHEAD && voice.engine === 'kokoro') {
        if (busy.size) { await Promise.race(jobs); continue; }
        tell({ bookId, voice, stage: 'ahead' });
        await sleep(1e9);
        continue;
      }
      tell({ bookId, voice, stage: 'read' });
      if (kokoro) {
        const k = kokoro;
        busy.add(first.index);
        const job = k.read(first, voice.name).then((m) => (on() ? store(bookId, voice, m) : undefined)).catch((e: unknown) => { failure ??= e; }).finally(() => { busy.delete(first.index); jobs.delete(job); });
        jobs.add(job);
        // Одна часть в запасе сверх потоков: очередь не пустеет, но и место чтения можно сменить быстро.
        if (jobs.size > k.size) await Promise.race(jobs);
        continue;
      }
      const batch: Piece[] = [];
      let chars = 0;
      for (const p of list.slice(first.index)) {
        if (!need(p) || p.chapter !== first.chapter || (batch.length && chars + p.chars > BATCH)) break;
        batch.push(p);
        chars += p.chars;
      }
      try {
        const chapter = (await db.chapters.get([bookId, first.chapter]))!;
        for (const m of await readGemini(batch, chapter, voice.name, stop.signal)) if (on()) await store(bookId, voice, m);
      } catch (e) {
        if (!(e instanceof VoiceLimit) || !on()) throw e;
        tell({ bookId, voice, stage: 'limit', note: e.message, until: e.until });
        // Дневной лимит проверяем и раньше: Google не говорит точно, когда он обновится.
        const end = e.until;
        while (on() && Date.now() < end) await sleep(Math.min(end - Date.now(), 60_000));
      }
    }
  } catch (e) {
    if (on()) {
      console.error(e);
      tell({ bookId, voice, stage: 'error', note: e instanceof VoiceError ? e.message : /quota/i.test(String(e)) ? 'На устройстве не хватает места.' : 'Голос остановился. Готовое сохранено, можно продолжить.' });
      life = undefined;
    }
  } finally {
    kokoro?.close();
    await awake?.release().catch(() => undefined);
  }
}

/** Убирает голос и всё, что он прочитал. */
export async function forgetVoice(bookId: string): Promise<void> {
  if (life?.bookId === bookId) stopVoice();
  await db.transaction('rw', db.tracks, db.syncs, db.listening, db.settings, async () => {
    const mine = await db.tracks.where('bookId').equals(bookId).filter((t) => !!t.voice).toArray();
    await db.syncs.bulkDelete(mine.map((t) => [bookId, t.hash] as [string, string]));
    await db.tracks.bulkDelete(mine.map((t) => [bookId, t.index] as [string, number]));
    await db.listening.delete(bookId);
    await db.settings.delete(planKey(bookId));
  });
}
