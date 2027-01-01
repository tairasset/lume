/**
 * Признаки звука для распознавателя: 80 логарифмов энергии по шкале мел, шаг 10 мс.
 * Повторяет Kaldi fbank (окно Povey, 25 мс), на котором проверена модель.
 */
export const RATE = 16000;
export const BINS = 80;
const SIZE = 400;
const SHIFT = 160;
const FFT = 512;

const win = Float64Array.from({ length: SIZE }, (_, i) => (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (SIZE - 1))) ** 0.85);
const mel = (hz: number) => 1127 * Math.log(1 + hz / 700);
const filters = (() => {
  const low = mel(20);
  const step = (mel(RATE / 2) - low) / (BINS + 1);
  return Array.from({ length: BINS }, (_, b) => {
    const [l, c, r] = [low + b * step, low + (b + 1) * step, low + (b + 2) * step];
    let first = -1;
    const w: number[] = [];
    for (let k = 0; k < FFT / 2; k++) {
      const m = mel((k * RATE) / FFT);
      if (m <= l || m >= r) continue;
      if (first < 0) first = k;
      w.push(m <= c ? (m - l) / (c - l) : (r - m) / (r - c));
    }
    return { first, w: Float64Array.from(w) };
  });
})();

const cos = Float64Array.from({ length: FFT / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / FFT));
const sin = Float64Array.from({ length: FFT / 2 }, (_, i) => -Math.sin((2 * Math.PI * i) / FFT));
const order = Uint16Array.from({ length: FFT }, (_, i) => { let r = 0; for (let b = 0; b < 9; b++) r |= ((i >> b) & 1) << (8 - b); return r; });

function fft(re: Float64Array, im: Float64Array): void {
  for (let i = 0; i < FFT; i++) {
    const j = order[i]!;
    if (j > i) { const t = re[i]!; re[i] = re[j]!; re[j] = t; }
  }
  im.fill(0);
  for (let size = 2; size <= FFT; size *= 2) {
    const half = size / 2;
    const jump = FFT / size;
    for (let s = 0; s < FFT; s += size) {
      for (let k = 0; k < half; k++) {
        const c = cos[k * jump]!, n = sin[k * jump]!;
        const a = s + k, b = a + half;
        const x = re[b]! * c - im[b]! * n;
        const y = re[b]! * n + im[b]! * c;
        re[b] = re[a]! - x; im[b] = im[a]! - y;
        re[a] = re[a]! + x; im[a] = im[a]! + y;
      }
    }
  }
}

/** Возвращает [BINS × кадры], каждая полоса приведена к нулевому среднему и единичному разбросу. */
export function fbank(x: Float32Array): { data: Float32Array; frames: number } {
  const frames = Math.max(1, Math.floor((x.length + SHIFT / 2) / SHIFT));
  const data = new Float32Array(BINS * frames);
  const re = new Float64Array(FFT), im = new Float64Array(FFT);
  const at = (i: number) => { while (i < 0 || i >= x.length) i = i < 0 ? -i - 1 : 2 * x.length - 1 - i; return x[i]! * 32768; };
  for (let f = 0; f < frames; f++) {
    const from = f * SHIFT + SHIFT / 2 - SIZE / 2;
    let mean = 0;
    for (let i = 0; i < SIZE; i++) mean += re[i] = at(from + i);
    mean /= SIZE;
    for (let i = 0; i < SIZE; i++) re[i] = re[i]! - mean;
    for (let i = SIZE - 1; i > 0; i--) re[i] = (re[i]! - 0.97 * re[i - 1]!) * win[i]!;
    re[0] = re[0]! * 0.03 * win[0]!;
    re.fill(0, SIZE);
    fft(re, im);
    for (let b = 0; b < BINS; b++) {
      const { first, w } = filters[b]!;
      let e = 0;
      for (let k = 0; k < w.length; k++) { const q = first + k; e += w[k]! * (re[q]! * re[q]! + im[q]! * im[q]!); }
      data[b * frames + f] = Math.log(Math.max(e, 1.1920929e-7));
    }
  }
  for (let b = 0; b < BINS; b++) {
    const row = data.subarray(b * frames, (b + 1) * frames);
    let m = 0;
    for (const v of row) m += v;
    m /= frames;
    let d = 0;
    for (const v of row) d += (v - m) ** 2;
    d = Math.sqrt(d / frames) + 1e-5;
    for (let i = 0; i < frames; i++) row[i] = (row[i]! - m) / d;
  }
  return { data, frames };
}
