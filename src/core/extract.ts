import type { Block, BlockType, Mark, MarkKind } from './model';
import { makeBlock } from './text';

const SKIP = new Set(['script', 'style', 'head', 'template', 'noscript', 'iframe', 'object', 'embed', 'audio', 'video', 'form', 'button', 'input']);
const BLOCKS: Record<string, BlockType> = {
  h1: 'h1', h2: 'h2', h3: 'h3', h4: 'h4', h5: 'h4', h6: 'h4',
  p: 'p', li: 'li', dt: 'p', dd: 'quote', pre: 'pre', tr: 'row', figcaption: 'p', caption: 'p',
};
const CONTAINERS = new Set(['div', 'section', 'article', 'main', 'aside', 'header', 'footer', 'nav', 'figure', 'ul', 'ol', 'dl', 'table', 'thead', 'tbody', 'tfoot', 'blockquote', 'body', 'address', 'details', 'summary', 'hgroup', 'center']);
const INLINE: Record<string, MarkKind> = {
  em: 'em', i: 'em', cite: 'em', dfn: 'em', var: 'em', strong: 'strong', b: 'strong',
  sup: 'sup', sub: 'sub', code: 'code', kbd: 'code', samp: 'code', tt: 'code',
};

export interface Extracted {
  blocks: Block[];
  /** id элемента исходного документа → id блока, для оглавления и сносок. */
  ids: Map<string, string>;
}

/**
 * Превращает документ главы в список блоков. Берём только текст и картинки,
 * поэтому скрипты, стили и обработчики книги в приложение не попадают вовсе.
 */
export function extractBlocks(
  body: Element,
  chapterId: string,
  lang: string,
  resolveImage: (src: string) => string | undefined,
  resolveLink: (href: string) => string | undefined,
): Extracted {
  const blocks: Block[] = [];
  const ids = new Map<string, string>();
  let pendingIds: string[] = [];
  let text = '';
  let marks: Mark[] = [];
  let type: BlockType = 'p';
  let pre = false;

  const nextId = () => `${chapterId}.b${blocks.length}`;
  const settleIds = (id: string) => {
    for (const p of pendingIds) if (!ids.has(p)) ids.set(p, id);
    pendingIds = [];
  };

  const flush = () => {
    const end = pre ? text.replace(/\s+$/, '').length : text.trimEnd().length;
    const clean = text.slice(0, end);
    const kept = marks
      .map((m) => ({ ...m, end: Math.min(m.end, end) }))
      .filter((m) => m.end > m.start)
      .sort((a, b) => a.start - b.start || b.end - a.end);
    text = '';
    marks = [];
    if (!clean) return;
    const id = nextId();
    settleIds(id);
    blocks.push(makeBlock(id, type, clean, kept, lang));
  };

  const append = (raw: string) => {
    if (pre) {
      text += raw.replace(/\r\n?/g, '\n');
      return;
    }
    let s = raw.replace(/[ \t\r\n\f]+/g, ' ');
    if (s.startsWith(' ') && (text === '' || /[ \n\t]$/.test(text))) s = s.slice(1);
    text += s;
  };

  const image = (src: string | null, alt: string) => {
    const asset = src ? resolveImage(src) : undefined;
    if (!asset) {
      if (alt) append(alt);
      return;
    }
    const keep = type;
    flush();
    type = keep;
    const id = nextId();
    settleIds(id);
    blocks.push({ id, type: 'img', text: '', marks: [], sentences: [], asset, alt });
  };

  const walk = (node: Node, ctx: BlockType) => {
    if (node.nodeType === 3 || node.nodeType === 4) {
      append(node.nodeValue ?? '');
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const tag = el.localName.toLowerCase();
    if (SKIP.has(tag)) return;
    const elId = el.getAttribute('id');

    if (tag === 'br') {
      text = text.replace(/ $/, '') + '\n';
      return;
    }
    if (tag === 'img') return image(el.getAttribute('src'), el.getAttribute('alt') ?? '');
    if (tag === 'svg') {
      const img = el.getElementsByTagNameNS('*', 'image')[0];
      if (img) image(img.getAttribute('href') ?? img.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ?? img.getAttribute('xlink:href'), '');
      return;
    }
    if (tag === 'math') {
      // Формулы пока показываем строкой текста: некрасиво, но ничего не пропадает.
      const semantic = Array.from(el.getElementsByTagNameNS('*', 'semantics'))[0]?.firstElementChild ?? el;
      append(el.getAttribute('alttext') ?? (semantic.textContent ?? '').replace(/\s+/g, ''));
      return;
    }
    if (tag === 'hr') {
      flush();
      if (elId) pendingIds.push(elId);
      const id = nextId();
      settleIds(id);
      blocks.push({ id, type: 'hr', text: '', marks: [], sentences: [] });
      return;
    }

    const own = BLOCKS[tag];
    if (own || CONTAINERS.has(tag)) {
      flush();
      if (elId) pendingIds.push(elId);
      // Абзацы внутри цитаты и списка сохраняют их вид.
      const inner: BlockType = tag === 'blockquote' ? 'quote' : own ? (own === 'p' && ctx !== 'p' ? ctx : own) : ctx;
      const keepPre = pre;
      type = inner;
      if (tag === 'pre') pre = true;
      for (const child of Array.from(el.childNodes)) {
        const name = child.nodeType === 1 ? (child as Element).localName.toLowerCase() : '';
        if ((name === 'td' || name === 'th') && text) text = text.trimEnd() + '\t';
        walk(child, inner);
      }
      flush();
      pre = keepPre;
      type = ctx;
      return;
    }

    if (elId) pendingIds.push(elId);
    const start = text.length;
    const before = blocks.length;
    for (const child of Array.from(el.childNodes)) walk(child, ctx);
    if (blocks.length !== before || text.length <= start) return;
    const kind = INLINE[tag];
    if (kind) marks.push({ start, end: text.length, kind });
    if (tag === 'a') {
      const href = resolveLink(el.getAttribute('href') ?? '');
      if (href) marks.push({ start, end: text.length, kind: 'link', href });
    }
  };

  walk(body, 'p');
  flush();
  const last = blocks[blocks.length - 1];
  if (last) settleIds(last.id);
  return { blocks, ids };
}
