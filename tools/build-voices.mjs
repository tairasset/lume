/**
 * Готовит разметку записей LibriVox к книгам комплекта: public/lume-data/voice-<книга>-1.js.
 * Вход: папка с файлами <книга>.json: [{ seconds, words: [{ text, from, to }] }] по порядку частей, слова распознаны той же моделью.
 * Запуск: node tools/build-voices.mjs <папка>
 */
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { rolldown } from 'rolldown';
import { chromium } from 'playwright';

// Книгу разбирает сам код приложения в браузере: номера глав и абзацев обязаны совпасть.
const entry = join(tmpdir(), 'lume-voices-entry.ts');
writeFileSync(entry, `export { importEpub } from ${JSON.stringify(join(process.cwd(), 'src/core/epub.ts'))}; export { align, bookWords } from ${JSON.stringify(join(process.cwd(), 'src/audio/align.ts'))};`);
const { output } = await (await rolldown({ input: entry, platform: 'browser', resolve: { modules: [join(process.cwd(), 'node_modules')] } })).generate({ format: 'iife', name: 'L', codeSplitting: false });
rmSync(entry);
const dir = process.argv[2];
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
const page = await browser.newPage();
// SHA-256 доступен только в защищённом контексте.
await page.route('https://lume.test/', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
await page.goto('https://lume.test/');
await page.addScriptTag({ content: output[0].code });
for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
  const name = f.replace('.json', '');
  const tracks = JSON.parse(readFileSync(join(dir, f)));
  const epub = readFileSync(`src/assets/${name}.epub`).toString('base64');
  const out = await page.evaluate(async ({ epub, tracks, name }) => {
    const book = await L.importEpub(Uint8Array.from(atob(epub), (c) => c.charCodeAt(0)).buffer, `${name}.epub`);
    const words = L.bookWords(book.chapters);
    const seen = new Set();
    const maps = tracks.map((t) => { const s = L.align(words, t.words); s.forEach((w) => seen.add(`${w.chapter}:${w.block}:${w.start}`)); return s.flatMap((w) => [w.chapter, w.block, w.start, w.end, w.from, w.to]); });
    const missing = {};
    for (const w of words) if (!seen.has(`${w.chapter}:${w.block}:${w.start}`)) { const k = book.chapters[w.chapter].title || w.chapter; missing[k] = (missing[k] ?? 0) + 1; }
    return { maps, total: words.length, seen: seen.size, missing };
  }, { epub, tracks, name });
  const parts = { seconds: gzipSync(JSON.stringify(tracks.map((t) => Math.round(t.seconds * 10) / 10))) };
  out.maps.forEach((m, i) => { parts[i] = gzipSync(Buffer.from(Int32Array.from(m).buffer), { level: 9 }); });
  // Ключи-числа JSON переставил бы вперёд: порядок частей берём из самого объекта.
  const sizes = Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, v.length]));
  const blob = Buffer.concat(Object.keys(sizes).map((k) => parts[k]));
  writeFileSync(`public/lume-data/voice-${name}-1.js`, `self.__lumePack(${JSON.stringify({ part: 0, parts: 1, sizes })},"${blob.toString('base64')}")`);
  console.log(name, `${out.seen} из ${out.total} слов`, `${Math.round(blob.length / 1024)} КБ`, out.maps.map((m) => m.length / 6).join(' '), JSON.stringify(out.missing));
}
await browser.close();
