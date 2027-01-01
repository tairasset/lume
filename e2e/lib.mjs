import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const PHONE = { width: 402, height: 874 };
export const DESKTOP = { width: 1280, height: 800 };
export const launch = () => chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });

const MIME = { html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png', jpg: 'image/jpeg', woff2: 'font/woff2', webmanifest: 'application/manifest+json' };

/** Раздаёт готовую сборку dist/ на свободном порту. */
export async function serve() {
  const dist = join(ROOT, 'dist');
  const server = createServer((req, res) => {
    const path = normalize(new URL(req.url, 'http://x').pathname).replace(/^[\\/]+/, '') || 'index.html';
    readFile(join(dist, path)).then(
      (data) => res.writeHead(200, { 'content-type': MIME[path.split('.').pop()] ?? 'application/octet-stream' }).end(data),
      () => res.writeHead(404).end(),
    );
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { url: `http://localhost:${server.address().port}/`, stop: () => server.close() };
}

/** Подставной Gemini: настоящий ключ для проверки не нужен. Возвращает список запросов. */
export async function fakeAi(page) {
  const asked = [];
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const req = route.request();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (req.headers().authorization !== 'Bearer test-key') return route.fulfill({ status: 400, headers, json: {} });
    if (req.url().endsWith('/models')) return route.fulfill({ headers, json: { data: ['gemini-9-flash', 'gemini-9-flash-lite', 'text-embedding-9'].map((id) => ({ id: `models/${id}` })) } });
    const body = req.postDataJSON();
    asked.push(body);
    const tidy = body.messages[0].content.includes('заметку');
    return route.fulfill({ headers, json: { choices: [{ message: { content: tidy ? 'Исправленная заметка.' : 'Здесь это значит «намеренно». In other words, on purpose.' } }] } });
  });
  return asked;
}
export async function connectAi(page, url) {
  const asked = await fakeAi(page);
  await page.goto(`${url}#/settings`);
  await page.getByLabel('Ключ API').fill('wrong');
  await page.getByRole('button', { name: 'Подключить' }).click();
  await page.getByText('Проверьте ключ').waitFor();
  await page.getByLabel('Ключ API').fill('test-key');
  await page.getByRole('button', { name: 'Подключить' }).click();
  await page.getByText('Подключено').waitFor();
  return asked;
}

export function assert(ok, text) { if (!ok) throw new Error(text); }

/** Добавленная книга сразу открывается. */
export async function addBook(page, path) {
  await page.getByTestId('book-input').setInputFiles(path);
  await ready(page);
}
/** Ждёт, пока четыре книги комплекта встанут на полку. */
export const shelfReady = (page) => page.waitForFunction(() => document.querySelectorAll('.book').length >= 5, undefined, { timeout: 40_000 });
export const ready = (page) => page.waitForFunction(() => Number(document.querySelector('[data-testid=stage]')?.dataset.pages) > 0);

export const setAppearance = async (page, patch) => {
  await page.evaluate((patch) => new Promise((ok, bad) => {
    const open = indexedDB.open('lume');
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('settings', 'readwrite');
      const s = tx.objectStore('settings');
      const get = s.get('appearance');
      get.onsuccess = () => s.put({ key: 'appearance', value: { ...get.result?.value, ...patch } });
      tx.oncomplete = () => { db.close(); ok(); };
      tx.onerror = bad;
    };
  }), patch);
  await page.reload();
};
export const readAll = (page, store) => page.evaluate((store) => new Promise((ok) => {
  const open = indexedDB.open('lume');
  open.onsuccess = () => {
    const get = open.result.transaction(store).objectStore(store).getAll();
    get.onsuccess = () => { open.result.close(); ok(get.result.map((x) => (x.voice ? { ...x, voice: { ...x.voice, data: { size: x.voice.data.byteLength } } } : x))); };
  };
}), store);
