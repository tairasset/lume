import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
const { chromium } = createRequire('/')('playwright');
const b = await chromium.launch(); const p = await b.newPage(); await p.goto('http://localhost:5201/'); await p.waitForTimeout(1500);
const data = JSON.parse(readFileSync('/tmp/work/all.json'));
const parts = [];
await p.route('**/audio-test/*', r => r.fulfill({ body: readFileSync('/root/asr/barnum/' + r.request().url().split('/').pop()) }));
const out = await p.evaluate(async (data) => {
  const A = await import('/src/audio/align.ts'), S = await import('/src/audio/sync.ts'); const { importEpub } = await import('/src/core/epub.ts');
  const book = await importEpub(await (await fetch('/src/assets/money.epub')).arrayBuffer(), 'money.epub'); const bw = A.bookWords(book.chapters);
  const res = []; const seen = new Set();
  for (const d of data) { const s = A.align(bw, d.words); s.forEach(w => seen.add(`${w.chapter}:${w.block}:${w.start}`)); const blob = await (await fetch('/audio-test/' + d.f.split('/').pop())).blob(); res.push([await S.fileHash(blob), Array.from(new Uint8Array(S.pack(s))), d.f, s.length, s[0].chapter, s[0].from]); }
  const miss = {}; bw.forEach(w => { const k = book.chapters[w.chapter].title; if (!seen.has(`${w.chapter}:${w.block}:${w.start}`)) miss[k] = (miss[k] ?? 0) + 1; });
  return { res, total: bw.length, seen: seen.size, miss };
}, data);
console.log(out.total, out.seen, out.miss); for (const r of out.res) { parts.push([r[0], gzipSync(Buffer.from(r[1]), { level: 9 })]); }
const blob = Buffer.concat(parts.map(x => x[1])); const head = JSON.stringify({ part: 0, parts: 1, sizes: Object.fromEntries(parts.map(([h, d]) => [h, d.length])) });
writeFileSync('/root/lume/public/lume-data/sync-money-1.js', `self.__lumePack(${head},"${blob.toString('base64')}")`); console.log(blob.length, parts.map(x => x[0].slice(0, 6)).join());
await b.close();
