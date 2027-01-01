/** Английский текст → фонемы Kokoro. Правила чтения сокращений, лет и денег повторяют kokoro-js (Apache-2.0). */
export type Espeak = (text: string) => Promise<string>;
/** Кусок фонем и место в предложении, которому он отвечает. */
export interface Said { phonemes: string; start: number; end: number }

const year = (s: string) => {
  const n = parseInt(s.slice(0, 4), 10);
  const tail = s.endsWith('s') ? 's' : '';
  if (n < 1100 || n % 1000 < 10) return s;
  const [a, b] = [s.slice(0, 2), parseInt(s.slice(2, 4), 10)];
  if (n % 1000 < 100) return `${a} ${b}${tail}`;
  return b === 0 ? `${a} hundred${tail}` : b < 10 ? `${a} oh ${b}${tail}` : `${a} ${b}${tail}`;
};
const clock = (s: string) => { const [h, m] = s.split(':').map(Number) as [number, number]; return m === 0 ? `${h} o'clock` : m < 10 ? `${h} oh ${m}` : `${h} ${m}`; };
const money = (s: string) => {
  const unit = s[0] === '$' ? 'dollar' : 'pound';
  const [whole = '', part] = s.slice(1).split('.');
  const many = whole === '1' ? '' : 's';
  if (!part) return `${whole} ${unit}${many}`;
  const c = parseInt(part.padEnd(2, '0'), 10);
  return `${whole} ${unit}${many} and ${c} ${s[0] === '$' ? (c === 1 ? 'cent' : 'cents') : c === 1 ? 'penny' : 'pence'}`;
};
const SHORT: Record<string, string> = { 'mr.': 'Mister', 'mrs.': 'Missus', 'ms.': 'Miss', 'dr.': 'Doctor', 'st.': 'Saint', 'etc.': 'et cetera', 'vs.': 'versus', 'prof.': 'Professor', 'e.g.': 'for example', 'i.e.': 'that is' };

/** Как прочитать одно слово, написанное не буквами. */
export function spell(word: string): string {
  const short = SHORT[word.toLowerCase()];
  if (short) return short;
  return word.replace(/[’‘]/g, "'")
    .replace(/[$£]\d[\d,]*(?:\.\d+)?/g, (s) => money(s.replace(/,/g, '')))
    .replace(/\b\d{1,2}:[0-5]\d\b/g, clock)
    .replace(/(?<![\d,.])\d{4}s?\b(?![,.]\d)/g, year)
    .replace(/(?<=\d),(?=\d{3})/g, '')
    .replace(/(\d+)\.(\d+)/g, (_, a: string, b: string) => `${a} point ${b.split('').join(' ')}`)
    .replace(/(?<=\d)[-–](?=\d)/g, ' to ').replace(/%/g, ' percent').replace(/&/g, ' and ');
}

const fix = (p: string) => p.replace(/kəkˈoːɹoʊ/g, 'kˈoʊkəɹoʊ').replace(/ʲ/g, 'j').replace(/r/g, 'ɹ').replace(/x/g, 'k').replace(/ɬ/g, 'l')
  .replace(/(?<=[a-zɹː])(?=hˈʌndɹɪd)/g, ' ').replace(/ z(?=[;:,.!?—…"“” ]|$)/g, 'z').replace(/(?<=nˈaɪn)ti(?!ː)/g, 'di');

/** Знаки, которые Kokoro слышит как паузу и интонацию. */
const MARK: Record<string, string> = { '“': '“', '”': '”', '"': '"', '—': '—', '–': '—', '…': '…', '(': '(', ')': ')', ',': ',', '.': '.', ';': ';', ':': ':', '!': '!', '?': '?' };

/**
 * Предложение делится на отрезки между знаками, каждый читается целиком: так сохраняются слабые формы и связки.
 * Затем фонемы отрезка раскладываются по словам.
 */
export async function pronounce(text: string, espeak: Espeak): Promise<Said[]> {
  const out: Said[] = [];
  const words = Array.from(text.matchAll(/\S+/g), (m) => ({ raw: m[0], at: m.index }));
  interface Piece { say: string; start: number; end: number; count?: number }
  let run: Piece[] = [];
  const space = () => { const last = out[out.length - 1]; if (last && !/\s$/.test(last.phonemes)) last.phonemes += ' '; };
  const flush = async () => {
    if (!run.length) return;
    const said = fix((await espeak(run.map((r) => r.say).join(' '))).trim()).split(/\s+/).filter(Boolean);
    if (said.length) {
      // Обычно слов столько же. Иначе узнаём, сколько их у каждого: «1850» читается двумя.
      if (said.length !== run.length) for (const r of run) r.count = Math.max(1, (await espeak(r.say)).trim().split(/\s+/).length);
      const total = run.reduce((n, r) => n + (r.count ?? 1), 0);
      let seen = 0;
      for (const r of run) {
        const a = Math.round((seen / total) * said.length);
        seen += r.count ?? 1;
        const b = Math.round((seen / total) * said.length);
        if (b <= a) { const last = out[out.length - 1]; if (last) last.end = r.end; continue; }
        space();
        out.push({ phonemes: said.slice(a, b).join(' '), start: r.start, end: r.end });
      }
    }
    run = [];
  };
  const mark = (m: string) => {
    const last = out[out.length - 1];
    if (last) last.phonemes += m; else out.push({ phonemes: m, start: 0, end: 0 });
  };
  for (const { raw, at } of words) {
    // Тире и многоточие внутри «слова» тоже паузы: one—two.
    for (const part of raw.matchAll(/[—–…]+|(?:[^—–…])+/g)) {
      const s = part[0];
      const from = at + part.index;
      if (/^[—–…]/.test(s)) { await flush(); mark(MARK[s[0]!]!); continue; }
      const lead = /^[^\p{L}\p{N}$£]*/u.exec(s)![0];
      const body = s.slice(lead.length);
      if (!body) { await flush(); for (const c of lead) if (MARK[c]) mark(MARK[c]); continue; }
      const whole = SHORT[body.toLowerCase()] ? body : undefined;
      const tail = whole ? '' : /[^\p{L}\p{N}%]*$/u.exec(body)![0];
      const core = tail ? body.slice(0, -tail.length) : body;
      const open = [...lead].filter((c) => MARK[c]);
      if (open.length) { await flush(); space(); for (const c of open) mark(MARK[c]!); }
      run.push({ say: spell(core), start: from + lead.length, end: from + lead.length + core.length });
      const close = [...tail].filter((c) => MARK[c]);
      if (close.length) { await flush(); for (const c of close) mark(MARK[c]!); }
    }
  }
  await flush();
  return out.filter((s) => s.phonemes.trim());
}
