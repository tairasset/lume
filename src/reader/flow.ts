import type { Block, Mark } from '../core/model';
import { fastRanges } from '../core/text';
import type { Atom, Page } from './paginate';

export interface FlowOptions {
  fast: boolean;
  strength: number;
  assetUrl: (key: string) => string | undefined;
}

const TAG: Record<Block['type'], string> = {
  h1: 'h1', h2: 'h2', h3: 'h3', h4: 'h4', p: 'p', quote: 'blockquote', li: 'p', pre: 'pre', row: 'p', img: 'figure', hr: 'hr',
};
const MARK_TAG: Record<Mark['kind'], string> = { em: 'em', strong: 'strong', sup: 'sup', sub: 'sub', code: 'code', link: 'a' };

/** Рисует блок. Текст режется только на соседние узлы, ни один символ не добавляется и не убирается. */
export function renderBlock(block: Block, o: FlowOptions): HTMLElement {
  const el = document.createElement(TAG[block.type]);
  el.className = `b b-${block.type}`;
  el.dataset.id = block.id;
  if (block.dir) el.dir = block.dir;
  if (block.type === 'img') {
    const url = block.asset && o.assetUrl(block.asset);
    if (url) {
      const img = document.createElement('img');
      img.src = url;
      img.alt = block.alt ?? '';
      img.draggable = false;
      el.append(img);
    }
    return el;
  }
  const fast = o.fast && block.type !== 'pre' ? fastRanges(block.text, o.strength) : [];
  const cuts = new Set([0, block.text.length]);
  for (const m of block.marks) cuts.add(m.start).add(m.end);
  for (const [a, b] of fast) cuts.add(a).add(b);
  const points = [...cuts].sort((a, b) => a - b);

  let parent: Element = el;
  let openKey = '';
  let f = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    const start = points[i]!;
    const end = points[i + 1]!;
    const active = block.marks.filter((m) => m.start <= start && m.end >= end);
    const key = active.map((m) => `${m.kind}:${m.start}`).join();
    if (key !== openKey) {
      parent = el;
      for (const m of active) {
        const tag = document.createElement(MARK_TAG[m.kind]);
        if (m.href) tag.dataset.href = m.href;
        parent.append(tag);
        parent = tag;
      }
      openKey = key;
    }
    while (f < fast.length && fast[f]![1] <= start) f++;
    const piece = document.createTextNode(block.text.slice(start, end));
    if (fast[f] && fast[f]![0] <= start && fast[f]![1] >= end) {
      const b = document.createElement('b');
      b.className = 'f';
      b.append(piece);
      parent.append(b);
    } else parent.append(piece);
  }
  return el;
}

export async function renderFlow(host: HTMLElement, blocks: Block[], o: FlowOptions): Promise<void> {
  const frag = document.createDocumentFragment();
  for (const b of blocks) frag.append(renderBlock(b, o));
  host.replaceChildren(frag);
  // Размеры картинок должны быть известны до разбивки, иначе страницы съедут.
  await Promise.all(Array.from(host.querySelectorAll('img'), (img) => img.decode().catch(() => undefined)));
}

function textNodes(el: Element): Text[] {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const out: Text[] = [];
  while (walker.nextNode()) out.push(walker.currentNode as Text);
  return out;
}

interface Line { center: number; top: number; bottom: number; height: number }

/** Строки блока по реальным прямоугольникам браузера, координаты относительно верха главы. */
function linesOf(el: Element, origin: number): Line[] {
  const range = document.createRange();
  const rects: DOMRect[] = [];
  for (const n of textNodes(el)) {
    range.selectNodeContents(n);
    for (const r of range.getClientRects()) if (r.height > 0) rects.push(r);
  }
  rects.sort((a, b) => a.top + a.height / 2 - (b.top + b.height / 2));
  const lines: Line[] = [];
  for (const r of rects) {
    const top = r.top - origin;
    const bottom = r.bottom - origin;
    const line = lines[lines.length - 1];
    const overlap = line ? Math.min(line.bottom, bottom) - Math.max(line.top, top) : 0;
    if (line && overlap > 0.5 * Math.min(line.height, r.height)) {
      // Опорный прямоугольник строки — самый высокий: сноски и индексы его не сдвигают.
      if (r.height > line.height) Object.assign(line, { center: (top + bottom) / 2, top, bottom, height: r.height });
    } else lines.push({ center: (top + bottom) / 2, top, bottom, height: r.height });
  }
  return lines;
}

