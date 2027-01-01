// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { strToU8, zipSync } from 'fflate';
import { beforeEach, describe, expect, it } from 'vitest';
import { exportBackup, restoreBackup } from '../src/core/backup';
import { db, deleteBook, saveBook } from '../src/core/db';
import { importEpub, resolvePath, splitLong } from '../src/core/epub';
import { fastRanges, makeBlock, splitSentences } from '../src/core/text';
import { importTxt } from '../src/core/txt';
import { paginate, pageAt, type Atom } from '../src/reader/paginate';

const buf = (u: Uint8Array) => u.slice().buffer as ArrayBuffer;
// В jsdom у Blob нет arrayBuffer().
const readBlob = (b: Blob) => new Promise<ArrayBuffer>((ok) => {
  const r = new FileReader();
  r.onload = () => ok(r.result as ArrayBuffer);
  r.readAsArrayBuffer(b);
});
const html = (body: string) => `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>x</title></head><body>${body}</body></html>`;

function epub(extra: Record<string, string> = {}, ch1 = '<h1 id="t">One</h1><p>Don’t <em>give</em> up<script>alert(1)</script>. Mr. Smith ran.<a href="c2.xhtml#n1">1</a></p>') {
  const files: Record<string, string> = {
    'META-INF/container.xml': '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>',
    'OPS/book.opf': `<package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>Test</dc:title><dc:creator>Ann</dc:creator><dc:language>en</dc:language></metadata>
      <manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="a" href="c%201.xhtml" media-type="application/xhtml+xml"/><item id="b" href="c2.xhtml" media-type="application/xhtml+xml"/></manifest>
      <spine><itemref idref="a"/><itemref idref="b"/></spine></package>`,
    'OPS/nav.xhtml': html('<nav epub:type="toc"><ol><li><a href="c%201.xhtml">First</a></li><li><a href="c2.xhtml#n1">Note</a></li></ol></nav>'),
    'OPS/c 1.xhtml': html(ch1),
    'OPS/c2.xhtml': html('<div>Loose text<p id="n1">A note.</p>tail</div>'),
    ...extra,
  };
  return buf(zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)]))));
}

describe('извлечение EPUB', () => {
  it('сохраняет весь текст, разметку и ссылки, выбрасывает скрипты', async () => {
    const { book, chapters } = await importEpub(epub(), 'x.epub');
    expect(book).toMatchObject({ title: 'Test', author: 'Ann', chapterCount: 2 });
    const [, p] = chapters[0]!.blocks;
    expect(p!.text).toBe('Don’t give up. Mr. Smith ran.1');
    expect(p!.marks).toEqual([{ start: 6, end: 10, kind: 'em' }, { start: 29, end: 30, kind: 'link', href: '#1/c1.b1' }]);
    expect(chapters[1]!.blocks.map((b) => b.text)).toEqual(['Loose text', 'A note.', 'tail']);
    expect(book.toc).toEqual([{ title: 'First', depth: 0, chapter: 0 }, { title: 'Note', depth: 0, chapter: 1, blockId: 'c1.b1' }]);
  });
  it('даёт те же ID при повторном импорте', async () => {
    const [a, b] = await Promise.all([importEpub(epub(), 'a.epub'), importEpub(epub(), 'b.epub')]);
    expect(a.chapters).toEqual(b.chapters);
  });
  it('читает битый XHTML без потери текста', async () => {
    const { chapters } = await importEpub(epub({}, '<p>One & two<br>three<p>four'), 'x.epub');
    expect(chapters[0]!.blocks.map((b) => b.text)).toEqual(['One & two\nthree', 'four']);
  });
  it('отказывает DRM и мусору понятной ошибкой', async () => {
    const drm = '<encryption xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:CipherReference URI="OPS/c2.xhtml"/></encryption>';
    await expect(importEpub(epub({ 'META-INF/encryption.xml': drm }), 'x')).rejects.toThrow('DRM');
    await expect(importEpub(buf(strToU8('PK garbage')), 'x')).rejects.toThrow('повреждён');
  });
  it('разрешает пути и режет длинные файлы без потерь', () => {
    expect(resolvePath('OPS/text/a.xhtml', '../img/b%20c.png#x')).toBe('OPS/img/b c.png');
    const blocks = Array.from({ length: 50 }, (_, i) => makeBlock(`c0.b${i}`, i % 10 ? 'p' : 'h2', 'x'.repeat(6000), [], 'en'));
    const parts = splitLong(blocks);
    expect(parts.length).toBeGreaterThan(2);
    expect(parts.flat()).toEqual(blocks);
  });
});

