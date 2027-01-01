import { EXTRACTOR_VERSION, ImportError, type Block, type Chapter, type ImportedBook } from './model';
import { chapterOffsets, fallbackToc } from './epub';
import { makeBlock, sha256 } from './text';

const HEADING = /^(?:(?:chapter|part|book|section|глава|часть|раздел)\s+(?:[\divxlc]+|[a-zа-яё]+)\b.{0,80}|prologue|epilogue|introduction|preface|пролог|эпилог|введение|предисловие)[.:]?$/iu;
const MAX_BLOCKS = 400;

export function decodeText(data: ArrayBuffer): string {
  const b = new Uint8Array(data);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    // Старые русские файлы почти всегда в windows-1251.
    return new TextDecoder('windows-1251').decode(b);
  }
}

export async function importTxt(data: ArrayBuffer, fileName: string): Promise<ImportedBook> {
  const source = decodeText(data).replace(/\r\n?/g, '\n').replace(/\0/g, '');
  if (!source.trim()) throw new ImportError('Файл пустой.');
  const checksum = await sha256(data);
  const bookId = checksum.slice(0, 32);
  const letters = source.slice(0, 5000);
  const language = (letters.match(/[а-яё]/gi)?.length ?? 0) > (letters.match(/[a-z]/gi)?.length ?? 0) ? 'ru' : 'en';

  // Если пустых строк почти нет, абзац — это строка; иначе строки внутри абзаца склеиваем.
  const lines = source.split('\n');
  const blank = lines.filter((l) => !l.trim()).length;
  const paragraphs = (blank > lines.length * 0.05 ? source.split(/\n[ \t]*\n+/) : lines)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const chapters: Chapter[] = [];
  let blocks: Block[] = [];
  let title = '';
  const close = () => {
    if (!blocks.length) return;
    const index = chapters.length;
    chapters.push({ bookId, index, id: `c${index}`, title, blocks, chars: blocks.reduce((n, b) => n + b.text.length, 0) });
    blocks = [];
  };
  for (const p of paragraphs) {
    const heading = HEADING.test(p);
    if (heading || blocks.length >= MAX_BLOCKS) {
      close();
      if (heading) title = p;
    }
    blocks.push(makeBlock(`c${chapters.length}.b${blocks.length}`, heading ? 'h2' : 'p', p, [], language));
  }
  close();

  return {
    book: {
      id: bookId, checksum, extractorVersion: EXTRACTOR_VERSION,
      title: fileName.replace(/\.txt$/i, ''), author: '', language, format: 'txt', fileName,
      addedAt: Date.now(), chapterCount: chapters.length, offsets: chapterOffsets(chapters), toc: fallbackToc(chapters),
    },
    chapters, assets: [], original: data,
  };
}