export function measure(flow: HTMLElement): Atom[] {
  const origin = flow.getBoundingClientRect().top;
  const atoms: Atom[] = [];
  Array.from(flow.children).forEach((el, block) => {
    const box = el.getBoundingClientRect();
    const boxTop = box.top - origin;
    const boxBottom = box.bottom - origin;
    const lines = linesOf(el, origin);
    if (!lines.length) {
      if (box.height > 0) atoms.push({ top: boxTop, bottom: boxBottom, block, line: 0, lines: 1, heading: false });
      return;
    }
    const heading = /^H[1-4]$/.test(el.tagName);
    lines.forEach((l, i) => {
      const prev = lines[i - 1];
      const next = lines[i + 1];
      atoms.push({
        top: prev ? (prev.center + l.center) / 2 : Math.min(boxTop, l.top),
        bottom: next ? (l.center + next.center) / 2 : Math.max(boxBottom, l.bottom),
        block, line: i, lines: lines.length, heading,
      });
    });
  });
  return atoms;
}

/** Узел и смещение DOM для позиции в каноническом тексте блока. */
export function locate(el: Element, offset: number): { node: Text; offset: number } | undefined {
  let left = offset;
  let last: Text | undefined;
  for (const n of textNodes(el)) {
    if (left < n.length) return { node: n, offset: left };
    left -= n.length;
    last = n;
  }
  return last && { node: last, offset: last.length };
}

/** На переносе у символа два прямоугольника: сам знак и пустой в начале новой строки. Нужен первый. */
function glyphRect(range: Range): DOMRect | undefined {
  let best: DOMRect | undefined;
  for (const r of range.getClientRects()) if (r.height > 0 && (!best || r.width > best.width)) best = r;
  return best;
}

function charCenter(el: Element, offset: number, origin: number): number | undefined {
  const at = locate(el, offset);
  if (!at) return undefined;
  const range = document.createRange();
  range.setStart(at.node, at.offset);
  range.setEnd(at.node, Math.min(at.node.length, at.offset + 1));
  const r = glyphRect(range);
  return r && r.top + r.height / 2 - origin;
}

/** Высота, на которой стоит символ с данным смещением. */
export function yOf(flow: HTMLElement, el: Element, offset: number): number {
  const origin = flow.getBoundingClientRect().top;
  // Пробел на переносе строки не рисуется: его место там, где следующий видимый символ.
  const length = el.textContent?.length ?? 0;
  for (let i = offset; i < length; i++) {
    const c = charCenter(el, i, origin);
    if (c !== undefined) return c;
  }
  return el.getBoundingClientRect()[offset ? 'bottom' : 'top'] - origin;
}

/** Первый символ блока, стоящий не выше y: двоичный поиск, смещения растут вместе с высотой. */
export function offsetAt(flow: HTMLElement, el: Element, length: number, y: number): number {
  const origin = flow.getBoundingClientRect().top;
  let lo = 0;
  let hi = length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    let probe = mid;
    let c = charCenter(el, probe, origin);
    while (c === undefined && probe < hi - 1) c = charCenter(el, ++probe, origin);
    if (c === undefined || c >= y) hi = mid;
    else lo = probe + 1;
  }
  while (lo < length && charCenter(el, lo, origin) === undefined) lo++;
  return lo >= length ? 0 : lo;
}

