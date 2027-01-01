import { EXTRACTOR_VERSION, ImportError, type Asset, type Block, type Chapter, type ImportedBook, type TocEntry } from './model';
import { extractBlocks } from './extract';
import { sha256 } from './text';
import { safeUnzip } from './zip';

const IMAGE = /^image\/(jpeg|png|gif|webp|avif|svg\+xml)$/;

/** Путь внутри архива относительно файла base; фрагмент отбрасывается. */
export function resolvePath(base: string, href: string): string {
  let clean = href.split('#')[0]!.split('?')[0]!;
  try {
    clean = decodeURIComponent(clean);
  } catch { /* в имени может быть обычный знак % */ }
  if (!clean) return base;
  const parts = clean.startsWith('/') ? [] : base.split('/').slice(0, -1);
  for (const p of clean.split('/')) {
    if (p === '..') parts.pop();
    else if (p && p !== '.') parts.push(p);
  }
  return parts.join('/');
}

function decodeXml(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 200));
  const enc = /encoding=["']([\w-]+)["']/i.exec(head)?.[1] ?? 'utf-8';
  try {
    return new TextDecoder(enc).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

function parseDoc(source: string): Document {
  const doc = new DOMParser().parseFromString(source, 'application/xhtml+xml');
  // Невалидный XHTML встречается часто; HTML-парсер прощает ошибки и ничего не выбрасывает.
  if (doc.getElementsByTagName('parsererror').length) return new DOMParser().parseFromString(source, 'text/html');
  return doc;
}

const tags = (root: Document | Element, name: string) => Array.from(root.getElementsByTagNameNS('*', name));

export async function importEpub(data: ArrayBuffer, fileName: string): Promise<ImportedBook> {
  const files = safeUnzip(data, (n) => !/\.(mp3|m4a|m4b|mp4|ogg|wav|webm|ttf|otf|woff2?)$/i.test(n));
  const read = (path: string) => {
    const bytes = files.get(path);
    return bytes && decodeXml(bytes);
  };

  const container = read('META-INF/container.xml');
  const xml = (s: string) => new DOMParser().parseFromString(s, 'application/xml');
  const opfPath = container && tags(xml(container), 'rootfile')[0]?.getAttribute('full-path');
  const opfSource = opfPath && read(opfPath);
  if (!opfPath || !opfSource) throw new ImportError('Это не похоже на EPUB: внутри нет описания книги.');

  const encryption = read('META-INF/encryption.xml');
  if (encryption) {
    const encrypted = tags(xml(encryption), 'CipherReference').map((r) => r.getAttribute('URI') ?? '');
    if (encrypted.some((u) => /\.(x?html?|xml)$/i.test(u))) {
      throw new ImportError('Книга защищена DRM. Lume открывает только файлы без защиты.');
    }
  }

  const opf = xml(opfSource);
  const meta = (name: string) => tags(opf, name)[0]?.textContent?.trim() ?? '';
  const language = meta('language') || 'en';
  const checksum = await sha256(data);
  const bookId = checksum.slice(0, 32);

  const items = new Map(
    tags(opf, 'item').map((el) => [
      el.getAttribute('id') ?? '',
      {
        path: resolvePath(opfPath, el.getAttribute('href') ?? ''),
        mime: el.getAttribute('media-type') ?? '',
        props: (el.getAttribute('properties') ?? '').split(/\s+/),
      },
    ]),
  );
  const mimeByPath = new Map([...items.values()].map((i) => [i.path, i.mime]));

  const assets = new Map<string, Asset>();
  const useImage = (path: string): string | undefined => {
    if (assets.has(path)) return path;
    const bytes = files.get(path);
    const mime = mimeByPath.get(path) ?? '';
    if (!bytes || !IMAGE.test(mime)) return undefined;
    assets.set(path, { bookId, key: path, mime, data: bytes.slice().buffer });
    return path;
  };

  const spine = tags(opf, 'itemref')
    .map((r) => items.get(r.getAttribute('idref') ?? '')?.path)
    .filter((p): p is string => !!p && files.has(p));
  if (!spine.length) throw new ImportError('В книге нет текста для чтения.');

  // Сначала извлекаем все главы, потом разрешаем ссылки: им нужны якоря соседних глав.
  const byPath = new Map<string, { index: number; ids: Map<string, string> }>();
  const chapterOf = new Map<string, number>();
  const chapters: Chapter[] = [];
  for (const path of spine) {
    if (byPath.has(path)) continue;
    const doc = parseDoc(read(path)!);
    const root = doc.body ?? tags(doc, 'body')[0] ?? doc.documentElement;
    const { blocks, ids } = extractBlocks(
      root, `c${byPath.size}`, language,
      (src) => useImage(resolvePath(path, src)),
      (href) => {
        if (/^https?:/i.test(href)) return href;
        if (!href || /^[a-z][\w+.-]*:/i.test(href)) return undefined;
        return `epub:${resolvePath(path, href)}#${href.split('#')[1] ?? ''}`;
      },
    );
    if (!blocks.length) continue;
    byPath.set(path, { index: chapters.length, ids });
    for (const part of splitLong(blocks)) {
      const index = chapters.length;
      for (const b of part) chapterOf.set(b.id, index);
      chapters.push({ bookId, index, id: `c${index}`, title: '', blocks: part, chars: part.reduce((n, b) => n + b.text.length, 0) });
    }
  }
  if (!chapters.length) throw new ImportError('В книге нет текста для чтения.');

  const locate = (path: string, frag: string) => {
    const target = byPath.get(path);
    if (!target) return undefined;
    let id = frag;
    try {
      id = decodeURIComponent(frag);
    } catch { /* оставляем как есть */ }
    const blockId = target.ids.get(id);
    return { chapter: (blockId && chapterOf.get(blockId)) || target.index, blockId };
  };
  for (const c of chapters) {
    for (const b of c.blocks) {
      b.marks = b.marks.filter((m) => {
        if (!m.href?.startsWith('epub:')) return true;
        const raw = m.href.slice(5);
        const cut = raw.lastIndexOf('#');
        const to = locate(raw.slice(0, cut), raw.slice(cut + 1));
        if (!to) return false;
        m.href = `#${to.chapter}/${to.blockId ?? ''}`;
        return true;
      });
    }
  }

  const toc = readToc();
  for (const t of toc) {
    const c = chapters[t.chapter]!;
    if (!c.title) c.title = t.title;
  }
  for (const c of chapters) {
    if (!c.title) c.title = c.blocks.find((b) => /^h[1-3]$/.test(b.type))?.text.replace(/\s+/g, ' ') ?? '';
  }

  const coverId = tags(opf, 'meta').find((m) => m.getAttribute('name') === 'cover')?.getAttribute('content');
  const cover = [...items.values()].find((i) => i.props.includes('cover-image')) ?? (coverId ? items.get(coverId) : undefined);
  const coverAsset = cover && useImage(cover.path);

  return {
    book: {
      id: bookId, checksum, extractorVersion: EXTRACTOR_VERSION,
      title: meta('title') || fileName.replace(/\.epub$/i, ''),
      author: tags(opf, 'creator').map((c) => c.textContent?.trim()).filter(Boolean).join(', '),
      language, format: 'epub', fileName, addedAt: Date.now(),
      chapterCount: chapters.length, offsets: chapterOffsets(chapters),
      toc: toc.length ? toc : fallbackToc(chapters),
      ...(coverAsset ? { coverAsset } : {}),
    },
    chapters, assets: [...assets.values()], original: data,
  };

  function readToc(): TocEntry[] {
    const out: TocEntry[] = [];
    const add = (title: string, base: string, href: string, depth: number) => {
      const to = locate(resolvePath(base, href), href.split('#')[1] ?? '');
      const clean = title.replace(/\s+/g, ' ').trim();
      if (to && clean) out.push({ title: clean, depth, chapter: to.chapter, ...(to.blockId ? { blockId: to.blockId } : {}) });
    };
    const nav = [...items.values()].find((i) => i.props.includes('nav'));
    const navSource = nav && read(nav.path);
    if (nav && navSource) {
      const navs = tags(parseDoc(navSource), 'nav');
      const root = navs.find((n) => (n.getAttribute('epub:type') ?? n.getAttributeNS('http://www.idpf.org/2007/ops', 'type') ?? '').includes('toc')) ?? navs[0];
      const visit = (el: Element, depth: number) => {
        for (const child of Array.from(el.children)) {
          const tag = child.localName.toLowerCase();
          if (tag === 'a') add(child.textContent ?? '', nav.path, child.getAttribute('href') ?? '', depth);
          else visit(child, tag === 'ol' ? depth + 1 : depth);
        }
      };
      if (root) visit(root, -1);
    }
    if (!out.length) {
      const ncx = [...items.values()].find((i) => i.mime === 'application/x-dtbncx+xml');
      const source = ncx && read(ncx.path);
      if (ncx && source) {
        const visit = (el: Element, depth: number) => {
          for (const child of Array.from(el.children)) {
            if (child.localName !== 'navPoint') continue;
            const kids = Array.from(child.children);
            add(kids.find((k) => k.localName === 'navLabel')?.textContent ?? '', ncx.path, kids.find((k) => k.localName === 'content')?.getAttribute('src') ?? '', depth);
            visit(child, depth + 1);
          }
        };
        const map = tags(xml(source), 'navMap')[0];
        if (map) visit(map, 0);
      }
    }
    return out;
  }
}

/** Книга одним файлом режется на части, чтобы в памяти экрана не лежала целиком. ID блоков от этого не зависят. */
export function splitLong(blocks: Block[]): Block[][] {
  const parts: Block[][] = [];
  let part: Block[] = [];
  let chars = 0;
  for (const b of blocks) {
    const heading = /^h[1-3]$/.test(b.type);
    const afterHeading = /^h[1-4]$/.test(part[part.length - 1]?.type ?? '');
    if (part.length && ((heading && chars > 40_000) || (chars > 90_000 && !afterHeading))) {
      parts.push(part);
      part = [];
      chars = 0;
    }
    part.push(b);
    chars += b.text.length;
  }
  if (part.length) parts.push(part);
  return parts;
}

export function chapterOffsets(chapters: Chapter[]): number[] {
  const offsets = [0];
  for (const c of chapters) offsets.push(offsets[offsets.length - 1]! + c.chars);
  return offsets;
}

export function fallbackToc(chapters: Chapter[]): TocEntry[] {
  return chapters.map((c, i) => ({ title: c.title || `Часть ${i + 1}`, depth: 0, chapter: i }));
}
