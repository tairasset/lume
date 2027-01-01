import { describe, expect, it } from 'vitest';
import { phonemize } from 'phonemizer';
import { pronounce, spell } from '../src/voice/phonemes';

const espeak = async (t: string) => (await phonemize(t, 'en-us')).join(' ');
describe('чтение вслух', () => {
  it('каждому слову достаются свои фонемы, пунктуация остаётся', async () => {
    const text = 'In 1850, Mr. Barnum said: “Don’t run into debt—ever!” He paid $2.50, or 15% of it.';
    const said = await pronounce(text, espeak);
    const words = said.map((s) => text.slice(s.start, s.end));
    expect(words).toEqual(['In', '1850', 'Mr.', 'Barnum', 'said', 'Don’t', 'run', 'into', 'debt', 'ever', 'He', 'paid', '$2.50', 'or', '15%', 'of', 'it']);
    const all = said.map((s) => s.phonemes).join('');
    expect(all).toMatch(/,.*: ?“.*—.*!”.*,.*\.$/);
    expect(all).toContain('mˈɪstɚ');
    expect(said[1]!.phonemes).toMatch(/eɪt\S+ fˈɪfti/);
  });
  it('читает числа по-человечески', () => {
    expect([spell('1905'), spell('1900'), spell('$1'), spell('1,250'), spell('3.14'), spell('10:05')]).toEqual(['19 oh 5', '19 hundred', '1 dollar', '1250', '3 point 1 4', '10 oh 5']);
  });
});

describe('голос Gemini', () => {
  it('узнаёт дневной лимит и ждёт полуночи в Калифорнии', async () => {
    const { limitOf, nextReset } = await import('../src/voice/gemini');
    const now = Date.UTC(2027, 0, 2, 7, 30);
    expect(new Date(nextReset(new Date(now))).toISOString()).toBe('2027-01-02T08:01:00.000Z');
    expect(limitOf({ error: { details: [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }] } }, now).daily).toBe(true);
    const minute = limitOf({ error: { details: [{ violations: [{ quotaId: 'GenerateRequestsPerMinutePerProjectPerModel' }] }, { retryDelay: '21s' }] } }, now);
    expect([minute.daily, minute.until - now]).toEqual([false, 22_000]);
  });
  it('режет общий звук на части в тишине между ними', async () => {
    const { cut } = await import('../src/voice/gemini');
    const { pieces } = await import('../src/voice/pieces');
    const { makeBlock } = await import('../src/core/text');
    const text = Array.from({ length: 6 }, (_, i) => `The ${['first', 'second', 'third', 'fourth', 'fifth', 'sixth'][i]} paragraph talks about patience, steady work and honest trade, because a careful merchant who keeps his word will prosper while the clever gambler loses everything before winter arrives, and his neighbours remember it for many years.`);
    const chapter = { bookId: 'b', index: 2, id: 'c2', title: 'One', chars: 0, blocks: text.map((t, i) => makeBlock(`c2.b${i}`, 'p', t, [], 'en')) };
    const list = pieces([chapter]);
    expect(list.length).toBeGreaterThan(1);
    const heard = text.join(' ').toLowerCase().replace(/[^a-z ]/g, '').split(' ').map((w, i) => ({ text: w, from: i * 300, to: i * 300 + 250 }));
    const made = cut(list, chapter, new Float32Array(24 * heard.length * 300), heard);
    expect(made.reduce((n, m) => n + m.words.length, 0)).toBe(heard.length);
    for (const m of made) {
      expect(m.words[0]!.from).toBeLessThan(400);
      expect(Math.abs(m.pcm.length / 24 - m.words.at(-1)!.to)).toBeLessThan(400);
      for (const w of m.words) expect(m.piece.lines.some((l) => l.block === w.block && w.start >= l.from && w.end <= l.from + l.text.length)).toBe(true);
    }
  });
});