export interface CheckResult {
  chars: number;
  /** Символы, не попавшие целиком ни на одну страницу. */
  missing: number;
  /** Символы, видимые на двух страницах. */
  repeated: number;
  /** Блоки, где показанный текст отличается от канонического. */
  altered: number;
  samples: string[];
}

/**
 * Проверка на пропуски: сверяет показанный текст с каноническим и для каждого видимого
 * символа считает, на скольких страницах он стоит. Должно быть ровно на одной.
 */
export function verify(flow: HTMLElement, blocks: Block[], pages: Page[]): CheckResult {
  const result: CheckResult = { chars: 0, missing: 0, repeated: 0, altered: 0, samples: [] };
  const origin = flow.getBoundingClientRect().top;
  const range = document.createRange();
  let from = 0;
  blocks.forEach((block, i) => {
    const el = flow.children[i];
    if (!el || (el.textContent ?? '') !== block.text) {
      result.altered++;
      result.samples.push(block.text.slice(0, 60));
      return;
    }
    for (const node of textNodes(el)) {
      for (let c = 0; c < node.length; c++) {
        if (/\s/.test(node.data[c]!)) continue;
        range.setStart(node, c);
        range.setEnd(node, c + 1);
        const r = glyphRect(range);
        if (!r) continue;
        result.chars++;
        // Сердцевина знака: сама рамка включает межстрочный запас шрифта.
        const top = r.top - origin + r.height * 0.25;
        const bottom = r.bottom - origin - r.height * 0.25;
        while (from > 0 && pages[from]!.top > top) from--;
        while (from < pages.length - 1 && pages[from]!.bottom <= top) from++;
        let seen = 0;
        for (let p = Math.max(0, from - 1); p <= Math.min(pages.length - 1, from + 1); p++) {
          if (pages[p]!.top <= top + 0.5 && pages[p]!.bottom >= bottom - 0.5) seen++;
        }
        if (seen === 1) continue;
        if (seen) result.repeated++;
        else result.missing++;
        if (result.samples.length < 5) result.samples.push(node.data.slice(Math.max(0, c - 20), c + 20));
      }
    }
  });
  return result;
}

/** Место DOM → позиция в каноническом тексте. */
export function spotOf(node: Node, offset: number): { blockId: string; offset: number } | undefined {
  const el = (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>('.flow [data-id]');
  if (!el) return undefined;
  const r = document.createRange();
  r.setStart(el, 0);
  r.setEnd(node, offset);
  return { blockId: el.dataset.id!, offset: r.toString().length };
}

/** Слово под пальцем или курсором; промах мимо букв не считается. */
export function hitAt(x: number, y: number): { blockId: string; offset: number } | undefined {
  const doc = document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null };
  const p = doc.caretPositionFromPoint?.(x, y);
  const r = p ? undefined : doc.caretRangeFromPoint?.(x, y);
  const node = p?.offsetNode ?? r?.startContainer;
  const at = p?.offset ?? r?.startOffset ?? 0;
  if (!(node instanceof Text)) return undefined;
  const range = document.createRange();
  for (const i of [at, at - 1]) {
    if (i < 0 || i >= node.length) continue;
    range.setStart(node, i);
    range.setEnd(node, i + 1);
    const g = glyphRect(range);
    if (g && x >= g.left - 2 && x <= g.right + 2 && y >= g.top && y <= g.bottom) return spotOf(node, i);
  }
  return undefined;
}

/** Диапазон DOM для куска канонического текста внутри одной копии главы. */
export function rangeOf(flow: Element, start: { blockId: string; offset: number }, end: { blockId: string; offset: number }): Range | undefined {
  const find = (id: string) => flow.querySelector(`[data-id="${CSS.escape(id)}"]`);
  const a = find(start.blockId);
  const b = find(end.blockId);
  const from = a && locate(a, start.offset);
  const to = b && locate(b, end.offset);
  if (!from || !to) return undefined;
  const r = document.createRange();
  r.setStart(from.node, from.offset);
  r.setEnd(to.node, to.offset);
  return r;
}
