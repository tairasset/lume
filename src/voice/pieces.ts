import type { SpokenWord } from '../audio/align';
import type { Chapter } from '../core/model';

/** Кусок предложений одного абзаца. Голос читает его за один раз. */
export interface Line { block: number; from: number; text: string }
/** Часть книги, которая становится одним файлом звука: меньше минуты, чтобы первую не пришлось долго ждать. */
export interface Piece { index: number; chapter: number; lines: Line[]; chars: number }

const PIECE = 700;
const LINE = 260;
const SILENT = new Set(['img', 'hr', 'pre']);
/** Служебные страницы комплекта вслух никто не слушает. */
const SKIP = /^(titlepage|imprint|colophon|uncopyright|endnotes)$/i;

/** Деление зависит только от текста книги: какой голос ни выбери, номера частей те же. */
export function pieces(chapters: Chapter[]): Piece[] {
  const out: Piece[] = [];
  for (const c of chapters) {
    let p: Piece | undefined;
    const skip = SKIP.test(c.title);
    c.blocks.forEach((b, block) => {
      if (SILENT.has(b.type) || !/\p{L}/u.test(b.text)) return;
      const lines: Line[] = [];
      const spans = b.sentences.length ? b.sentences : [[0, b.text.length] as [number, number]];
      for (const [from, to] of spans) {
        const last = lines[lines.length - 1];
        const text = b.text.slice(from, to);
        if (last && last.text.length + text.length <= LINE && last.from + last.text.length === from) last.text += text;
        else lines.push({ block, from, text });
      }
      for (const l of lines) {
        if (!/[\p{L}\p{N}]/u.test(l.text)) continue;
        // Заголовок не отрываем от того, что под ним.
        if (!p || p.chars + l.text.length > PIECE) { p = { index: out.length, chapter: c.index, lines: [], chars: 0 }; out.push(p); }
        p.lines.push(l);
        p.chars += l.text.length;
      }
    });
    if (skip) for (const x of out) if (x.chapter === c.index) x.lines = [];
  }
  return out;
}

/** Часть, в которой стоит это место книги, или ближайшая после него. */
export function pieceAt(list: Piece[], chapter: number, block: number, offset: number): number {
  const at = list.findIndex((p) => p.lines.some((l) => l.text && (p.chapter - chapter || l.block - block || l.from + l.text.length - 1 - offset) >= 0));
  return at < 0 ? list.length : at;
}

/** Тишина после куска: между абзацами длиннее. */
export const gapAfter = (a: Line, b: Line | undefined) => (!b ? 0.55 : a.block !== b.block ? 0.5 : 0.12);

export type Words = SpokenWord[];
