import franklin from '../assets/franklin.epub?url';
import money from '../assets/money.epub?url';
import meditations from '../assets/meditations.epub?url';
import sherlock from '../assets/sherlock.epub?url';
import walden from '../assets/walden.epub?url';
import war from '../assets/war.epub?url';
import { getSetting, saveBook, setSetting } from './db';
import { importEpub } from './epub';

// Общественное достояние, издания Standard Ebooks (CC0).
const SAMPLES: [string, string][] = [
  ['money', money], ['franklin', franklin], ['war', war], ['meditations', meditations], ['walden', walden], ['sherlock', sherlock],
];

let running: Promise<void> | undefined;
/** При первом запуске ставит на полку книги комплекта. Удалённые больше не возвращаются. */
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
