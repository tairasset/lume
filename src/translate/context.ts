import { db } from '../core/db';
import { loadDictionary, lookup, phraseAt, tokenize } from './dictionary';
import { TranslatorMissing, translateHtml } from './engine';

/** Что выделено: предложение и место в нём; для куска больше предложения whole = true. */
export interface Query { sentence: string; start: number; end: number }

export interface Gloss {
  term: string;
  ipa: string;
  senses: string[];
  /** Выражение, частью которого оказалось слово. */
  start: number;
  end: number;
  single: boolean;
}

export interface Translation {
  /** Перевод предложения; mark — место слова в русском тексте. */
  text: string;
  mark?: [number, number];
  here: string;
}

export async function explainWord(q: Query): Promise<Gloss | undefined> {
  const d = await loadDictionary();
  const picked = q.sentence.slice(q.start, q.end);
  const words = tokenize(picked);
  if (!words.length || words.length > 5) return undefined;
  const phrase = phraseAt(d, q.sentence, q.start + words[0]!.start);
  if (phrase && phrase.end >= q.end && phrase.start <= q.start + words[0]!.start) {
    const head = lookup(d, phrase.phrase.split(' ')[0]!);
    return { term: phrase.phrase, ipa: '', senses: phrase.gloss.split('; ').filter(Boolean), start: phrase.start, end: phrase.end, single: !head };
  }
  if (words.length > 1) return undefined;
  const hit = lookup(d, words[0]!.text);
  if (!hit) return { term: words[0]!.text, ipa: '', senses: [], start: q.start, end: q.end, single: true };
  return {
    term: hit.lemma, ipa: hit.entry.ipa, start: q.start, end: q.end, single: true,
    senses: hit.entry.groups.flatMap((g) => g.senses.map((s) => (g.pos ? `${g.pos} ${s}` : s))),
  };
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function unescape(s: string): string {
  return new DOMParser().parseFromString(s, 'text/html').body.textContent ?? '';
}

const VERSION = 'bergamot-1';

export async function translate(q: Query): Promise<Translation> {
  const whole = q.start <= 0 && q.end >= q.sentence.trimEnd().length;
  const key = `${VERSION}|${whole ? '' : `${q.start}-${q.end}`}|${q.sentence}`;
  const cached = await db.translations.get(key);
  if (cached) return JSON.parse(cached.value) as Translation;
  const html = whole
    ? escape(q.sentence)
    : `${escape(q.sentence.slice(0, q.start))}<b>${escape(q.sentence.slice(q.start, q.end))}</b>${escape(q.sentence.slice(q.end))}`;
  const [out = ''] = await translateHtml([html]);
  const result: Translation = { text: unescape(out), here: '' };
  const m = /^([\s\S]*?)<b>([\s\S]*?)<\/b>/.exec(out);
  const here = m ? unescape(m[2]!).trim() : '';
  if (m && here) {
    const from = unescape(m[1]!).length + (unescape(m[2]!).length - unescape(m[2]!).trimStart().length);
    // DOMParser срезает пробелы по краям, поэтому место сверяем с самим текстом.
    const at = result.text.indexOf(here, Math.max(0, from - 2));
    if (at >= 0) result.mark = [at, at + here.length];
    result.here = here.replace(/^[«"“„(]+|[»"”),.!?;:]+$/g, '');
  }
  await db.translations.put({ key, value: JSON.stringify(result) });
  return result;
}

export { TranslatorMissing };
