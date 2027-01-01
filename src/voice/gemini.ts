import { align, bookWords, type HeardWord, type SpokenWord } from '../audio/align';
import { listenPcm } from '../audio/listener';
import { getAi } from '../core/ai';
import type { Block, Chapter } from '../core/model';
import { RATE, type Made } from './kokoro';
import { gapAfter, type Piece } from './pieces';
import { VoiceError, VoiceLimit } from './voices';

const MODEL = 'gemini-3.8-flash-tts';
const STYLE = 'a warm, experienced audiobook narrator: natural stress, unhurried pace, emotion where the text calls for it';
/** Бесплатных запросов в день мало, поэтому один запрос несёт сразу минут пять книги. Ещё длиннее нельзя: голос начинает меняться. */
export const BATCH = 4500;

/** Ближайшая полночь в Калифорнии: тогда Google обновляет дневной лимит. */
export function nextReset(now = new Date()): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hourCycle: 'h23', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(now).map((x) => [x.type, Number(x.value)]));
  return now.getTime() + (86400 - (p.hour! * 3600 + p.minute! * 60 + p.second!)) * 1000 + 60_000;
}

interface Fault { error?: { message?: string; status?: string; details?: { '@type'?: string; retryDelay?: string; violations?: { quotaId?: string }[] }[] } }
export function limitOf(f: Fault, now = Date.now()): VoiceLimit {
  const details = f.error?.details ?? [];
  const quota = details.flatMap((d) => d.violations ?? []).map((v) => v.quotaId ?? '').join(' ');
  const wait = parseFloat(details.find((d) => d.retryDelay)?.retryDelay ?? '');
  if (/PerDay/i.test(quota) || (!quota && !(wait < 600))) return new VoiceLimit('Бесплатный лимит Gemini на сегодня закончился.', nextReset(new Date(now)), true);
  return new VoiceLimit('Gemini просит подождать минуту.', now + (wait || 60) * 1000 + 1000, false);
}

const wave = (data: string, mime: string): Float32Array => {
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  const v = new DataView(bytes.buffer);
  let at = 0, end = bytes.length, rate = Number(/rate=(\d+)/.exec(mime)?.[1] ?? RATE);
  if (bytes.length > 44 && v.getUint32(0) === 0x52494646) {
    at = 12;
    while (at + 8 <= end) {
      const id = v.getUint32(at), size = v.getUint32(at + 4, true);
      if (id === 0x666d7420) rate = v.getUint32(at + 12, true);
      at += 8;
      if (id === 0x64617461) { end = Math.min(end, at + size); break; }
      at += size + (size & 1);
    }
  }
  const out = new Float32Array((end - at) >> 1);
  for (let i = 0; i < out.length; i++) out[i] = v.getInt16(at + i * 2, true) / 32768;
  if (rate !== RATE) throw new VoiceError('Gemini прислал звук в незнакомом виде.');
  return out;
};

export async function request(key: string, voice: string, text: string, signal: AbortSignal): Promise<Float32Array> {
  let res: Response;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
      method: 'POST', headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' }, signal: AbortSignal.any([signal, AbortSignal.timeout(300_000)]),
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text, speech_metadata: { style: STYLE } }] }],
        generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { voice } } },
      }),
    });
  } catch { throw new VoiceError('Нет связи с Gemini. Проверьте интернет.'); }
  const body = (await res.json().catch(() => ({}))) as Fault & { candidates?: { content?: { parts?: { inlineData?: { data: string; mimeType: string } }[] } }[] };
  if (res.status === 429) throw limitOf(body);
  if (res.status >= 500) throw new VoiceLimit('Gemini сейчас перегружен.', Date.now() + 60_000, false);
  if (!res.ok) throw new VoiceError([400, 401, 403].includes(res.status) ? 'Gemini не принял запрос. Проверьте ключ в настройках.' : `Gemini не ответил (код ${res.status}).`);
  const sound = body.candidates?.[0]?.content?.parts?.find((p) => p.inlineData)?.inlineData;
  if (!sound) throw new VoiceError('Gemini не озвучил этот отрывок.');
  return wave(sound.data, sound.mimeType);
}

