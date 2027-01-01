/**
 * Проверка в настоящем браузере: npm run test:e2e -- книга1.epub книга2.epub
 * CHROME=/путь/к/chrome — использовать установленный браузер.
 */
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { addBook, assert, connectAi, DESKTOP, launch, PHONE, readAll, ready, ROOT, serve, setAppearance, shelfReady } from './lib.mjs';

const books = process.argv.slice(2);
if (!books.length) { console.error('Укажите хотя бы один файл EPUB, PDF или TXT.'); process.exit(2); }

const server = await serve();
const browser = await launch();
const fresh = async (viewport = PHONE, options = {}) => {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2, ...options });
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  return page;
};

/** Независимо от кода приложения: какие символы реально стоят внутри видимого окна. */
const visible = (page) => page.evaluate(() => {
  let out = '';
  const stage = document.querySelector('.stage').getBoundingClientRect();
  for (const el of document.querySelectorAll('.half:not([hidden]) .window')) {
  const win = el.getBoundingClientRect();
  const top = Math.max(win.top, stage.top) - 0.5;
  const bottom = Math.min(win.bottom, stage.bottom) + 0.5;
  const range = document.createRange();
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const n = walker.currentNode;
    range.selectNodeContents(n);
    const all = range.getBoundingClientRect();
    if (all.bottom < top || all.top > bottom) continue;
    for (let i = 0; i < n.length; i++) {
      if (/\s/.test(n.data[i])) continue;
      range.setStart(n, i); range.setEnd(n, i + 1);
      const r = [...range.getClientRects()].reduce((a, b) => (b.width > a.width ? b : a), new DOMRect());
      if (r.height && r.top + r.height * 0.25 >= top && r.bottom - r.height * 0.25 <= bottom) out += n.data[i];
    }
  }
  }
  return out;
});

async function walk(page, chapters) {
  let text = '';
  let pages = 0;
  for (;;) {
    text += await visible(page);
    pages++;
    const at = await page.getByTestId('stage').evaluate((e) => ({ ...e.dataset }));
    if (Number(at.page) + Number(at.per) >= Number(at.pages) && Number(at.chapter) + 1 >= chapters) return { text, pages };
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(([p, c]) => {
      const d = document.querySelector('[data-testid=stage]').dataset;
      return d.page !== p || d.chapter !== c;
    }, [at.page, at.chapter]);
  }
}
const canonical = async (page, id, limit) => (await chaptersOf(page, id)).sort((a, b) => a.index - b.index).slice(0, limit)
  .flatMap((c) => c.blocks.map((b) => b.text)).join('').replace(/\s/g, '');

/** Страница с единственной книгой: комплект мешал бы читать базу. */
const alone = async (page, path) => {
  await page.goto(server.url);
  await shelfReady(page);
  await addBook(page, path);
  return page.evaluate(() => location.hash.split('/')[2]);
};
const chaptersOf = async (page, id) => (await readAll(page, 'chapters')).filter((c) => c.bookId === id);

const openWalden = async (page) => {
  await page.goto(page.url().split('#')[0] + '#/');
  await page.locator('.book', { hasText: 'Walden' }).click();
  await ready(page);
  await page.getByLabel('Оглавление').first().click();
  await page.locator('.toc button', { hasText: 'Economy' }).first().click();
  await page.locator('.flow h1, .flow h2').filter({ hasText: 'Economy' }).first().waitFor();
  await page.waitForTimeout(300);
};
/** Где на экране стоит слово. */
const wordAt = (page, word) => page.evaluate((word) => {
  const s = document.querySelector('.stage').getBoundingClientRect();
  const r = document.createRange();
  const w = document.createTreeWalker(document.querySelector('.flow'), NodeFilter.SHOW_TEXT);
  while (w.nextNode()) {
    const m = new RegExp(`\\b${word}\\b`).exec(w.currentNode.data);
    if (!m) continue;
    r.setStart(w.currentNode, m.index); r.setEnd(w.currentNode, m.index + word.length);
    const q = r.getBoundingClientRect();
    if (q.width && q.top > s.top && q.bottom < s.bottom) return { left: q.left, right: q.right, x: q.left + q.width / 2, y: q.top + q.height / 2 };
  }
  return null;
}, word);
const tap = async (page, word) => {
  const at = await wordAt(page, word);
  await page.mouse.click(at.x, at.y);
  await page.getByTestId('tcard').waitFor();
};

