import { GlobalWorkerOptions, OPS, getDocument, type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist';
import PdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?worker&inline';
import { chapterOffsets, fallbackToc } from './epub';
import { EXTRACTOR_VERSION, ImportError, type Asset, type Block, type BlockType, type Chapter, type ImportedBook, type Mark, type TocEntry } from './model';
import { makeBlock, sha256 } from './text';

/** Кусок текста одной строки с одним начертанием. */
export interface Run { text: string; bold: boolean; italic: boolean; sup: boolean }
export interface PdfLine {
  page: number;
  x: number;
  right: number;
  /** Базовая линия, от верха страницы. */
  y: number;
  size: number;
  runs: Run[];
  image?: string;
}

export async function openPdf(data: ArrayBuffer): Promise<PDFDocumentProxy> {
  GlobalWorkerOptions.workerPort ??= new PdfWorker();
  try {
    // pdf.js забирает буфер себе, поэтому отдаём копию.
    return await getDocument({ data: data.slice(0), isEvalSupported: false, fontExtraProperties: true } as Parameters<typeof getDocument>[0]).promise;
  } catch (e) {
    if (e instanceof Error && e.name === 'PasswordException') throw new ImportError('PDF закрыт паролем. Сохраните копию без пароля и добавьте её.');
    throw new ImportError('Не удалось прочитать PDF: файл повреждён.');
  }
}

export async function renderPage(page: PDFPageProxy, width: number): Promise<HTMLCanvasElement> {
  const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  await page.render({ canvas, viewport }).promise;
  return canvas;
}

const toJpeg = (c: HTMLCanvasElement) => new Promise<ArrayBuffer>((ok, bad) =>
  c.toBlob((b) => (b ? b.arrayBuffer().then(ok, bad) : bad(new Error('Нет изображения'))), 'image/jpeg', 0.86));

type Matrix = [number, number, number, number, number, number];
const mul = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
];

interface FontObject { bold?: boolean; black?: boolean; italic?: boolean; data?: Uint8Array }
const PLAIN = { bold: false, italic: false };
const styles = new WeakMap<FontObject, typeof PLAIN>();

/** У встроенных шрифтов pdf.js не сообщает начертание, поэтому читаем имя из самого файла шрифта. */
function fontStyle(f: FontObject | null): typeof PLAIN {
  if (!f) return PLAIN;
  const known = styles.get(f);
  if (known) return known;
  let name = '';
  const d = f.data;
  if (d && d.length > 12) {
    const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
    for (let i = 0; i < v.getUint16(4); i++) {
      const at = 12 + i * 16;
      if (at + 16 > d.length || v.getUint32(at) !== 0x6e616d65) continue; // 'name'
      const from = v.getUint32(at + 8);
      name = new TextDecoder('latin1').decode(d.subarray(from, from + v.getUint32(at + 12))).replace(/\0/g, '');
    }
  }
  const style = {
    bold: !!(f.bold || f.black) || /bold|black|heavy|demi/i.test(name),
    italic: !!f.italic || /italic|oblique/i.test(name),
  };
  styles.set(f, style);
  return style;
}

interface Box { x: number; y: number; w: number; h: number }

/** Где на странице нарисованы картинки: следим за матрицей преобразования. */
function imageBoxes(ops: { fnArray: number[]; argsArray: unknown[] }, view: number[]): Box[] {
  const out: Box[] = [];
  let ctm: Matrix = [1, 0, 0, 1, 0, 0];
  const stack: Matrix[] = [];
  ops.fnArray.forEach((fn, i) => {
    if (fn === OPS.save) stack.push(ctm);
    else if (fn === OPS.restore) ctm = stack.pop() ?? ctm;
    else if (fn === OPS.transform) ctm = mul(ctm, Array.from(ops.argsArray[i] as ArrayLike<number>) as Matrix);
    else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject || fn === OPS.paintImageMaskXObject) {
      const xs = [ctm[4], ctm[4] + ctm[0], ctm[4] + ctm[2], ctm[4] + ctm[0] + ctm[2]];
      const ys = [ctm[5], ctm[5] + ctm[1], ctm[5] + ctm[3], ctm[5] + ctm[1] + ctm[3]];
      const x = Math.min(...xs) - view[0]!;
      const top = view[3]! - Math.max(...ys);
      out.push({ x, y: top, w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) });
    }
  });
  return out;
}

