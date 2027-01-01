import type { Palette } from './appearance';

/** Тёмная страница в цвет обложки: яркость задана, от картинки берётся только оттенок. */
export interface Tint extends Palette { hue: number }

function hex(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0'); };
  return `#${f(0)}${f(8)}${f(4)}`;
}
export function tintOf(hue: number, strength = 1): Tint {
  return { hue, bg: hex(hue, 0.34 * strength, 0.1), ink: hex(hue, 0.5 * strength, 0.88), accent: hex(hue, 0.68 * Math.max(0.5, strength), 0.66), dark: true };
}

const known = new Map<string, Promise<Tint>>();
/** Преобладающий оттенок обложки. */
export function coverTint(id: string, url?: string): Promise<Tint> {
  if (!url) return Promise.resolve(tintOf(parseInt(id.slice(0, 4), 16) % 360 || 20));
  let t = known.get(id);
  if (!t) known.set(id, t = measure(url).catch(() => tintOf(20)));
  return t;
}
async function measure(url: string): Promise<Tint> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = c.height = 24;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, 24, 24);
  const d = g.getImageData(0, 0, 24, 24).data;
  const bins = new Float64Array(24);
  let all = 0;
  for (let i = 0; i < d.length; i += 4) {
    const [r, gr, b] = [d[i]! / 255, d[i + 1]! / 255, d[i + 2]! / 255];
    const max = Math.max(r, gr, b), delta = max - Math.min(r, gr, b);
    if (delta < 0.06) continue;
    const h = 60 * (max === r ? ((gr - b) / delta + 6) % 6 : max === gr ? (b - r) / delta + 2 : (r - gr) / delta + 4);
    bins[Math.floor(h / 15) % 24]! += delta;
    all += delta;
  }
  let best = 0, top = -1;
  for (let i = 0; i < 24; i++) { const v = bins[i]! + (bins[(i + 1) % 24]! + bins[(i + 23) % 24]!) / 2; if (v > top) { top = v; best = i; } }
  return tintOf(best * 15 + 7, Math.min(1, 0.35 + all / 120));
}
