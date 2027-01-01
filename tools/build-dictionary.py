"""Готовит src/assets/dictionary.bin из англо-русского словаря Мюллера (7-е изд., пакет mueller7-dict, GPL-2.0+).

Запуск: python tools/build-dictionary.py <папка dictd с mueller7.dict.dz и mueller7.index>
Формат: gzip, две части через \\f. Слова: word \\t [ipa, [[часть речи, [значение, ...]], ...]].
Выражения: phrase \\t перевод.
"""
import gzip, json, pathlib, re, sys
from functools import reduce

src = pathlib.Path(sys.argv[1])
raw = gzip.decompress((src / 'mueller7.dict.dz').read_bytes())
B = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
num = lambda s: reduce(lambda a, c: a * 64 + B.index(c), s, 0)
POS = {'n': 'сущ.', 'v': 'гл.', 'a': 'прил.', 'adv': 'нареч.', 'prep': 'предл.', 'cj': 'союз', 'interj': 'межд.', 'pron': 'мест.', 'num': 'числ.', 'pl': 'мн. ч.'}
CYR = re.compile('[а-яё]', re.I)
PHRASE = re.compile(r"^((?:to |a |an |the )?[A-Za-z][A-Za-z'\- ]*?)(?:\s*\([^)]*\))?\s+((?:[а-я]\)\s*)?(?:_[А-Яа-я\-]+\.\s*)*[(]?[а-яё].*)$")
words, phrases = {}, {}


def ipa(s):
    return s.replace('ɛɪ', 'eɪ').replace('ɜ:', 'ɜː').replace('ɜ', 'ə').replace('ɘ', 'ɔ').replace(':', 'ː').replace('↗', 'ˈ').replace('↘', 'ˌ')


def tidy(s):
    s = re.sub(r'_(pl|attr|predic|refl|pass)\.', '', s)
    s = re.sub(r'_([А-Яа-яA-Za-z\-]+\.?)', r'\1', s)
    return re.sub(r'\s+', ' ', s).strip(' ;,.')


def add_phrase(p, g, head):
    p = re.sub(r'\b(smb|smth)\.?', '', p.lower())
    p = re.sub(r"^(to|a|an|the) ", '', re.sub(r'\s+', ' ', p).strip(" '-"))
    g = tidy(re.sub(r'^[а-я]\)\s*', '', g))
    if 2 <= len(p.split()) <= 5 and CYR.search(g) and len(g) < 160:
        old = phrases.get(p)
        # Фразовый глагол полнее всего описан в статье самого глагола.
        if not old or (p.split()[0] == head and not old[1]):
            phrases[p] = (g, p.split()[0] == head)


for line in (src / 'mueller7.index').read_text('utf8').splitlines():
    word, off, size = line.split('\t')
    if word.startswith('00-'):
        continue
    text = raw[num(off):num(off) + num(size)].decode()
    body = re.sub(r'\s+', ' ', text.split('\n', 1)[1] if '\n' in text else '').strip()
    sound = re.search(r'\[([^\]]+)\]', body)
    sound = ipa(sound[1]) if sound else ''
    ref = re.search(r'_(?:p|p-p|pl|pres-p|comp|superl|p\. _и _p-p)\. от ([a-z]+)', body) or re.search(r'(?:^|\] )(?:_\S+ )*= ([a-z\-]+)', body)
    body = re.sub(r'\[[^\]]*\]', '', body)
    groups = []
    pos = ''
    # Делим на значения: "1)", "2)", "1.", "_I". Пробела после номера может не быть.
    for chunk in re.split(r'\s*(?:\b\d+\)\s*|(?:^|(?<=\s))\d+\.\s|(?:^|(?<=\s))_[IVX]+\b)', ' ' + body):
        m = re.match(r'\s*_([a-z\-]+)\.\s*', chunk)
        if m and m[1] in POS and not (m[1] == 'pl' and pos):
            pos = POS[m[1]]
            chunk = chunk[m.end():]
        segs = [s.strip() for s in re.split(r';|:\s(?=[a-zA-Z])', chunk) if s.strip()]
        gloss = []
        phr = None
        for s in segs:
            p = PHRASE.match(s)
            if p:
                phr = p[1]
                add_phrase(phr, p[2], word.lower())
            elif re.match(r'[а-я]\)', s) and phr:
                key = re.sub(r'^(to|a|an|the) ', '', phr.lower())
                if key in phrases and len(phrases[key][0]) < 90:
                    phrases[key] = (phrases[key][0] + '; ' + tidy(s[2:]), phrases[key][1])
            elif CYR.search(s) and not phr:
                gloss.append(s)
        g = tidy(re.split(r'; (?=[A-Za-z(])', '; '.join(gloss))[0])
        if g and CYR.search(g) and not re.match(r'\([a-z]', g) and not re.search(r'(^|\s|\()(от|=) [a-z]+( [I\d]+)?$', g):
            if not groups or groups[-1][0] != pos:
                groups.append([pos, []])
            groups[-1][1].append(g[:220])
    key = word.lower()
    entry = [sound, groups[:8]] + ([ref[1]] if ref else [])
    if (groups or ref) and (key not in words or len(json.dumps(words[key])) < len(json.dumps(entry))):
        words[key] = entry

dump = lambda o: json.dumps(o, ensure_ascii=False, separators=(',', ':'))
out = '\n'.join(f'{k}\t{dump(v)}' for k, v in sorted(words.items())) + '\f' + '\n'.join(f'{k}\t{v[0]}' for k, v in sorted(phrases.items()))
data = gzip.compress(out.encode(), 9, mtime=0)
pathlib.Path('src/assets/dictionary.bin').write_bytes(data)
print(len(words), 'слов,', len(phrases), 'выражений,', len(data), 'байт')
for w in ['give', 'habit', 'gave', 'compelling', 'run', 'children', 'went', 'slight', 'glamor', 'better']:
    print(w, dump(words.get(w))[:420])
for p in ['give up', 'run out', 'turn out', 'look after', 'break off', 'on purpose', 'take place', 'put off', 'carry on', 'figure out']:
    print(p, '→', phrases.get(p))
