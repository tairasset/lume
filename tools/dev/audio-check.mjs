import { chromium } from 'playwright'; import { readFileSync } from 'node:fs';
import * as L from './lib.mjs';
const base = process.argv[2], what = process.argv[3];
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--autoplay-policy=no-user-gesture-required'] });
const c = await b.newContext(what === 'phone' ? { viewport: L.PHONE, hasTouch: true, isMobile: true } : { viewport: L.DESKTOP }); const p = await c.newPage();
p.on('pageerror', e => console.log('ERR', e.message)); p.on('console', m => { if (m.type() === 'error') console.log('E', m.text().slice(0, 300)); });
await c.route('https://archive.org/**', r => r.fulfill({ headers: { 'access-control-allow-origin': '*' }, contentType: 'audio/mpeg', body: readFileSync('/root/asr/barnum/' + r.request().url().match(/_(\d\d)_/)[1] + '.mp3') }));
await p.goto(base); await L.shelfReady(p);
const id = (await L.readAll(p, 'books')).find(x => x.fileName === 'money.epub').id;
const state = () => p.evaluate(() => ({ page: document.querySelector('[data-testid=stage]')?.dataset.page, ch: document.querySelector('[data-testid=stage]')?.dataset.chapter, voiced: [...(CSS.highlights.get('lume-voiced') ?? [])].map(r => r.toString())[0], voice: [...(CSS.highlights.get('lume-voice') ?? [])].map(r => r.toString())[0]?.slice(0, 60), playing: !!document.querySelector('[aria-label=Пауза]') }));
await p.goto(base + '#/listen/' + id); await L.ready(p);
if (what === 'own') {
  const t = Date.now();
  await p.getByTestId('audio-input').setInputFiles(['/tmp/work/aud/learn.mp3', '/tmp/work/aud/read-the-newspapers.m4b']);
  await p.getByText('Текст и голос идут вместе').waitFor({ timeout: 60000 }); console.log('synced in', (Date.now() - t) / 1000);
  const s = await L.readAll(p, 'syncs'); console.log(s.map(x => [x.hash.slice(0, 6), x.data.byteLength / 24, x.until]));
  await p.getByRole('button', { name: 'Слушать с этой страницы' }).click(); await p.waitForTimeout(1500); await p.getByLabel('Место в записи').fill('40'); await p.waitForTimeout(2500); console.log(await state());
} else {
  await p.screenshot({ path: `/tmp/s/aud-${what}-0.png` });
  await p.getByRole('button', { name: 'Скачать запись' }).click(); await p.getByText('Текст и голос идут вместе').waitFor({ timeout: 30000 });
  await p.getByRole('button', { name: 'Слушать с этой страницы' }).click(); await p.waitForTimeout(2500); console.log(await state());
  await p.screenshot({ path: `/tmp/s/aud-${what}-1.png` });
  await p.getByLabel('Место в записи').fill('300'); await p.waitForTimeout(2500); console.log('300', await state());
  await p.getByRole('button', { name: 'Вперёд', exact: true }).click({ timeout: 2000 }).catch(() => p.keyboard.press('ArrowRight')); await p.waitForTimeout(600); console.log('turned', await state(), await p.getByText('К диктору').count());
  await p.screenshot({ path: `/tmp/s/aud-${what}-2.png` });
  await p.getByText('К диктору').click(); await p.waitForFunction(() => [...(CSS.highlights.get('lume-voice') ?? [])][0]?.toString()); console.log('back', await state());
  const r = await p.evaluate(() => { const r = [...CSS.highlights.get('lume-voice')][0].getBoundingClientRect(); return [r.left + r.width / 2, r.top + 12]; });
  await (what === 'phone' ? p.touchscreen.tap(...r) : p.mouse.click(...r)); await p.getByTestId('tcard').waitFor({ timeout: 5000 }); await p.waitForTimeout(700); console.log('card', await state(), await p.getByText('Слушать отсюда').count());
  await p.screenshot({ path: `/tmp/s/aud-${what}-3.png` });
  await p.getByLabel('Закрыть перевод').click(); await p.waitForTimeout(600); console.log('closed', await state());
}
await b.close();
