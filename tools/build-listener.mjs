/**
 * Собирает распознаватель речи для сопоставления аудио с книгой в public/lume-data/listener-N.js.
 * Модель: NVIDIA NeMo stt_en_conformer_ctc_small (CC BY 4.0), сборка ONNX из sherpa-onnx; движок: ONNX Runtime Web (MIT).
 * Запуск: node tools/build-listener.mjs <папка с model.int8.onnx и tokens.txt>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { rolldown } from 'rolldown';

const src = process.argv[2];
const ort = 'node_modules/onnxruntime-web/dist/';
const bundle = await rolldown({
  input: 'src/audio/worker.ts', platform: 'browser',
  resolve: { alias: { 'onnxruntime-web/wasm': join(process.cwd(), ort, 'ort.wasm.bundle.min.mjs') } },
});
// Обычный скрипт, а не модуль: страница, открытая с диска, модульный поток не запускает.
const { output } = await bundle.generate({ format: 'iife', minify: true, codeSplitting: false });
const worker = output[0].code.replaceAll('import.meta.url', 'self.location.href');
if (/import\.meta|^export /m.test(worker)) throw new Error('В потоке остался код модуля');
const parts = {
  worker: gzipSync(worker, { level: 9 }),
  wasm: gzipSync(readFileSync(ort + 'ort-wasm-simd-threaded.wasm'), { level: 9 }),
  model: gzipSync(readFileSync(join(src, 'model.int8.onnx')), { level: 9 }),
  tokens: gzipSync(readFileSync(join(src, 'tokens.txt'), 'utf8').trimEnd(), { level: 9 }),
};
const blob = Buffer.concat(Object.values(parts));
const sizes = Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, v.length]));
const step = 12 * 1024 * 1024; // кратно 3: base64 частей разбирается отдельно
const count = Math.ceil(blob.length / step);
for (let i = 0; i < count; i++) {
  const head = JSON.stringify({ part: i, parts: count, sizes });
  writeFileSync(`public/lume-data/listener-${i + 1}.js`, `self.__lumePack(${head},"${blob.subarray(i * step, (i + 1) * step).toString('base64')}")`);
}
console.log(sizes, count, output.length);
