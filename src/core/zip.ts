import { unzipSync, type UnzipFileInfo } from 'fflate';
import { ImportError } from './model';

const MAX_FILES = 20_000;
const MAX_ENTRY = 200 * 1024 * 1024;
const MAX_TOTAL = 1024 * 1024 * 1024;

/** Распаковка с лимитами: битый или вредоносный архив не должен съесть память. */
export function safeUnzip(data: ArrayBuffer, wanted: (name: string) => boolean = () => true): Map<string, Uint8Array> {
  let files = 0;
  let total = 0;
  const filter = (f: UnzipFileInfo) => {
    if (f.name.endsWith('/') || !wanted(f.name)) return false;
    if (++files > MAX_FILES) throw new ImportError('В архиве слишком много файлов.');
    if (f.originalSize > MAX_ENTRY) throw new ImportError(`Файл ${f.name} внутри архива слишком большой.`);
    total += f.originalSize;
    if (total > MAX_TOTAL) throw new ImportError('Архив после распаковки слишком большой.');
    return true;
  };
  try {
    return new Map(Object.entries(unzipSync(new Uint8Array(data), { filter })));
  } catch (e) {
    if (e instanceof ImportError) throw e;
    throw new ImportError('Файл повреждён: его не удалось распаковать.');
  }
}
