// @vitest-environment jsdom
// Сверка импорта с исходными файлами: BOOKS="a.epub;b.epub" npx vitest run tests/corpus.test.ts
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { expect, it } from 'vitest';
import { importEpub } from '../src/core/epub';

const books = (process.env.BOOKS ?? '').split(';').filter(Boolean);

if (!books.length) it.skip('книги не указаны в BOOKS', () => {});
else it.each(books)('%s: ни одна буква не потеряна при импорте', async (path) => {
  const bytes = readFileSync(path);
  const { chapters } = await importEpub(new Uint8Array(bytes).buffer, basename(path));
  const squeeze = (s: string) => s.replace(/\s/g, '');
  const got = squeeze(chapters.flatMap((c) => c.blocks.map((b) => b.text)).join(''));
  // Независимый путь: сырой текст документов в порядке spine, без блоков и разметки.
  const files = unzipSync(new Uint8Array(bytes));
  const opfPath = /full-path="([^"]+)"/.exec(strFromU8(files['META-INF/container.xml']!))![1]!;
  const opf = new DOMParser().parseFromString(strFromU8(files[opfPath]!), 'application/xml');
  const dir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
  let want = '';
  for (const ref of Array.from(opf.getElementsByTagNameNS('*', 'itemref'))) {
    const item = Array.from(opf.getElementsByTagNameNS('*', 'item')).find((i) => i.getAttribute('id') === ref.getAttribute('idref'))!;
    const doc = new DOMParser().parseFromString(strFromU8(files[dir + decodeURIComponent(item.getAttribute('href')!)]!), 'application/xhtml+xml');
    const body = doc.getElementsByTagNameNS('*', 'body')[0];
    if (!body) continue;
    for (const m of Array.from(body.getElementsByTagNameNS('*', 'math'))) {
      if (m.getAttribute('alttext')) m.textContent = m.getAttribute('alttext');
      else for (const a of Array.from(m.getElementsByTagNameNS('*', 'semantics'))) while (a.children.length > 1) a.lastElementChild!.remove();
    }
    for (const t of ['script', 'style']) for (const e of Array.from(body.getElementsByTagNameNS('*', t))) e.remove();
    want += squeeze(body.textContent ?? '');
  }
  if (got !== want) {
    let i = 0;
    while (got[i] === want[i]) i++;
    throw new Error(`знак ${i} (импорт ${got.length}, файл ${want.length}): «${got.slice(i - 20, i + 60)}» вместо «${want.slice(i - 20, i + 60)}»`);
  }
  expect(got.length).toBeGreaterThan(0);
}, 60_000);
