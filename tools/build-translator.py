"""Собирает офлайн-переводчик EN→RU в public/lume-data/translator-N.js.

Модель: Mozilla Firefox Translations (MPL-2.0), движок: bergamot-translator (MPL-2.0).
Запуск из папки app: python tools/build-translator.py <папка с model/lex/vocab .gz>
Скрипты, а не .bin: страница, открытая с диска, не может прочитать соседний файл иначе.
"""
import base64, gzip, json, pathlib, sys

src = pathlib.Path(sys.argv[1])
eng = pathlib.Path('node_modules/@browsermt/bergamot-translator/worker')
worker = (eng / 'translator-worker.js').read_text('utf8')
old = "await self.fetch(new URL('./bergamot-translator-worker.wasm', self.location))"
assert worker.count(old) == 1
worker = worker.replace(old, "new Response(self.__wasm, {headers: {'Content-Type': 'application/wasm'}})")
old = "self.importScripts('bergamot-translator-worker.js')"
assert worker.count(old) == 1
worker = worker.replace(old, '(0, eval)(self.__glue)')
parts = {
    'worker': gzip.compress(worker.encode(), 9, mtime=0),
    'glue': gzip.compress((eng / 'bergamot-translator-worker.js').read_bytes(), 9, mtime=0),
    'wasm': gzip.compress((eng / 'bergamot-translator-worker.wasm').read_bytes(), 9, mtime=0),
    'model': (src / 'model.enru.intgemm.alphas.bin.gz').read_bytes(),
    'lex': (src / 'lex.50.50.enru.s2t.bin.gz').read_bytes(),
    'vocab': (src / 'vocab.enru.spm.gz').read_bytes(),
}
blob = b''.join(parts.values())
sizes = {k: len(v) for k, v in parts.items()}
out = pathlib.Path('public/lume-data')
step = 12 * 1024 * 1024  # кратно 3, чтобы base64 частей можно было разбирать отдельно
chunks = [blob[i:i + step] for i in range(0, len(blob), step)]
for i, c in enumerate(chunks):
    head = json.dumps({'part': i, 'parts': len(chunks), 'sizes': sizes})
    (out / f'translator-{i + 1}.js').write_text(f'self.__lumePack({head},"{base64.b64encode(c).decode()}")', 'ascii')
print(sizes, len(chunks))
