// node tools/dev/player-shots.mjs <адрес> <папка>: плеер в каждом виде. Записи Барнума лежат в BARNUM (00.mp3 … 20.mp3).
import { readFileSync } from 'node:fs';
import * as L from '../../e2e/lib.mjs';
const [base, out] = process.argv.slice(2);
const b = await L.launch();
const T = { cover: 'cover', room: 'lamp', diary: 'notebook', peak: 'mist', classic: 'paper' };
await Promise.all([['l', { viewport: { width: 1280, height: 720 } }], ['p', { viewport: L.PHONE, hasTouch: true, isMobile: true }]].map(async ([v, o]) => {
  const c = await b.newContext(o); const p = await c.newPage();
  p.on('pageerror', (e) => console.log('ERR', e.message));
  await c.route('https://archive.org/**', (r) => r.fulfill({ headers: { 'access-control-allow-origin': '*' }, contentType: 'audio/mpeg', body: readFileSync(`${process.env.BARNUM}/${r.request().url().match(/_(\d\d)_/)[1]}.mp3`) }));
  await p.goto(base); await L.shelfReady(p);
  const { id } = (await L.readAll(p, 'books')).find((x) => x.fileName === 'money.epub');
  await p.goto(`${base}#/listen/${id}`); await L.ready(p);
  await p.getByRole('button', { name: 'Скачать запись' }).click();
  await p.getByText('Текст и голос идут вместе').waitFor({ timeout: 60000 });
  await p.screenshot({ path: `${out}/panel-${v}.png` });
  for (const [look, theme] of Object.entries(T)) {
    await p.goto(`${base}#/`); await L.setAppearance(p, { look, theme }); await p.reload(); await L.shelfReady(p);
    await p.goto(`${base}#/listen/${id}`); await L.ready(p);
    await p.getByLabel('Слушать', { exact: true }).last().click().catch(() => {}); await p.waitForTimeout(2500);
    await p.screenshot({ path: `${out}/player-${look}-${v}.png` });
  }
}));
await b.close();
