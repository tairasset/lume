import type { Block, BlockType, Mark } from './model';

/** Предложения через Intl.Segmenter; диапазоны покрывают весь текст без зазоров. */
export function splitSentences(text: string, lang: string): [number, number][] {
  if (!text) return [];
  let segmenter: Intl.Segmenter;
  try {
    segmenter = new Intl.Segmenter(lang || 'en', { granularity: 'sentence' });
  } catch {
    segmenter = new Intl.Segmenter('en', { granularity: 'sentence' });
  }
  const out: [number, number][] = [];
  for (const s of segmenter.segment(text)) {
    const prev = out[out.length - 1];
    // "Mr. Smith", "e.g. this": сегментер рвёт после сокращений, склеиваем обратно.
    if (prev && ABBREVIATION.test(text.slice(prev[0], prev[1]))) prev[1] = s.index + s.segment.length;
    else out.push([s.index, s.index + s.segment.length]);
  }
  return out;
}
const ABBREVIATION = /(?:^|[\s("“‘])(?:Mr|Mrs|Ms|Dr|Prof|St|Sr|Jr|vs|etc|e\.g|i\.e|cf|No|Vol|pp?|[A-Z])\.\s+$/;

const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
const LTR = /[A-Za-z\u00c0-\u024f\u0370-\u052f]/;

export function isRtl(text: string): boolean {
  for (const ch of text) {
    if (RTL.test(ch)) return true;
    if (LTR.test(ch)) return false;
  }
  return false;
}

export function makeBlock(id: string, type: BlockType, text: string, marks: Mark[], lang: string): Block {
  const block: Block = { id, type, text, marks, sentences: splitSentences(text, lang) };
  if (isRtl(text)) block.dir = 'rtl';
  return block;
}

const WORD = /[\p{L}\p{M}\p{N}]+/gu;

/**
 * Диапазоны, которые Fast Serif делает жирными. Возвращает только координаты,
 * сам текст не трогает. Для письма справа налево отключён.
 */
export function fastRanges(text: string, strength: number): [number, number][] {
  const out: [number, number][] = [];
  for (const m of text.matchAll(WORD)) {
    const word = m[0];
    if (RTL.test(word)) continue;
    const chars = Array.from(word);
    const n = chars.length <= 1 ? chars.length : Math.max(1, Math.min(chars.length - 1, Math.round(chars.length * strength)));
    let end = m.index + chars.slice(0, n).join('').length;
    // Не отрывать комбинируемые знаки (ударения) от буквы.
    while (end < m.index + word.length && /\p{M}/u.test(text[end]!)) end++;
    out.push([m.index, end]);
  }
  return out;
}

export async function sha256(data: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}
