import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Две сборки: dist/ — PWA для телефона (нужен HTTPS), dist-single/ — один файл,
// который на Windows открывается двойным щелчком без сервера.
export default defineConfig(({ mode }) => {
  const single = mode === 'single';
  return {
    base: './',
    define: { __SINGLE__: JSON.stringify(single) },
    build: { outDir: single ? 'dist-single' : 'dist', target: 'es2022' },
    plugins: [
      react(),
      single
        ? viteSingleFile()
        : VitePWA({
            registerType: 'autoUpdate',
            injectRegister: null,
            includeAssets: ['icon-180.png'],
            workbox: {
              globPatterns: ['**/*.{js,css,html,woff2,png,svg,jpg,webp,bin,epub,wasm}'], globIgnores: ['lume-data/**'], maximumFileSizeToCacheInBytes: 12e6,
              // Модель переводчика (34 МБ) сохраняется при первом переводе и дальше работает офлайн.
              runtimeCaching: [{ urlPattern: /\/lume-data\//, handler: 'CacheFirst', options: { cacheName: 'lume-data', expiration: { maxEntries: 40 } } }],
            },
            manifest: {
              name: 'Lume', short_name: 'Lume', lang: 'ru',
              description: 'Чтение и знания',
              display: 'standalone', start_url: './', scope: './',
              background_color: '#10211b', theme_color: '#10211b',
              icons: [
                { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
                { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
                { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
              ],
            },
          }),
    ],
  };
});
