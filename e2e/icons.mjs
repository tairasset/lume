// Рисует иконки приложения в public/. Запуск: node e2e/icons.mjs
import { chromium } from 'playwright';
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="100%" height="100%"><rect width="512" height="512" fill="#10211b"/><path d="M256 366c-34-26-78-34-126-30V188c48-4 92 6 126 32 34-26 78-36 126-32v148c-48-4-92 4-126 30z" fill="#f6efe2"/><path d="M256 222v142" stroke="#10211b" stroke-width="8"/><circle cx="256" cy="146" r="24" fill="#e8b75e"/></svg>`;
const b = await chromium.launch({ executablePath: process.env.CHROME });
for (const s of [180, 192, 512]) {
  const p = await b.newPage({ viewport: { width: s, height: s } });
  await p.setContent(`<body style="margin:0;height:100vh">${svg}</body>`);
  await p.screenshot({ path: `public/icon-${s}.png` });
}
await b.close();