const LOOKS = [
  [PHONE, {}],
  [PHONE, { look: 'peak', fast: true, justify: true }],
  [PHONE, { look: 'diary', fast: true, size: 30, line: 1.3, margin: 12, font: 'atkinson' }],
  [{ width: 874, height: 402 }, { look: 'classic', fast: true, strength: 0.7, line: 1.3, font: 'georgia' }],
  [DESKTOP, { look: 'room', fast: true, size: 23, weight: 600, line: 2.1 }],
];

const tests = {
  async 'встроенная проверка: каждая книга во всех оформлениях'() {
    await Promise.all(books.map(async (path) => {
      const lines = [];
      for (const [view, look] of LOOKS) {
        const page = await fresh(view);
        await alone(page, path);
        await setAppearance(page, look);
        await ready(page);
        await page.getByLabel('Оформление').first().click();
        await page.getByText('Проверить книгу на пропуски').click();
        const status = page.getByTestId('check');
        await status.filter({ hasText: /Пропусков нет|расхождений/ }).waitFor({ timeout: 100_000 });
        const text = await status.textContent();
        assert(text.startsWith('Пропусков нет'), `${basename(path)} ${JSON.stringify(look)}: ${text}`);
        assert(!page.errors.length, page.errors.join());
        lines.push(text.replace('Пропусков нет. Проверено ', ''));
        await page.context().close();
      }
      console.log(`   ${basename(path)}: ${lines.join(' | ')}`);
    }));
  },
  async 'листание от начала: увиденное совпадает с текстом книги'() {
    await Promise.all(books.flatMap((path) => [PHONE, DESKTOP].map(async (view) => {
      const page = await fresh(view);
      const id = await alone(page, path);
      await setAppearance(page, { fast: true, justify: true });
      await ready(page);
      let size = 0;
      const all = (await chaptersOf(page, id)).sort((x, y) => x.index - y.index);
      const big = all.findIndex((c) => (size += c.blocks.reduce((n, b) => n + b.text.length, 0)) > 60_000);
      const limit = Math.min(8, all.length, big < 0 ? 8 : big + 1);
      const seen = await walk(page, limit);
      const want = await canonical(page, id, limit);
      if (seen.text !== want) {
        let i = 0;
        while (seen.text[i] === want[i]) i++;
        throw new Error(`${basename(path)}: расхождение на знаке ${i}: видно «${seen.text.slice(i - 10, i + 40)}», в книге «${want.slice(i - 10, i + 40)}»`);
      }
      console.log(`   ${basename(path)}, ${view.width} px: ${seen.pages} экр., ${want.length} знаков`);
      await page.context().close();
    })));
  },
  async 'контроль: испорченная высота страницы обнаруживается'() {
    const page = await fresh();
    const id = await alone(page, books[0]);
    await page.addStyleTag({ content: '.pages .window { max-height: 600px }' });
    const limit = Math.min(6, (await chaptersOf(page, id)).length);
    const seen = await walk(page, limit);
    assert(seen.text !== (await canonical(page, id, limit)), 'Проверка не заметила обрезанный текст');
  },
  async 'место чтения не сдвигается при смене оформления и перезапуске'() {
    const page = await fresh();
    const id = await alone(page, books[0]);
    await page.getByLabel('Оглавление').first().click();
    await page.locator('.toc button').nth(4).click();
    await page.waitForFunction(() => Number(document.querySelector('[data-testid=stage]').dataset.chapter) > 0);
    await page.waitForTimeout(300);
    for (let i = 0; i < 3; i++) { await page.keyboard.press('ArrowRight'); await page.waitForTimeout(60); }
    const anchor = async () => { const p = (await readAll(page, 'progress')).find((x) => x.bookId === id); return `${p.chapter}/${p.blockId}/${p.offset}`; };
    let before = await anchor();
    const shows = async (when) => {
      assert((await anchor()) === before, `Якорь изменился (${when}): ${before} → ${await anchor()}`);
      const [, id, off] = before.split('/');
      const ok = await page.evaluate(([id, off]) => {
        const walker = document.createTreeWalker(document.querySelector(`.flow [data-id="${id}"]`), NodeFilter.SHOW_TEXT);
        let left = Number(off);
        while (walker.nextNode() && left >= walker.currentNode.length) left -= walker.currentNode.length;
        const r = document.createRange();
        r.setStart(walker.currentNode, left); r.setEnd(walker.currentNode, left + 1);
        const box = r.getBoundingClientRect();
        const s = document.querySelector('.stage').getBoundingClientRect();
        const mid = (box.top + box.bottom) / 2;
        return mid > s.top && mid < s.bottom;
      }, [id, off]);
      assert(ok, `Место чтения не на экране (${when}), якорь ${before}, экран ${JSON.stringify(await page.getByTestId('stage').evaluate((e) => ({ ...e.dataset })))}`);
    };
    await shows('сразу');
    await page.getByLabel('Оформление').first().click();
    for (const size of ['30', '15', '24', '20']) {
      await page.getByRole('slider', { name: 'Размер' }).fill(size);
      await page.waitForTimeout(400);
      await shows(`размер ${size}`);
    }
    await page.getByText('Fast Serif').click();
    await page.waitForTimeout(400);
    await shows('Fast Serif');
    await page.getByRole('button', { name: 'Прокрутка' }).click();
    await page.waitForTimeout(500);
    await shows('прокрутка');
    await page.getByLabel('Закрыть').click();
    // Прокрутка руками меняет место чтения, и оно же открывается в режиме страниц.
    await page.getByTestId('stage').evaluate((e) => e.scrollBy(0, 1500));
    await page.waitForTimeout(400);
    const scrolled = await anchor();
    assert(scrolled !== before, 'Прокрутка не запомнилась');
    before = scrolled;
    await shows('после прокрутки');
    await page.getByLabel('Оформление').first().click();
    await page.getByRole('button', { name: 'Страницы' }).click();
    await page.waitForTimeout(400);
    await shows('обратно к страницам');
    await page.setViewportSize({ width: 874, height: 402 });
    await page.waitForTimeout(400);
    await shows('поворот');
    await page.reload();
    await ready(page);
    await page.waitForTimeout(400);
    await shows('перезапуск');
    assert(!page.errors.length, page.errors.join());
  },
  async 'офлайн: приложение, книга и перевод работают без сети'() {
    const page = await fresh();
    await alone(page, books[0]);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForTimeout(800);
    await page.reload();
    await ready(page);
    await openWalden(page);
    await tap(page, 'labor');
    await page.getByTestId('sentence-ru').filter({ hasText: /[а-я]{4}.*[а-я]{4}/ }).filter({ hasNotText: 'Перевожу' }).waitFor({ timeout: 40_000 });
    await page.context().setOffline(true);
    await page.reload();
    await ready(page);
    await tap(page, 'neighbor');
    await page.getByTestId('sentence-ru').filter({ hasNotText: 'Перевожу' }).waitFor({ timeout: 40_000 });
    assert(/сосед/.test(await page.getByTestId('tcard').textContent()), 'Нет перевода офлайн');
  },
  async 'слово: перевод, объяснение AI, словарь, повторение'() {
    const page = await fresh(DESKTOP);
    await page.goto(server.url);
    await shelfReady(page);
    const asked = await connectAi(page, server.url);
    await openWalden(page);
    await tap(page, 'labor');
    await page.getByTestId('here').waitFor({ timeout: 40_000 });
    assert(/труд/.test(await page.getByTestId('here').textContent()), 'Неверный перевод слова');
    await page.getByRole('button', { name: 'Объяснить' }).click();
    await page.locator('.ai-text', { hasText: 'намеренно' }).waitFor();
    const sent = JSON.stringify(asked);
    assert(sent.includes('the labor of my hands') && sent.length < 4000, 'AI получил не тот объём текста');
    await page.getByRole('button', { name: 'В словарь', exact: true }).click();
    await page.getByRole('button', { name: 'В словаре' }).waitFor();
    await page.goto(`${server.url}#/words`);
    await page.locator('.words li', { hasText: 'Walden' }).waitFor();
    await page.goto(`${server.url}#/review`);
    await page.getByText('Показать ответ').click();
    await page.keyboard.press('3');
    await page.waitForTimeout(300);
    const [w] = await readAll(page, 'words');
    assert(w.card.reps === 1 && w.card.due > Date.now(), 'Ответ не сохранился');
    // Второй показ: то же слово пропуском в предложении.
    await page.evaluate(() => new Promise((ok) => { const o = indexedDB.open('lume'); o.onsuccess = () => { const tx = o.result.transaction('words', 'readwrite'); const s = tx.objectStore('words'); s.getAll().onsuccess = (e) => { for (const x of e.target.result) s.put({ ...x, card: { ...x.card, due: Date.now() - 1 } }); }; tx.oncomplete = () => { o.result.close(); ok(); }; }; }));
    await page.reload();
    await page.getByText('Какое слово пропущено?').waitFor();
    assert(!/labor/.test(await page.locator('.card').textContent()), 'Ответ виден до показа');
    assert(!page.errors.length, page.errors.join());
  },
  async 'заметка: выделение мышью, голос, правка AI, переход к месту, копия'() {
    const page = await fresh(DESKTOP, { permissions: ['microphone'] });
    await page.goto(server.url);
    await shelfReady(page);
    await connectAi(page, server.url);
    await openWalden(page);
    const a = await wordAt(page, 'neighbor');
    const b = await wordAt(page, 'built');
    await page.mouse.move(a.left + 1, a.y); await page.mouse.down(); await page.mouse.move(b.right, b.y, { steps: 8 }); await page.mouse.up();
    await page.getByRole('button', { name: 'Заметка' }).click();
    await page.getByLabel('Ваша мысль').fill('жить рядом с лесом хорошо');
    await page.getByRole('button', { name: 'Привести в порядок' }).click();
    await page.getByText('Вернуть мой вариант').waitFor();
    assert((await page.getByLabel('Ваша мысль').inputValue()) === 'Исправленная заметка.', 'AI не исправил');
    await page.getByText('Вернуть мой вариант').click();
    await page.getByRole('button', { name: 'Надиктовать' }).click();
    await page.waitForTimeout(1500);
    await page.getByRole('button', { name: /Остановить/ }).click();
    await page.locator('.voice audio').waitFor();
    await page.getByText('Сохранить').click();
    await page.locator('.dialog').waitFor({ state: 'detached' });
    const [n] = await readAll(page, 'notes');
    assert(/^neighbor.*built$/s.test(n.quote) && n.text === 'жить рядом с лесом хорошо' && n.voice.data.size > 100, `Заметка: ${n.quote} / ${n.text} / ${n.voice?.mime} ${n.voice?.data.size}`);
    assert(await page.evaluate(() => CSS.highlights.get('note-gold')?.size > 0), 'Нет подсветки');
    const at = await wordAt(page, 'house');
    await page.mouse.click(at.x, at.y);
    await page.locator('.dialog', { hasText: 'neighbor' }).waitFor();
    await page.getByText('Отмена').click();
    await page.goto(`${server.url}#/settings`);
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByText('Сохранить копию').click()]);
    const file = join(tmpdir(), `lume-test-${process.pid}.lume`);
    await download.saveAs(file);
    assert(!(await readFile(file)).includes('test-key'), 'Ключ попал в копию');
    const other = await fresh();
    await other.goto(`${server.url}#/settings`);
    await other.waitForTimeout(1500);
    await other.getByTestId('backup-input').setInputFiles(file);
    await other.getByText(/Восстановлено: .*1 заметка/).waitFor();
    const [m] = await readAll(other, 'notes');
    assert(m.text === n.text && m.voice.data.size === n.voice.data.size, 'Заметка в копии другая');
    await other.goto(`${server.url}#/notes`);
    await other.locator('.notes .link', { hasText: 'Walden' }).click();
    await ready(other);
    await other.waitForTimeout(400);
    assert((await visible(other)).includes('neighbor'), 'Переход к месту цитаты не сработал');
    assert(!page.errors.length && !other.errors.length, page.errors.concat(other.errors).join());
  },
  async 'наведение: перевод предложения под курсором, без сети тоже'() {
    const page = await fresh(DESKTOP);
    await page.goto(server.url);
    await shelfReady(page);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.locator('.offline button').click();
    await page.locator('.offline').waitFor({ state: 'detached', timeout: 50_000 });
    await page.context().setOffline(true);
    await page.reload();
    await openWalden(page);
    const peek = page.getByTestId('peek');
    const russian = (root) => peek.filter({ hasText: root }).waitFor({ timeout: 30_000 });
    const a = await wordAt(page, 'labor');
    await page.mouse.move(a.x, a.y);
    await russian(/труд/);
    const box = await peek.boundingBox();
    assert(a.y < box.y || a.y > box.y + box.height, 'Перевод закрыл предложение');
    assert(await page.evaluate(() => CSS.highlights.get('lume-peek')?.size > 0), 'Предложение не подсвечено');
    const b = await wordAt(page, 'sojourner');
    await page.mouse.move(b.x, b.y);
    await peek.filter({ hasText: /цивилиз/ }).waitFor({ timeout: 20_000 });
    await page.mouse.click(b.x, b.y);
    await page.getByTestId('tcard').waitFor();
    assert(!(await peek.count()), 'Подсказка осталась под карточкой');
    await page.keyboard.press('Escape');
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(500);
    assert(!(await peek.count()), 'Подсказка пережила перелистывание');
    await page.getByLabel('Перевод предложений').click();
    await page.mouse.move(600, 300); await page.mouse.move(620, 330);
    await page.waitForTimeout(800);
    assert(!(await peek.count()), 'RU выключен, а перевод показан');
    assert(!page.errors.length, page.errors.join());
  },
  async 'телефон: касание и ведение пальцем показывают перевод'() {
    const page = await fresh(PHONE, { hasTouch: true, isMobile: true });
    await page.goto(server.url);
    await shelfReady(page);
    await openWalden(page);
    const peek = page.getByTestId('peek');
    await page.getByLabel('Перевод предложений').tap();
    await page.locator('.peek-hint').waitFor();
    const a = await wordAt(page, 'labor');
    await page.touchscreen.tap(a.x, a.y);
    await peek.filter({ hasText: /труд/ }).waitFor({ timeout: 40_000 });
    await page.touchscreen.tap(a.x, a.y);
    await page.getByTestId('tcard').waitFor();
    await page.getByLabel('Закрыть перевод').tap();
    // Удержание, затем движение на следующее предложение.
    const b = await wordAt(page, 'sojourner');
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, at) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [{ x: at.x, y: at.y }] : [] });
    await touch('touchStart', a);
    await peek.filter({ hasText: /труд/ }).waitFor({ timeout: 5000 });
    for (let i = 1; i <= 6; i++) await touch('touchMove', { x: a.x + (b.x - a.x) * i / 6, y: a.y + (b.y - a.y) * i / 6 });
    await peek.filter({ hasText: /цивилиз/ }).waitFor({ timeout: 20_000 });
    const at = () => page.getByTestId('stage').getAttribute('data-page');
    const before = await at();
    await touch('touchEnd');
    await page.waitForTimeout(200);
    assert((await at()) === before, 'Ведение пальцем перелистнуло страницу');
    // Быстрый свайп по-прежнему листает.
    await touch('touchStart', { x: 320, y: 500 });
    await touch('touchMove', { x: 200, y: 500 });
    await touch('touchMove', { x: 90, y: 500 });
    await touch('touchEnd');
    await page.waitForTimeout(400);
    assert((await at()) !== before && !(await peek.count()), 'Свайп не перелистнул');
    assert(!page.errors.length, page.errors.join());
  },
  async 'вид: все пять меняются одной кнопкой, своё сохраняется'() {
    for (const view of [DESKTOP, PHONE]) {
      const page = await fresh(view);
      await page.goto(server.url);
      await shelfReady(page);
      const state = () => page.evaluate(() => ({ look: document.documentElement.dataset.look, page: document.documentElement.style.getPropertyValue('--page') }));
      assert((await state()).look === 'cover', 'Первым должен быть вид «Обложка»');
      await page.locator('.look-btn:visible').first().click();
      for (const [name, look, bg] of [['Комната', 'room', '#fdeed7'], ['Ежедневник', 'diary', '#fffefa'], ['Вершина', 'peak', '#eef3f3'], ['Классика', 'classic', '#f6efe2'], ['Обложка', 'cover']]) {
        await page.locator('.look-tray button', { hasText: name }).click();
        await page.waitForFunction((l) => document.documentElement.dataset.look === l, look);
        const s = await state();
        assert(!bg || s.page === bg, `${name}: ${s.page}`);
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${name}: экран шире телефона`);
        await page.getByTestId('continue').waitFor();
      }
      await page.locator('.look-tray').getByLabel('Закрыть').click();
      await page.goto(`${server.url}#/settings`);
      await page.getByRole('button', { name: 'Сепия' }).click();
      await page.getByRole('button', { name: 'Комната', exact: true }).click();
      await page.waitForFunction(() => document.documentElement.dataset.look === 'room');
      assert((await state()).page === '#ead9b8', 'Своя страница потерялась');
      assert(!page.errors.length, page.errors.join());
    }
  },
  async 'вид: в каждом можно выбрать другую книгу и открыть её'() {
    await Promise.all(['cover', 'room', 'peak'].map(async (look) => {
      const page = await fresh(DESKTOP);
      await page.goto(server.url);
      await shelfReady(page);
      await setAppearance(page, { look });
      await page.getByLabel('Выбрать «Walden»').click();
      await page.getByTestId('continue').click();
      await ready(page);
      assert((await page.locator('.where b').textContent()) === 'Walden', look);
    }));
  },
  async 'аудио: запись сопоставляется с книгой, текст идёт за голосом'() {
    if (!process.env.AUDIO) return console.log('   пропущено: нужна папка AUDIO с learn.mp3 и read-the-newspapers.m4b');
    const page = await fresh(DESKTOP);
    await page.goto(server.url);
    await shelfReady(page);
    const { id } = (await readAll(page, 'books')).find((b) => b.fileName === 'money.epub');
    await page.goto(`${server.url}#/listen/${id}`);
    await ready(page);
    await page.getByTestId('audio-input').setInputFiles(['learn.mp3', 'read-the-newspapers.m4b'].map((f) => join(process.env.AUDIO, f)));
    await page.getByText('Текст и голос идут вместе').waitFor({ timeout: 90_000 });
    await page.getByRole('button', { name: 'Слушать с этой страницы' }).click();
    const voiced = () => page.waitForFunction(() => [...(CSS.highlights.get('lume-voice') ?? [])][0]?.toString()).then((h) => h.jsonValue());
    await page.getByLabel('Место в записи').fill('40');
    await page.waitForFunction(() => [...(CSS.highlights.get('lume-voice') ?? [])][0]?.toString().startsWith('Every man should make his son or daughter learn'));
    const on = () => page.getByTestId('stage').evaluate((e) => `${e.dataset.chapter}:${e.dataset.page}`);
    const home = await on();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(600);
    assert((await on()) !== home, 'Голос не отпускает страницу');
    await page.getByText('К диктору').click();
    await page.waitForFunction((h) => { const e = document.querySelector('[data-testid=stage]'); return `${e.dataset.chapter}:${e.dataset.page}` === h; }, home);
    await voiced();
// В развороте глава стоит дважды: берём ту копию, где предложение видно.
    const at = await page.evaluate(() => {
      for (const range of CSS.highlights.get('lume-voice')) for (const r of range.getClientRects()) {
        const on = document.elementFromPoint(r.left + 30, r.top + r.height / 2);
        if (on && range.startContainer.parentElement.closest('.b').contains(on)) return [r.left + 30, r.top + r.height / 2];
      }
    });
    await page.mouse.click(...at);
    await page.getByTestId('tcard').waitFor();
    await page.getByLabel('Слушать', { exact: true }).last().waitFor();
    await page.getByLabel('Закрыть перевод').click();
    await page.getByLabel('Пауза').waitFor();
    assert(!page.errors.length, page.errors.join());
  },
  async 'аудио: готовая запись звучит сразу из сети, скачанная работает без сети'() {
    if (!process.env.AUDIO) return console.log('   пропущено: нужна папка AUDIO');
    for (const view of [DESKTOP, PHONE]) {
      const page = await fresh(view);
      const body = await readFile(join(process.env.AUDIO, 'learn.mp3'));
      let asked = 0;
      let down = false;
      await page.context().route('https://archive.org/**', (r) => { asked++; return down ? r.abort() : r.fulfill({ headers: { 'access-control-allow-origin': '*', 'accept-ranges': 'bytes' }, contentType: 'audio/mpeg', body }); });
      await page.goto(server.url);
      await shelfReady(page);
      const { id } = (await readAll(page, 'books')).find((b) => b.fileName === 'money.epub');
      await page.goto(`${server.url}#/listen/${id}`);
      await ready(page);
      await page.getByRole('button', { name: 'Слушать сейчас' }).click();
      await page.getByLabel('Пауза').waitFor();
      await page.waitForFunction(() => CSS.highlights.get('lume-voiced')?.size > 0);
      assert(asked < 4, `До прослушивания скачано частей: ${asked}`);
      assert((await readAll(page, 'tracks')).every((t) => !t.file), 'Запись сохранилась без спроса');
      await page.getByLabel('Запись', { exact: true }).click();
      await page.getByRole('button', { name: /^Скачать, 45 МБ/ }).click();
      await page.getByText('Запись скачана, можно слушать без интернета.').waitFor();
      down = true;
      await page.reload();
      await ready(page);
      const play = page.getByTestId('player').getByLabel('Слушать', { exact: true });
      await play.click();
      await page.getByLabel('Пауза').waitFor();
      await page.waitForTimeout(700);
      assert(!(await page.getByText('Нет связи').count()), 'Скачанная запись просит интернет');
      await page.getByLabel('Запись', { exact: true }).click();
      await page.getByText('Удалить файлы и слушать из сети').click();
      await page.getByText('Запись звучит из интернета').waitFor();
      await page.reload();
      await ready(page);
      await page.getByTestId('player').getByLabel('Слушать', { exact: true }).click();
      await page.getByText('Нет связи с archive.org').waitFor();
      down = false;
      await page.getByTestId('player').getByLabel('Слушать', { exact: true }).click();
      await page.getByLabel('Пауза').waitFor();
      assert(!page.errors.length, page.errors.join());
    }
  },
  async 'голос на устройстве: читает с открытой страницы, подсвечивает, готовит вперёд'() {
    const page = await fresh(DESKTOP);
    await page.goto(server.url);
    await shelfReady(page);
    await addBook(page, { name: 'Voice.txt', mimeType: 'text/plain', buffer: Buffer.from('A quiet start\n\nA good captain studies the weather before he leaves the harbour. He checks the ropes and counts the barrels. In 1850, Mr. Brown paid $2.50 for a book.\n\nThe next morning he read it again, slowly, and wrote one line in the margin.') });
    await ready(page);
    await page.getByLabel('Слушать', { exact: true }).first().click();
    await page.getByRole('button', { name: 'Пусть читает Lume' }).click();
    await page.getByLabel('Образец: женский голос').waitFor();
    await page.locator('.voice-row', { hasText: 'Мужской' }).first().getByRole('button', { name: 'Выбрать' }).click();
    await page.getByTestId('player').waitFor();
    const seen = new Set();
    await page.exposeFunction('saw', (w) => seen.add(w));
    await page.evaluate(() => setInterval(() => { const r = [...(CSS.highlights.get('lume-voiced') ?? [])][0]; if (r) window.saw(r.toString()); }, 40));
    await page.waitForFunction(() => CSS.highlights.get('lume-voiced')?.size > 0, null, { timeout: 120_000 });
    for (let i = 0; i < 100 && !seen.has('harbour'); i++) await page.waitForTimeout(100);
    await page.getByLabel('Место в записи').fill('8');
    await page.waitForTimeout(3500);
    for (const w of ['captain', 'weather', 'harbour']) assert(seen.has(w), `Не подсветилось слово ${w}: ${[...seen]}`);
    await page.getByLabel('Запись', { exact: true }).click();
    await page.getByText('Озвучено до конца книги.').waitFor({ timeout: 60_000 });
    await page.getByRole('button', { name: 'Убрать голос' }).click();
    await page.getByRole('button', { name: 'Точно убрать озвученное' }).click();
    await page.getByRole('button', { name: 'Пусть читает Lume' }).waitFor();
    assert(!(await readAll(page, 'tracks')).length, 'Озвученное осталось');
    assert(!page.errors.length, page.errors.join());
  },
  async 'голос Gemini: озвучивает частями, останавливается на лимите и продолжает после него'() {
    if (!process.env.AUDIO) return console.log('   пропущено: нужна папка AUDIO');
    const page = await fresh(DESKTOP);
    const wav = (await readFile(join(process.env.AUDIO, 'debt.wav'))).toString('base64');
    const asked = [];
    let limit = false;
    await connectAi(page, server.url);
    await page.route('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash-tts:generateContent', (r) => {
      const headers = { 'access-control-allow-origin': '*' };
      const body = r.request().postDataJSON();
      asked.push(body.contents[0].parts[0].text);
      if (limit) return r.fulfill({ status: 429, headers, json: { error: { code: 429, status: 'RESOURCE_EXHAUSTED', details: [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }] } } });
      limit = true;
      return r.fulfill({ headers, json: { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/wav', data: wav } }] } }] } });
    });
    await page.goto(server.url);
    await shelfReady(page);
    const first = 'Young men starting in life should avoid running into debt. There is scarcely anything that drags a person down like debt. It is a slavish position to get in, yet we find many a young man, hardly out of his teens, running in debt. He meets a chum and says, “Look at this: I have got trusted for a new suit of clothes.” He seems to look upon the clothes as so much given to him.';
    const more = Array.from({ length: 60 }, (_, i) => `Paragraph ${i} keeps the book going with a few plain words about work, money and time, so that one request cannot hold all of it.`);
    await addBook(page, { name: 'Debt.txt', mimeType: 'text/plain', buffer: Buffer.from(['Chapter 1', first, 'Chapter 2', ...more].join('\n\n')) });
    await page.getByLabel('Слушать', { exact: true }).first().click();
    await page.getByRole('button', { name: 'Пусть читает Lume' }).click();
    await page.locator('.voice-row', { hasText: 'тёплый' }).getByRole('button', { name: 'Выбрать' }).click();
    await page.waitForFunction(() => CSS.highlights.get('lume-voiced')?.size > 0, null, { timeout: 90_000 });
    await page.getByText(/Бесплатный лимит Gemini на сегодня закончился\. Продолжу (завтра )?после \d\d:\d\d/).waitFor();
    assert(asked[0].includes(first) && asked[0].length < 4700 && asked.length === 2, `Запросов ${asked.length}, длина ${asked[0].length}`);
    const made = (await readAll(page, 'tracks')).length;
    assert(made >= 1, 'Озвученное не сохранилось');
    limit = false;
    await page.goto(`${server.url}#/`);
    await page.reload();
    await shelfReady(page);
    await page.waitForTimeout(500);
    for (let i = 0; i < 60 && asked.length < 3; i++) await page.waitForTimeout(200);
    assert(asked[2] === asked[1], 'После перезапуска Lume не продолжила с того же места');
    assert(!page.errors.length, page.errors.join());
  },
  async 'книгу можно перетащить в окно'() {
    const page = await fresh(DESKTOP);
    await page.goto(server.url);
    await shelfReady(page);
    const data = [...new TextEncoder().encode('My dropped book\n\nIt was a quiet morning. The reader opened the window and smiled.')];
    const dt = await page.evaluateHandle((d) => { const t = new DataTransfer(); t.items.add(new File([new Uint8Array(d)], 'Dropped.txt', { type: 'text/plain' })); return t; }, data);
    await page.dispatchEvent('main', 'dragenter', { dataTransfer: dt });
    await page.getByText('Отпустите файл здесь').waitFor();
    await page.dispatchEvent('main', 'drop', { dataTransfer: dt });
    await ready(page);
    assert((await visible(page)).includes('quietmorning'), 'Книга не открылась');
    await page.goto(`${server.url}#/`);
    await page.waitForFunction(() => document.querySelectorAll('.book').length === 8);
  },
  async 'резервная копия переносит место чтения на другое устройство'() {
    const a = await fresh();
    const id = await alone(a, books[0]);
    await a.keyboard.press('ArrowRight');
    await a.keyboard.press('ArrowRight');
    await a.waitForTimeout(400);
    const mine = async (p) => JSON.stringify((await readAll(p, 'progress')).find((x) => x.bookId === id));
    const was = await mine(a);
    await a.goto(`${server.url}#/settings`);
    const [download] = await Promise.all([a.waitForEvent('download'), a.getByText('Сохранить копию').click()]);
    const file = join(tmpdir(), `lume-place-${process.pid}.lume`);
    await download.saveAs(file);
    const b = await fresh();
    await b.goto(server.url);
    await shelfReady(b);
    await b.goto(`${server.url}#/settings`);
    await b.getByTestId('backup-input').setInputFiles(file);
    await b.getByText('Восстановлено: 1 книга').waitFor();
    assert((await mine(b)) === was, 'Прогресс не совпал');
  },
  async 'файл Lume.html работает двойным щелчком, с переводом'() {
    const page = await fresh(DESKTOP);
    await page.goto(pathToFileURL(join(ROOT, 'dist-single/index.html')).href);
    await shelfReady(page);
    await openWalden(page);
    await tap(page, 'labor');
    await page.getByTestId('sentence-ru').filter({ hasText: /лесу/ }).waitFor({ timeout: 40_000 });
    if (process.env.AUDIO) {
      const { id } = (await readAll(page, 'books')).find((b) => b.fileName === 'money.epub');
      await page.goto(`${page.url().split('#')[0]}#/listen/${id}`);
      await ready(page);
      await page.getByTestId('audio-input').setInputFiles([join(process.env.AUDIO, 'learn.mp3')]);
      await page.getByText('Текст и голос идут вместе').waitFor({ timeout: 90_000 });
    }
    await page.reload();
    await ready(page);
    assert(!page.errors.length, page.errors.join());
  },
};

const only = process.env.ONLY;
const results = await Promise.all(Object.entries(tests).filter(([n]) => !only || n.includes(only)).map(async ([name, fn]) => {
  const t = Date.now();
  try {
    await fn();
    console.log(`✓ ${name} (${((Date.now() - t) / 1000).toFixed(1)} с)`);
    return true;
  } catch (e) {
    console.log(`✗ ${name}\n   ${e.message.split('\n').slice(0, 6).join('\n   ')}`);
    return false;
  }
}));
await browser.close();
server.stop();
process.exit(results.every(Boolean) ? 0 : 1);