interface Item { str: string; transform: number[]; width: number; height: number; fontName: string; hasEOL: boolean }

/** Собирает строки в порядке потока страницы: так колонки не перемешиваются. */
export function toLines(items: Item[], page: number, height: number, font: (id: string) => { bold: boolean; italic: boolean }): PdfLine[] {
  const lines: PdfLine[] = [];
  let line: PdfLine | undefined;
  for (const it of items) {
    if (!it.str) continue;
    const size = Math.hypot(it.transform[2]!, it.transform[3]!) || it.height;
    const x = it.transform[4]!;
    const y = height - it.transform[5]!;
    const { bold, italic } = font(it.fontName);
    const blank = !it.str.trim();
    const near = line && Math.abs(line.y - y) < 0.55 * Math.max(line.size, size) && x > line.x - 1 && x < line.right + 12 * line.size;
    if (!near) {
      if (blank) continue;
      line = { page, x, right: x + it.width, y, size, runs: [] };
      lines.push(line);
    }
    const l = line!;
    const gap = x - l.right;
    const last = l.runs[l.runs.length - 1];
    if (last && !blank && gap > 0.18 * size && !/\s$/.test(last.text)) last.text += ' ';
    // Индекс и мельче, и выше строки; капитель просто мельче.
    const sup = !blank && size < 0.8 * l.size && l.runs.length > 0 && l.y - y > 0.15 * l.size;
    l.runs.push({ text: it.str, bold, italic, sup });
    l.right = Math.max(l.right, x + it.width);
    if (!sup) l.size = Math.max(l.size, size);
  }
  // Буквица стоит отдельной крупной буквой: возвращаем её в начало первой строки рядом с ней.
  return lines.filter((cap) => {
    const letter = cap.runs.map((r) => r.text).join('').trim();
    if (!/^["“‘]?\p{L}$/u.test(letter)) return true;
    const first = lines
      .filter((l) => l !== cap && l.size < 0.6 * cap.size && l.x >= cap.right - 3 && l.y > cap.y - 1.2 * cap.size && l.y <= cap.y + 2)
      .sort((a, b) => a.y - b.y)[0];
    if (!first) return true;
    first.runs.unshift({ text: letter, bold: false, italic: false, sup: false });
    return false;
  });
}

const textOf = (l: PdfLine) => l.runs.map((r) => r.text).join('').replace(/\s+/g, ' ').trim();

function mode(values: [number, number][]): number {
  const sum = new Map<number, number>();
  for (const [v, n] of values) sum.set(v, (sum.get(v) ?? 0) + n);
  return [...sum].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
}

/** Колонтитулы: одинаковые (с точностью до цифр) строки у края страницы на многих страницах. */
export function dropRunningHeads(pages: PdfLine[][], heights: number[]): PdfLine[][] {
  const key = (l: PdfLine, h: number) => {
    const edge = l.y < h * 0.09 ? 'top' : l.y > h * 0.92 ? 'bottom' : '';
    return edge && !l.image ? `${edge}:${textOf(l).replace(/[\divxlc]+/gi, '#')}` : '';
  };
  const count = new Map<string, number>();
  pages.forEach((lines, i) => new Set(lines.map((l) => key(l, heights[i]!))).forEach((k) => k && count.set(k, (count.get(k) ?? 0) + 1)));
  const often = Math.max(4, pages.length * 0.12);
  return pages.map((lines, i) => lines.filter((l) => (count.get(key(l, heights[i]!)) ?? 0) < often));
}

interface Draft { type: BlockType; text: string; marks: Mark[]; page: number; image?: string; y: number; open: boolean }

const BULLET = /^\s*([•●▪■◦‣·∙]|[-–—](?=\s))\s*/;
const NUMBERED = /^\s*\(?\d{1,3}[.)]\s/;
const ENDS = /[.!?…:;]["”’)\]]*\s*$/;

/** Строки → абзацы, заголовки и списки. Текст не меняется, кроме переносов слов и лишних пробелов. */
export function toBlocks(pages: PdfLine[][]): Draft[] {
  const all = pages.flat().filter((l) => !l.image);
  const body = mode(all.map((l) => [Math.round(l.size * 2) / 2, textOf(l).length]));
  const bodyLines = all.filter((l) => Math.abs(l.size - body) < 0.6);
  const left = mode(bodyLines.map((l) => [Math.round(l.x), textOf(l).length]));
  const right = [...bodyLines.map((l) => l.right)].sort((a, b) => a - b)[Math.floor(bodyLines.length * 0.9)] ?? 0;
  const width = right - left;
  const gaps: [number, number][] = [];
  for (const p of pages) p.forEach((l, i) => { const q = p[i - 1]; if (q && l.y > q.y) gaps.push([Math.round(l.y - q.y), 1]); });
  const step = mode(gaps) || body * 1.3;
  const known = new Set(all.flatMap((l) => textOf(l).toLowerCase().match(/[\p{L}-]+/gu) ?? []));

  const out: Draft[] = [];
  let cur: Draft | undefined;
  let prev: PdfLine | undefined;
  const close = () => {
    if (!cur) return;
    const end = cur.text.trimEnd().length;
    cur.text = cur.text.slice(0, end);
    cur.marks = mergeMarks(cur.marks).map((m) => ({ ...m, end: Math.min(m.end, end) })).filter((m) => m.end > m.start);
    if (cur.text || cur.image) out.push(cur);
    cur = undefined;
  };

  for (const l of pages.flat()) {
    if (l.image) {
      close();
      prev = undefined;
      out.push({ type: 'img', text: '', marks: [], page: l.page, image: l.image, y: l.y, open: false });
      continue;
    }
    const text = textOf(l);
    if (!text) continue;
    const solid = l.runs.filter((r) => r.text.trim());
    const bold = solid.every((r) => r.bold);
    const centered = Math.abs(l.x - left - (right - l.right)) < width * 0.04 && l.x > left + width * 0.06;
    const caps = text.length > 3 && text === text.toUpperCase() && /\p{L}{3}/u.test(text);
    const bullet = BULLET.exec(text);
    const type: BlockType =
      l.size > body * 1.45 && text.length < 160 ? 'h1'
      : (l.size > body * 1.12 || (caps && (bold || centered))) && text.length < 160 ? 'h2'
      : bold && text.length < 90 && !ENDS.test(text) ? 'h3'
      : bullet || NUMBERED.test(text) ? 'li'
      : l.x > left + body * 1.7 ? 'quote' : 'p';

    const samePage = prev?.page === l.page;
    const gap = samePage ? l.y - prev!.y : 0;
    const head = type[0] === 'h';
    const indented = l.x > left + body * 0.7 && !(prev && Math.abs(prev.x - l.x) < 1.5);
    // Если первое слово строки поместилось бы на предыдущую, значит, автор начал новый абзац.
    const word = (text.split(' ')[0]!.length + 1) * l.size * 0.5;
    const shortBefore = !!prev && right - Math.max(0, l.x - left) - prev.right > word + l.size * 1.5;
    const joins = !!cur && !!prev && (head
      ? cur.type === type && samePage && gap > 0 && gap < l.size * 1.9 && Math.abs(prev.size - l.size) < 0.6 && !(type === 'h3' && shortBefore)
      : cur.type[0] !== 'h' && !(type === 'li') && Math.abs(prev.size - l.size) < body * 0.2
        && (samePage
          ? gap > 0 && gap < Math.max(step, l.size * 1.2) * 1.35 && !shortBefore && (cur.type === 'li' || cur.type === 'quote' || !indented)
          : (!indented || cur.type === 'quote') && !ENDS.test(cur.text)));
    if (!joins) {
      close();
      cur = { type, text: '', marks: [], page: l.page, y: l.y, open: true };
    }
    const c: Draft = cur!;
    if (c.text) {
      // Перенос по слогам склеиваем, настоящий дефис (long-term) оставляем: судим по словам самой книги.
      const tail = /(\p{L}+)[-\u00ad]$/u.exec(c.text);
      const next = /^\p{Ll}+/u.exec(text);
      if (tail && next) {
        const whole = (tail[1]! + next[0]).toLowerCase();
        if (c.text.endsWith('\u00ad') || known.has(whole) || !known.has(`${tail[1]!.toLowerCase()}-${next[0]}`)) c.text = c.text.slice(0, -1);
      } else if (!/[—–]$/.test(c.text)) c.text += ' ';
    }
    let skip = bullet && type === 'li' ? bullet[0].length : 0;
    for (const r of l.runs) {
      let t = r.text.replace(/\s+/g, ' ');
      if (skip) {
        const n = Math.min(skip, t.length);
        t = t.slice(n);
        skip -= n;
      }
      if (/(^|\s)$/.test(c.text)) t = t.trimStart();
      if (!t) continue;
      const start = c.text.length;
      c.text += t;
      const end = c.text.trimEnd().length;
      if (end <= start) continue;
      if (r.sup) c.marks.push({ start, end, kind: 'sup' });
      if (r.bold && !head) c.marks.push({ start, end, kind: 'strong' });
      if (r.italic) c.marks.push({ start, end, kind: 'em' });
    }
    prev = l;
  }
  close();
  return out;
}

function mergeMarks(marks: Mark[]): Mark[] {
  const out: Mark[] = [];
  for (const m of [...marks].sort((a, b) => a.kind.localeCompare(b.kind) || a.start - b.start)) {
    const p = out[out.length - 1];
    if (p && p.kind === m.kind && m.start <= p.end + 1) p.end = Math.max(p.end, m.end);
    else out.push({ ...m });
  }
  return out.sort((a, b) => a.start - b.start || b.end - a.end);
}

interface Cut { title: string; depth: number; page: number; y: number }

async function readOutline(pdf: PDFDocumentProxy, heights: number[]): Promise<Cut[]> {
  const out: Cut[] = [];
  type Node = { title: string; dest: string | unknown[] | null; items: Node[] };
  const visit = async (nodes: Node[], depth: number) => {
    for (const n of nodes) {
      try {
        const dest = typeof n.dest === 'string' ? await pdf.getDestination(n.dest) : n.dest;
        if (dest?.[0]) {
          const page = typeof dest[0] === 'number' ? dest[0] : await pdf.getPageIndex(dest[0] as Parameters<PDFDocumentProxy['getPageIndex']>[0]);
          const top = typeof dest[3] === 'number' ? heights[page]! - dest[3] : 0;
          out.push({ title: n.title.replace(/\s+/g, ' ').trim() || 'Без названия', depth, page: page + 1, y: Math.max(0, top) });
        }
      } catch { /* битая ссылка в оглавлении: пропускаем пункт */ }
      await visit(n.items, depth + 1);
    }
  };
  await visit(((await pdf.getOutline()) ?? []) as Node[], 0);
  return out;
}

export async function importPdf(data: ArrayBuffer, fileName: string, onPage?: (done: number, total: number) => void): Promise<ImportedBook> {
  const checksum = await sha256(data);
  const bookId = checksum.slice(0, 32);
  const pdf = await openPdf(data);
  try {
    const assets: Asset[] = [];
    const heights: number[] = [];
    const raw: PdfLine[][] = [];
    const keep = async (key: string, canvas: HTMLCanvasElement) => {
      assets.push({ bookId, key, mime: 'image/jpeg', data: await toJpeg(canvas) });
      return key;
    };
    let chars = 0;
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const view = page.view;
      const height = view[3]! - view[1]!;
      const width = view[2]! - view[0]!;
      heights.push(height);
      const [content, ops] = await Promise.all([page.getTextContent(), page.getOperatorList()]);
      const font = (id: string) => {
        try {
          return fontStyle(page.commonObjs.get(id) as FontObject | null);
        } catch {
          return PLAIN;
        }
      };
      const lines = toLines(content.items.filter((i) => 'str' in i) as Item[], n, height, font);
      const length = lines.reduce((s, l) => s + textOf(l).length, 0);
      chars += length;
      const boxes = imageBoxes(ops as { fnArray: number[]; argsArray: unknown[] }, view)
        .filter((b) => b.w > width * 0.12 && b.h > 24 && b.w * b.h > width * height * 0.008);
      if (n === 1) await keep('cover', await renderPage(page, 700));
      if (length < 20 && boxes.length) {
        const key = n === 1 ? 'cover' : await keep(`p${n}`, await renderPage(page, 1100));
        raw.push([{ page: n, x: 0, right: width, y: 0, size: 0, runs: [], image: key }]);
      } else if (boxes.length) {
        const canvas = await renderPage(page, 1400);
        const k = canvas.width / width;
        for (const [i, b] of boxes.entries()) {
          const crop = document.createElement('canvas');
          const x = Math.max(0, Math.floor(b.x * k));
          const y = Math.max(0, Math.floor(b.y * k));
          crop.width = Math.min(canvas.width - x, Math.ceil(b.w * k));
          crop.height = Math.min(canvas.height - y, Math.ceil(b.h * k));
          if (crop.width < 8 || crop.height < 8) continue;
          crop.getContext('2d')!.drawImage(canvas, -x, -y);
          const image: PdfLine = { page: n, x: b.x, right: b.x + b.w, y: b.y + b.h, size: 0, runs: [], image: await keep(`p${n}-${i}`, crop) };
          // Подписи и текст внутри рисунка уже видны на картинке, но из текста их не убираем: ничего не теряем.
          const at = lines.findIndex((l) => l.y > b.y + b.h * 0.5);
          lines.splice(at < 0 ? lines.length : at, 0, image);
        }
        raw.push(lines);
      } else raw.push(lines);
      page.cleanup();
      onPage?.(n, pdf.numPages);
    }
    if (chars < pdf.numPages * 10) throw new ImportError('В этом PDF только картинки страниц, без текста. Распознавание сканов пока не сделано.');

    const info = (await pdf.getMetadata().catch(() => undefined))?.info as { Title?: string; Author?: string; Language?: string } | undefined;
    const drafts = toBlocks(dropRunningHeads(raw, heights));
    const sample = drafts.slice(0, 400).map((d) => d.text).join(' ');
    const language = (sample.match(/[а-яё]/gi)?.length ?? 0) > (sample.match(/[a-z]/gi)?.length ?? 0) ? 'ru' : (info?.Language ?? 'en').slice(0, 2).toLowerCase();

    const outline = await readOutline(pdf, heights);
    const before = (d: Draft, c: Cut) => d.page < c.page || (d.page === c.page && d.y < c.y - 2);
    const locate = (c: Cut) => { const i = drafts.findIndex((d) => !before(d, c)); return i < 0 ? drafts.length - 1 : i; };
    const starts = new Map<number, string>();
    if (outline.length) for (const c of outline) { const i = locate(c); if (!starts.has(i)) starts.set(i, c.title); }
    else drafts.forEach((d, i) => { if (d.type === 'h1' && drafts[i - 1]?.type !== 'h1') starts.set(i, d.text); });

    const chapters: Chapter[] = [];
    const placed: { chapter: number; blockId: string }[] = [];
    let blocks: Block[] = [];
    let title = '';
    let size = 0;
    const close = () => {
      if (!blocks.length) return;
      const index = chapters.length;
      chapters.push({ bookId, index, id: `c${index}`, title, blocks, chars: blocks.reduce((s, b) => s + b.text.length, 0) });
      blocks = [];
      size = 0;
    };
    drafts.forEach((d, i) => {
      const start = starts.get(i);
      // Мелкие разделы (титул, посвящение) не отрываем друг от друга: меньше пустых страниц.
      if ((start !== undefined && (size > 600 || blocks.some((b) => b.type === 'img'))) || size > 90_000) close();
      if (start !== undefined) title = start;
      const id = `p${d.page}.b${i}`;
      const block = d.image ? { id, type: 'img' as const, text: '', marks: [], sentences: [], asset: d.image } : makeBlock(id, d.type, d.text, d.marks, language);
      block.page = d.page;
      blocks.push(block);
      size += d.text.length;
      placed.push({ chapter: chapters.length, blockId: id });
    });
    close();

    const toc: TocEntry[] = outline.map((c) => ({ title: c.title, depth: c.depth, ...placed[locate(c)]! }));
    return {
      book: {
        id: bookId, checksum, extractorVersion: EXTRACTOR_VERSION,
        title: info?.Title?.trim() || fileName.replace(/(\.pdf)+$/i, '').replace(/_/g, ' '),
        author: info?.Author?.trim() ?? '', language, format: 'pdf', fileName, addedAt: Date.now(),
        chapterCount: chapters.length, offsets: chapterOffsets(chapters),
        toc: toc.length ? toc : fallbackToc(chapters), coverAsset: 'cover',
      },
      chapters, assets, original: data,
    };
  } finally {
    await pdf.loadingTask.destroy();
  }
}
