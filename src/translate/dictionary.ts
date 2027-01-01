import { gunzipSync } from 'fflate';
import url from '../assets/dictionary.bin?url';

export interface Entry { ipa: string; groups: { pos: string; senses: string[] }[]; ref?: string }
interface Data { words: Map<string, string>; phrases: Map<string, string> }

let data: Promise<Data> | undefined;
export function loadDictionary(): Promise<Data> {
  data ??= (async () => {
    const raw = new Uint8Array(await (await fetch(url)).arrayBuffer());
    // Сервер мог уже распаковать gzip сам.
    const text = new TextDecoder().decode(raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw) : raw);
    const table = (part: string) => new Map(part.split('\n').map((l) => { const i = l.indexOf('\t'); return [l.slice(0, i), l.slice(i + 1)] as const; }));
    const [words = '', phrases = ''] = text.split('\f');
    return { words: table(words), phrases: table(phrases) };
  })().catch((e: unknown) => { data = undefined; throw e; });
  return data;
}

function read(d: Data, word: string): Entry | undefined {
  const raw = d.words.get(word);
  if (!raw) return undefined;
  const [ipa, groups, ref] = JSON.parse(raw) as [string, [string, string[]][], string?];
  return { ipa, groups: groups.map(([pos, senses]) => ({ pos, senses })), ...(ref ? { ref } : {}) };
}

/** Кандидаты в начальную форму по правилам английского окончания, от точного к грубому. */
export function lemmas(word: string): string[] {
  const w = word.toLowerCase().replace(/[’`]/g, "'").replace(/'s$|'$/g, '');
  const out = [w];
  const add = (s: string) => { if (s.length > 1 && !out.includes(s)) out.push(s); };
  const undouble = (s: string) => { if (/([b-df-hj-np-tv-z])\1$/.test(s)) add(s.slice(0, -1)); };
  if (w.endsWith('ies')) add(`${w.slice(0, -3)}y`);
  if (/(s|x|z|ch|sh|o)es$/.test(w)) add(w.slice(0, -2));
  if (/[^s]s$/.test(w)) add(w.slice(0, -1));
  if (w.endsWith('ied')) add(`${w.slice(0, -3)}y`);
  for (const end of ['ed', 'ing', 'er', 'est']) {
    if (!w.endsWith(end) || w.length < end.length + 2) continue;
    const stem = w.slice(0, -end.length);
    if (/([b-df-hj-np-tv-z])\1$/.test(stem) && !/(ll|ss|zz|ff)$/.test(stem)) { undouble(stem); add(stem); }
    else if (/[aeiou][^aeiouwxy]$/.test(stem) && !/[aeiou]{2}[^aeiou]$/.test(stem)) { add(`${stem}e`); add(stem); }
    else { add(stem); add(`${stem}e`); undouble(stem); }
    if (stem.endsWith('i')) add(`${stem.slice(0, -1)}y`);
  }
  if (w.endsWith('ly')) add(w.slice(0, -2));
  return out;
}

const filled = (e?: Entry) => !!e?.groups.some((g) => g.senses.length);

/** Слово → начальная форма и статья. Неправильные формы (gave → give) словарь знает сам. */
export function lookup(d: Data, word: string): { lemma: string; entry: Entry } | undefined {
  let weak: { lemma: string; entry: Entry } | undefined;
  for (const l of lemmas(word)) {
    const e = read(d, l);
    if (!e) continue;
    const base = e.ref ? read(d, e.ref) : undefined;
    if (base && filled(base) && !filled(e)) return { lemma: e.ref!, entry: base };
    if (filled(e)) return { lemma: l, entry: e };
    weak ??= { lemma: l, entry: e };
  }
  return weak;
}

export interface Token { text: string; start: number; end: number }
export const tokenize = (s: string): Token[] =>
  Array.from(s.matchAll(/[\p{L}\p{M}]+(?:['’-][\p{L}\p{M}]+)*/gu), (m) => ({ text: m[0], start: m.index, end: m.index + m[0].length }));

const PARTICLES = new Set(['up', 'down', 'out', 'off', 'on', 'in', 'away', 'back', 'over', 'through', 'along', 'around', 'about', 'after', 'into', 'by', 'for', 'with', 'without', 'forward', 'together', 'apart', 'across', 'at', 'to', 'of', 'against', 'upon']);

export interface Phrase { phrase: string; gloss: string; start: number; end: number }

/** Самое длинное выражение словаря, в которое входит слово: gave up, take place, gave it up. */
export function phraseAt(d: Data, sentence: string, at: number): Phrase | undefined {
  const tokens = tokenize(sentence);
  const i = tokens.findIndex((t) => t.start <= at && at < t.end);
  if (i < 0) return undefined;
  const base = (t: Token) => {
    const l = lookup(d, t.text)?.lemma;
    return l && l !== t.text.toLowerCase() ? [t.text.toLowerCase(), l] : [t.text.toLowerCase()];
  };
  for (let n = 5; n >= 2; n--) {
    for (let from = Math.max(0, i - n + 1); from <= i && from + n <= tokens.length; from++) {
      const part = tokens.slice(from, from + n);
      if (/[,.;:!?()"“”—]/.test(sentence.slice(part[0]!.start, part[n - 1]!.end))) continue;
      const rest = part.slice(1).map((t) => t.text.toLowerCase()).join(' ');
      for (const first of base(part[0]!)) {
        const gloss = d.phrases.get(`${first} ${rest}`);
        if (gloss) return { phrase: `${first} ${rest}`, gloss, start: part[0]!.start, end: part[n - 1]!.end };
      }
    }
  }
  // Разорванный фразовый глагол: turned the light off.
  const particle = PARTICLES.has(tokens[i]!.text.toLowerCase());
  for (let gap = 2; gap <= 4; gap++) {
    const a = particle ? i - gap : i;
    const p = tokens[a + gap];
    const v = tokens[a];
    if (!v || !p || !PARTICLES.has(p.text.toLowerCase()) || /[,.;:!?()]/.test(sentence.slice(v.start, p.end))) continue;
    for (const first of base(v)) {
      const key = `${first} ${p.text.toLowerCase()}`;
      const gloss = ['up', 'down', 'out', 'off', 'away', 'back', 'over'].includes(p.text.toLowerCase()) ? d.phrases.get(key) : undefined;
      if (gloss) return { phrase: key, gloss, start: v.start, end: p.end };
    }
  }
  return undefined;
}
