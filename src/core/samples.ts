import franklin from '../assets/franklin.epub?url';
import meditations from '../assets/meditations.epub?url';
import sherlock from '../assets/sherlock.epub?url';
import walden from '../assets/walden.epub?url';
import { getSetting, saveBook, setSetting } from './db';
import { importEpub } from './epub';

// Общественное достояние, издания Standard Ebooks (CC0).
const SAMPLES: [string, string][] = [['walden', walden], ['meditations', meditations], ['franklin', franklin], ['sherlock', sherlock]];

let running: Promise<void> | undefined;
/** При первом запуске ставит на полку четыре книги. Удалённые больше не возвращаются. */
export function addSamples(onEach: () => void): Promise<void> {
  running ??= (async () => {
    const done = new Set(await getSetting<string[]>('samples'));
    for (const [i, [name, url]] of SAMPLES.entries()) {
      if (done.has(name)) continue;
      const b = await importEpub(await (await fetch(url)).arrayBuffer(), `${name}.epub`);
      b.book.sample = true;
      b.book.addedAt = Date.now() - 1000 * (i + 1);
      await saveBook(b);
      done.add(name);
      await setSetting('samples', [...done]);
      onEach();
    }
  })().finally(() => { running = undefined; });
  return running;
}
