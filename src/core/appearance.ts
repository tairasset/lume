export type ThemeName = 'cover' | 'lamp' | 'notebook' | 'mist' | 'white' | 'paper' | 'sepia' | 'mint' | 'dark' | 'forest' | 'amoled' | 'custom';
export type FontName = 'literata' | 'source' | 'georgia' | 'atkinson' | 'system';

export type LookName = 'cover' | 'room' | 'diary' | 'peak' | 'classic';

export interface Appearance {
  mode: 'pages' | 'scroll';
  fast: boolean;
  /** Доля слова, выделяемая в Fast Serif. */
  strength: number;
  font: FontName;
  size: number;
  weight: number;
  line: number;
  /** Поля в процентах ширины экрана. */
  margin: number;
  justify: boolean;
  theme: ThemeName;
  autoDark: boolean;
  customBg: string;
  customInk: string;
  /** Вид приложения: меняется одной кнопкой. */
  look: LookName;
  /** Перевод предложения под курсором мыши. */
  hover: boolean;
  /** То же на телефоне: касание показывает перевод предложения, а не слова. */
  tapLine: boolean;
  /** Облик самого приложения, отдельно от страницы книги. */
  app: 'evening' | 'morning' | 'auto';
  /** Две страницы рядом на широком экране. */
  spread: boolean;
  /** Сразу класть переведённое слово в словарь. */
  autoWords: boolean;
}

export const DEFAULT_APPEARANCE: Appearance = {
  look: 'cover', hover: true, tapLine: false,
  mode: 'pages', fast: false, strength: 0.4, font: 'source', size: 20, weight: 400, line: 1.55,
  margin: 6, justify: false, theme: 'cover', autoDark: false, customBg: '#e9eef0', customInk: '#1d2a30',
  app: 'evening', spread: true, autoWords: false,
};

/** Страница и шрифт, с которыми вид задуман. */
export const LOOKS: Record<LookName, { label: string; theme: ThemeName; font: FontName }> = {
  cover: { label: 'Обложка', theme: 'cover', font: 'source' },
  room: { label: 'Комната', theme: 'lamp', font: 'literata' },
  diary: { label: 'Ежедневник', theme: 'notebook', font: 'literata' },
  peak: { label: 'Вершина', theme: 'mist', font: 'atkinson' },
  classic: { label: 'Классика', theme: 'paper', font: 'literata' },
};
/** Меняет вид целиком, но страницу и шрифт, которые читатель выбрал сам, не трогает. */
export function withLook(a: Appearance, look: LookName): Appearance {
  const from = LOOKS[a.look];
  const to = LOOKS[look];
  return { ...a, look, theme: a.theme === from.theme ? to.theme : a.theme, font: a.font === from.font ? to.font : a.font };
}
/** Настройки прежних версий: там были «Дело», которого больше нет, или вообще один стиль. */
export function restoreAppearance(saved?: Partial<Appearance>): Appearance {
  const a = { ...DEFAULT_APPEARANCE, ...saved };
  if (!saved || a.look in LOOKS && saved.look) return a;
  const old = saved.look ? { theme: 'white', font: 'atkinson' } : LOOKS.classic;
  return {
    ...a, look: 'cover', app: 'evening',
    theme: !saved.theme || saved.theme === old.theme ? 'cover' : saved.theme, font: !saved.font || saved.font === old.font ? 'source' : saved.font,
  };
}

/** Какое сейчас небо: от него зависят окно в «Комнате» и горы в «Вершине». */
export type Sky = 'night' | 'dawn' | 'day' | 'dusk';
export const skyAt = (hour: number): Sky => (hour < 5 || hour >= 21 ? 'night' : hour < 9 ? 'dawn' : hour < 17 ? 'day' : 'dusk');

export const FONTS: Record<FontName, { label: string; css: string; load: string[] }> = {
  literata: { label: 'Literata', css: "'Literata Variable', Georgia, serif", load: ['Literata Variable'] },
  source: { label: 'Source Serif', css: "'Source Serif 4 Variable', 'Literata Variable', Georgia, serif", load: ['Source Serif 4 Variable', 'Literata Variable'] },
  georgia: { label: 'Georgia', css: "Georgia, 'Literata Variable', serif", load: ['Literata Variable'] },
  atkinson: { label: 'Atkinson', css: "'Atkinson Hyperlegible', 'Golos Text Variable', sans-serif", load: ['Atkinson Hyperlegible', 'Golos Text Variable'] },
  system: { label: 'Без засечек', css: "system-ui, -apple-system, 'Segoe UI', sans-serif", load: [] },
};

export interface Palette { bg: string; ink: string; dark: boolean; accent?: string }
export const THEMES: Record<Exclude<ThemeName, 'custom'>, Palette & { label: string }> = {
  cover: { label: 'Обложка', bg: '#241412', ink: '#f0ddd0', dark: true, accent: '#e0905e' },
  lamp: { label: 'Лампа', bg: '#fdeed7', ink: '#39264a', dark: false, accent: '#b8441c' },
  notebook: { label: 'Тетрадь', bg: '#fffefa', ink: '#27333a', dark: false, accent: '#23705a' },
  mist: { label: 'Туман', bg: '#eef3f3', ink: '#1a2c38', dark: false, accent: '#1d6478' },
  white: { label: 'Белая', bg: '#ffffff', ink: '#1b1b1d', dark: false },
  paper: { label: 'Бумага', bg: '#f6efe2', ink: '#2b2620', dark: false },
  sepia: { label: 'Сепия', bg: '#ead9b8', ink: '#41301b', dark: false },
  mint: { label: 'Мята', bg: '#e2ebdb', ink: '#20302a', dark: false },
  dark: { label: 'Тёмная', bg: '#1d1f21', ink: '#d6d2c9', dark: true },
  forest: { label: 'Лес', bg: '#14261f', ink: '#d9dcc8', dark: true },
  amoled: { label: 'Чёрная', bg: '#000000', ink: '#bdb9b1', dark: true },
};

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
}

export function palette(a: Appearance, systemDark: boolean, tint?: Palette): Palette {
  if (a.autoDark && systemDark) return THEMES.dark;
  if (a.theme === 'cover' && tint) return tint;
  if (a.theme === 'custom') return { bg: a.customBg, ink: a.customInk, dark: luminance(a.customBg) < 0.5 };
  return THEMES[a.theme];
}
