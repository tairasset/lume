/**
 * Собирает голоса Kokoro в public/lume-data/speaker-N.js.
 * Модель: hexgrad/Kokoro-82M v1.0 (Apache-2.0), сборка int8 из kokoro-onnx, к ней добавлен выход «duration» (длительность каждой фонемы).
 * Добавить выход (Python, пакет onnx): узел Cast из выхода узла /encoder/Clip в float с именем duration.
 * Запуск: node tools/build-speaker.mjs <model.onnx> <config.json Kokoro> <папка с голосами .bin>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { rolldown } from 'rolldown';

const [model, config, voices] = process.argv.slice(2);
const ort = 'node_modules/onnxruntime-web/dist/';
const bundle = await rolldown({
  input: 'src/voice/worker.ts', platform: 'browser',
  resolve: { alias: { 'onnxruntime-web/wasm': join(process.cwd(), ort, 'ort.wasm.bundle.min.mjs') } },
});
// Обычный скрипт, а не модуль: страница, открытая с диска, модульный поток не запускает.
const { output } = await bundle.generate({ format: 'iife', minify: true, codeSplitting: false });
const worker = output[0].code.replaceAll('import.meta.url', 'self.location.href');
if (/import\.meta|^export /m.test(worker)) throw new Error('В потоке остался код модуля');
const zip = (d) => gzipSync(d, { level: 9 });
const parts = {
  worker: zip(worker),
  wasm: zip(readFileSync(ort + 'ort-wasm-simd-threaded.wasm')),
  vocab: zip(JSON.stringify(JSON.parse(readFileSync(config)).vocab)),
  ...Object.fromEntries(['af_heart', 'am_michael'].map((v) => [v, zip(readFileSync(join(voices, `${v}.bin`)))])),
  model: zip(readFileSync(model)),
};
const blob = Buffer.concat(Object.values(parts));
const sizes = Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, v.length]));
const step = 12 * 1024 * 1024; // кратно 3: base64 частей разбирается отдельно
const count = Math.ceil(blob.length / step);
for (let i = 0; i < count; i++) {
  const head = JSON.stringify({ part: i, parts: count, sizes });
  writeFileSync(`public/lume-data/speaker-${i + 1}.js`, `self.__lumePack(${head},"${blob.subarray(i * step, (i + 1) * step).toString('base64')}")`);
}
console.log(sizes, count, output.length);