describe('текст', () => {
  it('предложения покрывают текст целиком', () => {
    const t = 'Mr. Smith gave up. Did he? Yes, e.g. on Monday.  The end';
    const s = splitSentences(t, 'en');
    expect(s.map(([a, b]) => t.slice(a, b)).join('')).toBe(t);
    expect(t.slice(...s[0]!)).toBe('Mr. Smith gave up. ');
  });
  it('Fast Serif выделяет начала слов и пропускает арабский', () => {
    const t = 'Reading a книга كتاب';
    expect(fastRanges(t, 0.4).map(([a, b]) => t.slice(a, b))).toEqual(['Rea', 'a', 'кн']);
  });
  it('TXT: кодировки и главы', async () => {
    const cp1251 = new Uint8Array([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]);
    expect((await importTxt(buf(cp1251), 'a.txt')).chapters[0]!.blocks[0]!.text).toBe('Привет');
    const r = await importTxt(buf(strToU8('Chapter I\n\nOne line\nwrapped.\n\nChapter II\n\nTwo.')), 'a.txt');
    expect(r.chapters.map((c) => c.blocks.map((b) => b.text))).toEqual([['Chapter I', 'One line wrapped.'], ['Chapter II', 'Two.']]);
  });
});

describe('разбивка на страницы', () => {
  it('на случайных главах каждая строка стоит ровно на одной странице', () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 500; round++) {
      const atoms: Atom[] = [];
      let y = 0;
      for (let block = 0; block < 30; block++) {
        const lines = 1 + rnd(12);
        const h = 18 + rnd(20) + (rnd(20) === 0 ? 900 : 0);
        for (let line = 0; line < lines; line++) atoms.push({ top: y, bottom: (y += h), block, line, lines, heading: lines < 3 && rnd(3) === 0 });
        y += rnd(30);
      }
      const height = 200 + rnd(700);
      const pages = paginate(atoms, height, () => rnd(4) === 0);
      for (const p of pages) expect(p.bottom - p.top).toBeLessThanOrEqual(height + 1e-6);
      for (const a of atoms) {
        const on = pages.filter((p) => p.top < a.bottom - 0.5 && p.bottom > a.top + 0.5);
        if (a.bottom - a.top <= height) expect(on).toHaveLength(1);
        else expect(on.reduce((n, p) => n + Math.min(p.bottom, a.bottom) - Math.max(p.top, a.top), 0)).toBeCloseTo(a.bottom - a.top);
      }
      expect(pageAt(pages, pages.at(-1)!.top)).toBe(pages.length - 1);
    }
  });
  it('не оставляет заголовок внизу страницы', () => {
    const atom = (i: number, heading: boolean): Atom => ({ top: i * 20, bottom: i * 20 + 20, block: i, line: 0, lines: 1, heading });
    const pages = paginate([0, 1, 2, 3, 4, 5, 6].map((i) => atom(i, i === 4)), 100);
    expect(pages[0]!.bottom).toBe(80);
  });
});

describe('резервная копия', () => {
  beforeEach(async () => { await Promise.all(db.tables.map((t) => t.clear())); });
  it('восстанавливает книги и прогресс, не затирая более свежий', async () => {
    const b = await importEpub(epub(), 'x.epub');
    expect(await saveBook(b)).toBe('added');
    expect(await saveBook(b)).toBe('exists');
    const p = { bookId: b.book.id, chapter: 1, blockId: 'c1.b1', offset: 2, fraction: 0.5, deviceId: 'd', updatedAt: 10 };
    await db.progress.put(p);
    const note = { id: 'n', bookId: b.book.id, chapter: 0, start: { blockId: 'c0.b1', offset: 0 }, end: { blockId: 'c0.b1', offset: 5 }, quote: 'Don’t', text: 'мысль', kind: 'thought' as const, color: 'gold' as const, createdAt: 1, updatedAt: 1, voice: { data: buf(new Uint8Array([1, 2, 3])), mime: 'audio/webm', seconds: 1 } };
    await db.notes.put(note);
    const copy = await readBlob(await exportBackup());
    await deleteBook(b.book.id);
    expect(await db.chapters.count()).toBe(0);
    await db.notes.clear();
    expect(await restoreBackup(copy)).toEqual({ added: 1, existing: 0, progress: 1, notes: 1, words: 0 });
    expect(await db.progress.get(b.book.id)).toEqual(p);
    expect(await db.chapters.orderBy('[bookId+index]').toArray()).toEqual(b.chapters);
    expect(new Uint8Array((await db.notes.get('n'))!.voice!.data)).toEqual(new Uint8Array([1, 2, 3]));
    await db.progress.put({ ...p, chapter: 0, updatedAt: 20 });
    expect(await restoreBackup(copy)).toEqual({ added: 0, existing: 1, progress: 0, notes: 0, words: 0 });
    expect((await db.progress.get(b.book.id))!.chapter).toBe(0);
  });
  it('отклоняет чужой архив', async () => {
    await expect(restoreBackup(epub())).rejects.toThrow('не резервная копия');
  });
});

describe('вид приложения', () => {
  it('переводит прежний стиль в «Обложку», а выбранное читателем оставляет', async () => {
    const { restoreAppearance } = await import('../src/core/appearance');
    const old = (o: object) => restoreAppearance(o as Parameters<typeof restoreAppearance>[0]);
    expect(old({ look: 'work', theme: 'white', font: 'atkinson', size: 24 })).toMatchObject({ look: 'cover', theme: 'cover', font: 'source', size: 24 });
    expect(old({ look: 'work', theme: 'sepia', font: 'georgia' })).toMatchObject({ look: 'cover', theme: 'sepia', font: 'georgia' });
    expect(old({ look: 'room', theme: 'sepia' })).toMatchObject({ look: 'room', theme: 'sepia' });
  });
});
