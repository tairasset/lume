// node look.mjs <base> <out> looks views routes [hour]
import { createRequire } from 'node:module';
const { chromium } = createRequire('/')('playwright');
import * as L from '/root/lume/e2e/lib.mjs';
const [base, out, looks, views, routes = 'home', hour = '20'] = process.argv.slice(2);
const b = await chromium.launch();
const V = { d: [{ width: 1440, height: 900 }], l: [{ width: 1280, height: 720 }], p: [L.PHONE, { hasTouch: true, isMobile: true }] };
const seed = () => new Promise(ok => { const o = indexedDB.open('lume'); o.onsuccess = () => { const db = o.result; const tx = db.transaction(['books', 'words', 'notes', 'progress', 'settings'], 'readwrite'); const q = tx.objectStore('books').getAll(); q.onsuccess = () => { const bk = q.result.find(x => x.title.includes('Money')); const n = Date.now();
[['thrift', 'бережливость'], ['shrewd', 'проницательный'], ['to drive a bargain', 'торговаться'], ['perseverance', 'упорство']].forEach(([t, h], i) => tx.objectStore('words').put({ id: t, term: t, ipa: '', here: h, senses: [h], sentence: 'True economy consists in always making the income exceed the out-go.', at: [0, 4], sentenceRu: 'Настоящая экономия состоит в том, чтобы доход всегда превышал расход.', bookId: bk.id, chapter: 3, spot: { blockId: 'x', offset: 0 }, card: { due: n - 1, reps: 0, stability: 0, difficulty: 0, elapsed_days: 0, scheduled_days: 0, learning_steps: 0, lapses: 0, state: 0 }, createdAt: n - i, updatedAt: n }));
[['Сначала посчитать расходы за месяц, потом думать о росте дохода.','gold'],['Не брать рассрочку на телефон!','rose'],['Выписать три дела, которые приносят больше всего.','blue']].forEach(([t,c],i)=>tx.objectStore('notes').put({ id: String(i), bookId: bk.id, chapter: 3, start: { blockId: 'x', offset: 0 }, end: { blockId: 'x', offset: 4 }, quote: 'True economy consists in always making the income exceed the out-go.', text: t, kind: 'thought', color: c, createdAt: n-i, updatedAt: n }));
const d=new Date(n); const key=(k)=>{const x=new Date(n-k*864e5);return `${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,'0')}-${String(x.getDate()).padStart(2,'0')}`}; tx.objectStore('settings').put({key:'days',value:[key(0),key(1),key(3)]});
tx.objectStore('progress').put({ bookId: bk.id, chapter: 5, blockId: '', offset: 0, fraction: .37, deviceId: 'a', updatedAt: n }); tx.oncomplete = () => { db.close(); ok(); } } } });
await Promise.all(views.split(',').map(async v => {
  const c = await b.newContext({ viewport: V[v][0], deviceScaleFactor: 1, timezoneId: 'UTC', ...V[v][1] }); const p = await c.newPage();
  const now = new Date(`2027-01-01T${hour.padStart(2, '0')}:10:00Z`); await p.clock.setFixedTime(now);
  p.on('pageerror', e => console.log('ERR', e.message)); p.on('console', m => { if (m.type() === 'error') console.log('E', m.text().slice(0, 200)); });
  await p.goto(base); await L.shelfReady(p).catch(async () => { console.log('no shelf', v); }); await p.evaluate(seed);
  for (const look of looks.split(',')) {
    await p.goto(base + '#/'); const defs = { cover: ['cover', 'source'], room: ['lamp', 'literata'], diary: ['notebook', 'literata'], peak: ['mist', 'atkinson'], classic: ['paper', 'literata'] }[look];
    await L.setAppearance(p, { look, theme: defs[0], font: defs[1] });
    for (const r of routes.split(',')) {
      if (r === 'read') { await p.goto(base + '#/'); await p.waitForTimeout(300); await p.getByTestId('continue').click(); await L.ready(p); await p.waitForTimeout(500); }
      else { await p.goto(base + '#/' + (r === 'home' || r === 'full' || r === 'tray' ? '' : r)); await p.waitForTimeout(900); }
      if (r === 'tray') { await p.locator('.look-btn:visible').first().click(); await p.waitForTimeout(400); }
      await p.screenshot({ path: `${out}/${look}-${v}-${r}.png`, fullPage: r === 'full' });
    }
  }
  await c.close();
}));
await b.close();