/** Какой текст уйдёт в запрос: абзацы разделены пустой строкой. */
export const script = (list: Piece[]) => list.flatMap((p) => p.lines).reduce((s, l, i, all) => s + (i ? (all[i - 1]!.block === l.block ? ' ' : '\n\n') : '') + l.text.trim(), '');

/** Сервис не говорит, когда звучит каждое слово. Это узнаёт распознаватель на устройстве, и по его разметке запись режется на части. */
export function cut(list: Piece[], chapter: Chapter, pcm: Float32Array, heard: HeardWord[]): Made[] {
  const inside = new Map<string, Piece>();
  const blocks: Block[] = chapter.blocks.map((b) => ({ ...b, text: '', sentences: [] }));
  for (const p of list) for (const l of p.lines) {
    const b = blocks[l.block]!;
    // Остальной текст главы заменён пробелами: позиции слов сохраняются, а чужие слова не мешают.
    b.text = b.text.padEnd(l.from, ' ') + l.text;
    b.sentences.push([l.from, l.from + l.text.length]);
    inside.set(`${l.block}:${l.from}`, p);
  }
  const words = align(bookWords([{ ...chapter, blocks }]), heard);
  const owner = (w: SpokenWord) => list.findLast((p) => p.lines.some((l) => l.block === w.block && l.from <= w.start)) ?? list[0]!;
  const of = new Map<Piece, SpokenWord[]>(list.map((p) => [p, []]));
  for (const w of words) of.get(owner(w))!.push(w);
  const total = (pcm.length / RATE) * 1000;
  const made: Made[] = [];
  let from = 0;
  const chars = list.reduce((n, p) => n + p.chars, 0);
  let passed = 0;
  list.forEach((piece, i) => {
    passed += piece.chars;
    const mine = of.get(piece)!;
    const next = list.slice(i + 1).map((p) => of.get(p)![0]).find(Boolean);
    const last = mine[mine.length - 1];
    // Режем в тишине между последним словом этой части и первым словом следующей.
    const to = i === list.length - 1 ? total : last && next ? quiet(pcm, last.to, next.from) : Math.max(from + 1, (total * passed) / chars);
    made.push({ piece, pcm: pcm.slice(Math.round((from * RATE) / 1000), Math.round((to * RATE) / 1000)), words: mine.map((w) => ({ ...w, from: Math.max(0, Math.round(w.from - from)), to: Math.max(1, Math.round(w.to - from)) })) });
    from = to;
  });
  return made;
}
/** Самое тихое место между двумя моментами, мс. */
function quiet(pcm: Float32Array, a: number, b: number): number {
  if (b - a < 60) return (a + b) / 2;
  const step = RATE * 0.02;
  let best = (a + b) / 2, low = Infinity;
  for (let t = Math.round((a * RATE) / 1000); t + step < (b * RATE) / 1000; t += step) {
    let sum = 0;
    for (let i = t; i < t + step; i++) sum += Math.abs(pcm[i] ?? 0);
    if (sum < low) { low = sum; best = ((t + step / 2) * 1000) / RATE; }
  }
  return best;
}

export async function readGemini(list: Piece[], chapter: Chapter, voice: string, signal: AbortSignal): Promise<Made[]> {
  const c = await getAi();
  if (c?.provider !== 'gemini' || !c.key) throw new VoiceError('Для этого голоса нужен ключ Gemini. Добавьте его в настройках, в разделе «AI-помощник».');
  const sound = await request(c.key, voice, script(list), signal);
  const pause = new Float32Array(sound.length + Math.round(gapAfter(list.at(-1)!.lines.at(-1)!, undefined) * RATE));
  pause.set(sound);
  return cut(list, chapter, pause, await listenPcm(pause, RATE));
}
