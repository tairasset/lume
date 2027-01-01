export type ThemeName = 'white' | 'paper' | 'sepia' | 'mint' | 'dark' | 'forest' | 'amoled' | 'custom';
export type FontName = 'literata' | 'georgia' | 'atkinson' | 'system';

export type LookName = 'work' | 'classic';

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
  /** Стиль приложения: «Дело» под нон-фикшн или «Классика» под художественное. */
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
  look: 'work', hover: true, tapLine: false,
  mode: 'pages', fast: false, strength: 0.4, font: 'atkinson', size: 20, weight: 400, line: 1.55,
  margin: 6, justify: false, theme: 'white', autoDark: false, customBg: '#e9eef0', customInk: '#1d2a30',
  app: 'morning', spread: true, autoWords: false,
};

/** Страница, шрифт и свет, с которыми стиль задуман. */
const LOOKS: Record<LookName, Pick<Appearance, 'theme' | 'font' | 'app'>> = {
  work: { theme: 'white', font: 'atkinson', app: 'morning' },
  classic: { theme: 'paper', font: 'literata', app: 'evening' },
};
/** Меняет стиль целиком, но то, что читатель настроил сам, не трогает. */
export function withLook(a: Appearance, look: LookName): Appearance {
  const from = LOOKS[a.look];
  const to = LOOKS[look];
  return { ...a, look, theme: a.theme === from.theme ? to.theme : a.theme, font: a.font === from.font ? to.font : a.font, app: a.app === from.app ? to.app : a.app };
}
/** До версии 0.3 был один стиль, «Классика»: такие настройки переводим на новый. */
export function restoreAppearance(saved?: Partial<Appearance>): Appearance {
  if (!saved || saved.look) return { ...DEFAULT_APPEARANCE, ...saved };
  return withLook({ ...DEFAULT_APPEARANCE, ...LOOKS.classic, ...saved, look: 'classic' }, 'work');
}

export const FONTS: Record<FontName, { label: string; css: string; load: string[] }> = {
  literata: { label: 'Literata', css: "'Literata Variable', Georgia, serif", load: ['Literata Variable'] },
  georgia: { label: 'Georgia', css: "Georgia, 'Literata Variable', serif", load: ['Literata Variable'] },
  atkinson: { label: 'Atkinson', css: "'Atkinson Hyperlegible', 'Golos Text Variable', sans-serif", load: ['Atkinson Hyperlegible', 'Golos Text Variable'] },
  system: { label: 'Без засечек', css: "system-ui, -apple-system, 'Segoe UI', sans-serif", load: [] },
};

interface Palette { bg: string; ink: string; dark: boolean }
export const THEMES: Record<Exclude<ThemeName, 'custom'>, Palette & { label: string }> = {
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

export function palette(a: Appearance, systemDark: boolean): Palette {
  if (a.autoDark && systemDark) return THEMES.dark;
  if (a.theme === 'custom') return { bg: a.customBg, ink: a.customInk, dark: luminance(a.customBg) < 0.5 };
  return THEMES[a.theme];
}
