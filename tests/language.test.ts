// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { GRADES, grade, intervals, newCard, notesMarkdown, wordsCsv } from '../src/core/knowledge';
import type { Word } from '../src/core/model';
import { lemmas, loadDictionary, lookup, phraseAt } from '../src/translate/dictionary';

let d: Awaited<ReturnType<typeof loadDictionary>>;
beforeAll(async () => {
  vi.stubGlobal('fetch', async () => new Response(readFileSync('src/assets/dictionary.bin')));
  d = await loadDictionary();
});
const lemma = (w: string) => lookup(d, w)?.lemma;

describe('словарь', () => {
  it('находит начальную форму', () => {
    const want: Record<string, string> = {
      gave: 'give', went: 'go', children: 'child', running: 'running', habits: 'habit', studies: 'study', stopped: 'stop', making: 'making',
      hoped: 'hope', bigger: 'big', churches: 'church', improved: 'improved', carried: 'carry', slipping: 'slip', rattled: 'rattle', seeped: 'seep',
    };
    const got = Object.fromEntries(Object.keys(want).map((w) => [w, lemma(w)]));
    for (const w of Object.keys(want)) expect([want[w], ...lemmas(w)], w).toContain(got[w]);
    for (const w of ['gave', 'went', 'children', 'habits', 'studies', 'stopped', 'hoped', 'carried', 'seeped']) expect(got[w], w).toBe(want[w]);
  });
  it('видит выражение целиком, в том числе разорванное', () => {
    const at = (s: string, w: string) => phraseAt(d, s, s.indexOf(w))?.phrase;
    expect(at('He gave up smoking.', 'gave')).toBe('give up');
    expect(at('He gave up smoking.', 'up')).toBe('give up');
    expect(at('He gave the whole idea up at last.', 'gave')).toBe('give up');
    expect(at('The change took place quickly.', 'place')).toBe('take place');
    expect(at('He ate. Up there it was cold.', 'ate')).toBeUndefined();
  });
});

describe('знания', () => {
  const word: Word = {
    id: 'give up', term: 'give up', ipa: '', here: 'бросил', senses: ['оставить'], sentence: 'He gave up.', at: [3, 10], sentenceRu: 'Он бросил.',
    bookId: 'b', chapter: 0, spot: { blockId: 'c0.b0', offset: 0 }, card: newCard(), createdAt: 0, updatedAt: 0,
  };
  it('интервалы растут вместе с оценкой, карточка переживает сохранение', () => {
    const now = new Date(1_800_000_000_000);
    const due = GRADES.map(([g]) => grade(word, g, now).card.due);
    expect([...due].sort((a, b) => a - b)).toEqual(due);
    const saved = structuredClone(grade(word, GRADES[2]![0], now));
    const again = grade(saved, GRADES[2]![0], new Date(saved.card.due));
    expect(again.card.due - saved.card.due).toBeGreaterThan(86_400_000);
    expect(intervals(word, now)).toHaveLength(4);
  });
  it('выгрузка в Markdown и CSV', () => {
    const md = notesMarkdown([{ id: '1', bookId: 'b', chapter: 0, start: word.spot, end: word.spot, quote: 'Q', text: 'моё', kind: 'thought', color: 'gold', page: 7, createdAt: 0, updatedAt: 0 }], new Map());
    expect(md).toContain('## Мысль, стр. 7\n\n> Q\n\nмоё');
    expect(wordsCsv([{ ...word, here: '=1+1 "x"' }])).toContain(`"'=1+1 ""x"""`);
  });
});
