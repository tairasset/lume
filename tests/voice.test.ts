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
