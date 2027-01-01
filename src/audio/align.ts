import type { Chapter } from '../core/model';

/** Слово книги, которое прозвучало: где стоит в тексте и когда произнесено (мс от начала файла). */
export interface SpokenWord { chapter: number; block: number; start: number; end: number; from: number; to: number }
export interface HeardWord { text: string; from: number; to: number }

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '');
const WORD = /[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu;

interface BookWord { text: string; chapter: number; block: number; start: number; end: number; sentence: number }
export function bookWords(chapters: Chapter[]): BookWord[] {
  const out: BookWord[] = [];
  let sentence = 0;
  for (const c of chapters) {
    c.blocks.forEach((b, block) => {
      let s = 0;
      for (const m of b.text.matchAll(WORD)) {
        while (s + 1 < b.sentences.length && m.index >= b.sentences[s]![1]) { s++; sentence++; }
        out.push({ text: norm(m[0]), chapter: c.index, block, start: m.index, end: m.index + m[0].length, sentence });
      }
      sentence++;
    });
  }
  return out;
}

/** 0..1: насколько похожи два слова. Распознаватель часто путает окончания и имена. */
function like(a: string, b: string): number {
  if (a === b) return 1;
  const n = a.length, m = b.length;
  if (!n || !m || Math.abs(n - m) > 3) return 0;
  let prev = Array.from({ length: m + 1 }, (_, i) => i);
  for (let i = 1; i <= n; i++) {
    const row = [i];
    for (let j = 1; j <= m; j++) row[j] = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  const s = 1 - prev[m]! / Math.max(n, m);
  return s >= 0.5 ? s : 0;
}

/** Самая длинная цепочка, где и книга, и запись идут вперёд. */
function chain(pairs: [number, number][]): [number, number][] {
  const tails: number[] = [], back = new Int32Array(pairs.length).fill(-1);
  pairs.forEach(([, h], i) => {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (pairs[tails[mid]!]![1] < h) lo = mid + 1; else hi = mid; }
    if (lo) back[i] = tails[lo - 1]!;
    tails[lo] = i;
  });
  const out: [number, number][] = [];
  for (let i = tails[tails.length - 1] ?? -1; i >= 0; i = back[i]!) out.push(pairs[i]!);
  return out.reverse();
}

/** Номер услышанного слова для каждого слова книги или -1. */
function match(book: string[], heard: string[]): Int32Array {
  const map = new Int32Array(book.length).fill(-1);
  const solve = (b0: number, b1: number, h0: number, h1: number, grams: number): void => {
    const n = b1 - b0, m = h1 - h0;
    if (n <= 0 || m <= 0) return;
    if (n * m <= 250_000) return fill(b0, b1, h0, h1);
    for (let g = grams; g >= 2; g--) {
      // Опоры: сочетания слов, которые встречаются ровно один раз и там и там.
      const count = (words: string[], from: number, to: number) => {
        const at = new Map<string, number>();
        for (let i = from; i + g <= to; i++) { const k = words.slice(i, i + g).join(' '); at.set(k, at.has(k) ? -1 : i); }
        return at;
      };
      const inHeard = count(heard, h0, h1);
      const pairs: [number, number][] = [];
      for (const [k, i] of count(book, b0, b1)) { const h = inHeard.get(k); if (i >= 0 && h !== undefined && h >= 0) pairs.push([i, h]); }
      pairs.sort((x, y) => x[0] - y[0]);
      const line = chain(pairs).filter(([b, h], i, all) => {
        // Случайное совпадение вдали от остальных только помешает.
        const near = (o?: [number, number]) => !!o && Math.abs(o[0] - b - (o[1] - h)) < 30 && Math.abs(o[0] - b) < 400;
        return near(all[i - 1]) || near(all[i + 1]);
      });
      if (!line.length) continue;
      let [pb, ph] = [b0, h0];
      for (const [b, h] of line) {
        if (b < pb || h < ph) { if (b + g > pb && h + g > ph && b - h === pb - ph) { for (; pb < b + g; pb++, ph++) map[pb] = ph; } continue; }
        solve(pb, b, ph, h, Math.min(g, 3));
        for (let k = 0; k < g; k++) map[b + k] = h + k;
        [pb, ph] = [b + g, h + g];
      }
      // До первой и после последней опоры в записи может быть вступление диктора, а в книге всё остальное.
      return pb > b0 ? solve(pb, Math.min(b1, pb + (h1 - ph) * 2 + 50), ph, h1, Math.min(g, 3)) : undefined;
    }
  };
  const fill = (b0: number, b1: number, h0: number, h1: number) => {
    const n = b1 - b0, m = h1 - h0;
    const score = new Float32Array((n + 1) * (m + 1)), step = new Uint8Array((n + 1) * (m + 1));
    for (let i = 1; i <= n; i++) {
      for (let j = 1; j <= m; j++) {
        const at = i * (m + 1) + j;
        const s = like(book[b0 + i - 1]!, heard[h0 + j - 1]!);
        const diag = s ? score[at - m - 2]! + s * 2 - 0.6 : -1;
        const up = score[at - m - 1]!, left = score[at - 1]!;
        if (diag > up && diag > left) { score[at] = diag; step[at] = 1; } else if (up >= left) { score[at] = up; step[at] = 2; } else { score[at] = left; step[at] = 3; }
      }
    }
    for (let i = n, j = m; i > 0 && j > 0;) {
      const k = step[i * (m + 1) + j];
      if (k === 1) map[b0 + --i] = h0 + --j; else if (k === 2) i--; else j--;
    }
  };
  solve(0, book.length, 0, heard.length, 4);
  return map;
}

/**
 * Находит в книге то, что прочитал диктор. Место с плохим совпадением не размечается вовсе:
 * лучше нет подсветки, чем неверная.
 */
export function align(book: BookWord[], heard: HeardWord[]): SpokenWord[] {
  const clean = heard.map((h) => ({ ...h, text: norm(h.text) })).filter((h) => h.text);
  const map = match(book.map((w) => w.text), clean.map((h) => h.text));
  const out: SpokenWord[] = [];
  for (let i = 0; i < book.length;) {
    let j = i;
    while (j < book.length && book[j]!.sentence === book[i]!.sentence) j++;
    const hits: number[] = [];
    for (let k = i; k < j; k++) if (map[k]! >= 0) hits.push(k);
    // Короткую реплику подтверждают соседние слова.
    let around = 0;
    for (let k = Math.max(0, i - 12); k < Math.min(book.length, j + 12); k++) if (map[k]! >= 0) around++;
    if (hits.length >= (j - i) * 0.45 && hits.length && around >= Math.min(8, clean.length)) {
      const time = (k: number) => clean[map[k]!]!;
      for (let k = i; k < j; k++) {
        const w = book[k]!;
        let from: number, to: number;
        if (map[k]! >= 0) ({ from, to } = time(k));
        else {
          // Нераспознанное слово занимает место между узнанными соседями.
          let a = k - 1, b = k + 1;
          while (a >= i && map[a]! < 0) a--;
          while (b < j && map[b]! < 0) b++;
          const left = a >= i ? time(a).to : time(b).from - 300 * (b - i);
          const right = b < j ? time(b).from : time(a).to + 300 * (j - 1 - a);
          const n = (b < j ? b : j) - (a >= i ? a : i - 1) - 1;
          const at = k - (a >= i ? a : i - 1) - 1;
          from = left + ((right - left) * at) / n;
          to = left + ((right - left) * (at + 1)) / n;
        }
        out.push({ chapter: w.chapter, block: w.block, start: w.start, end: w.end, from: Math.max(0, Math.round(from)), to: Math.round(Math.max(to, from + 40)) });
      }
    }
    i = j;
  }
  return tidy(out, book);
}

/** Диктор в начале называет книгу и автора: это совпадает с титулом, но читать ещё не начали. */
function tidy(words: SpokenWord[], book: BookWord[]): SpokenWord[] {
  const order = new Map(book.map((w, i) => [`${w.chapter}:${w.block}:${w.start}`, i]));
  const runs: SpokenWord[][] = [];
  let last = -Infinity;
  for (const w of words) {
    const at = order.get(`${w.chapter}:${w.block}:${w.start}`)!;
    if (at - last > 400) runs.push([]);
    runs[runs.length - 1]!.push(w);
    last = at;
  }
  const out = runs.filter((r) => r.length >= 60 || r.length >= words.length * 0.2).flat();
  for (let i = 1; i < out.length; i++) out[i]!.from = Math.max(out[i]!.from, out[i - 1]!.from);
  return out;
}
