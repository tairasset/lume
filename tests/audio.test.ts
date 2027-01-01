import { describe, expect, it } from 'vitest';
import { align, bookWords, type HeardWord } from '../src/audio/align';
import { pack, unpack } from '../src/audio/sync';
import { makeBlock } from '../src/core/text';
import type { Chapter } from '../src/core/model';

const TEXT = [
  'Money is in some respects like fire. It is a very excellent servant but a terrible master.',
  'When you have it mastering you, when interest is constantly piling up against you, it will keep you down in the worst kind of slavery.',
  'But let money work for you, and you have the most devoted servant in the world. It is no eye servant.',
  'There is nothing animate or inanimate that will work so faithfully as money when placed at interest, well secured.',
];
const chapter = (texts: string[]): Chapter => ({ bookId: 'b', index: 0, id: 'c0', title: '', chars: 0, blocks: texts.map((t, i) => makeBlock(`c0.b${i}`, 'p', t, [], 'en')) });
const say = (text: string, from = 0): HeardWord[] => text.toLowerCase().replace(/[^a-z ]/g, '').split(' ').filter(Boolean).map((w, i) => ({ text: w, from: from + i * 300, to: from + i * 300 + 250 }));

describe('сопоставление записи с текстом', () => {
  const words = bookWords([chapter(TEXT)]);
  it('находит каждое слово и время, несмотря на вступление и ошибки распознавания', () => {
    const intro = say('this is a librivox recording read by someone for free');
    const spoken = say(TEXT.join(' ').replace('terrible', 'terribull').replace('devoted ', ''), 10_000);
    const out = align(words, [...intro, ...spoken]);
    expect(out).toHaveLength(words.length);
    expect(out[0]).toMatchObject({ block: 0, start: 0, end: 5, from: 10_000 });
    for (let i = 1; i < out.length; i++) expect(out[i]!.from).toBeGreaterThanOrEqual(out[i - 1]!.from);
    expect(unpack(pack(out))).toEqual(out);
  });
  it('не размечает то, чего диктор не читал', () => {
    const out = align(words, say(`${TEXT[0]} ${TEXT[1]} ${TEXT[3]}`));
    expect(new Set(out.map((w) => w.block))).toEqual(new Set([0, 1, 3]));
  });
  it('чужую запись не размечает вовсе', () => {
    expect(align(words, say('call me ishmael some years ago never mind how long precisely having little or no purse and nothing particular to interest me on shore'.repeat(3)))).toHaveLength(0);
  });
});
