import { importEpub } from './epub';
import { importTxt } from './txt';
import { ImportError, type ImportedBook } from './model';

export async function importFile(file: File, onPage?: (done: number, total: number) => void): Promise<ImportedBook> {
  const data = await file.arrayBuffer();
  const head = new Uint8Array(data, 0, Math.min(4, data.byteLength));
  const zip = head[0] === 0x50 && head[1] === 0x4b;
  if (zip) return importEpub(data, file.name);
  if (/\.txt$/i.test(file.name)) return importTxt(data, file.name);
  if (head[0] === 0x25 && head[1] === 0x50) {
    const { importPdf } = await import('./pdf');
    return importPdf(data, file.name, onPage);
  }
  throw new ImportError('Lume открывает книги EPUB, PDF и TXT.');
}
