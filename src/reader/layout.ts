import { FONTS, type Appearance } from '../core/appearance';
import type { Block } from '../core/model';
import { measure, offsetAt, renderFlow, verify, type CheckResult } from './flow';
import { paginate, type Atom, type Page } from './paginate';

export interface Viewport { width: number; height: number }
export interface Layout { atoms: Atom[]; pages: Page[] }

export function columnWidth(view: Viewport, a: Appearance): number {
  return Math.floor(Math.min(view.width * (1 - (2 * a.margin) / 100), a.size * 36));
}

export async function loadFonts(a: Appearance): Promise<void> {
  // Кириллица и латиница лежат в разных файлах, образец заставляет загрузить оба.
  const sample = 'Aaéž Яя';
  await Promise.all(
    FONTS[a.font].load.flatMap((family) =>
      ['400', '700', 'italic 400'].map((style) => document.fonts.load(`${style} 16px "${family}"`, sample).catch(() => [])),
    ),
  );
}

export function styleFlow(flow: HTMLElement, view: Viewport, a: Appearance, lang: string): void {
  flow.className = `flow${a.justify ? ' justify' : ''}`;
  flow.lang = lang;
  flow.style.width = `${columnWidth(view, a)}px`;
  flow.style.fontFamily = FONTS[a.font].css;
  flow.style.fontSize = `${a.size}px`;
  flow.style.lineHeight = String(a.line);
  flow.style.fontWeight = String(a.weight);
  flow.style.setProperty('--fast-weight', String(Math.min(900, a.weight + 300)));
  flow.style.setProperty('--page-height', `${view.height}px`);
}

export async function layoutChapter(
  flow: HTMLElement, blocks: Block[], view: Viewport, a: Appearance, lang: string, assetUrl: (key: string) => string | undefined,
): Promise<Layout> {
  await loadFonts(a);
  styleFlow(flow, view, a, lang);
  await renderFlow(flow, blocks, { fast: a.fast, strength: a.strength, assetUrl });
  const atoms = measure(flow);
  const pages = paginate(atoms, view.height, (i) => {
    const atom = atoms[i]!;
    if (atom.line === atom.lines - 1) return true;
    const block = blocks[atom.block]!;
    const next = offsetAt(flow, flow.children[atom.block]!, block.text.length, atom.bottom);
    return block.sentences.some(([start]) => start === next);
  });
  return { atoms, pages };
}

export interface BookCheck extends CheckResult { pages: number }

/** Прогоняет все главы через настоящую разбивку в невидимом контейнере. */
export async function checkBook(
  chapters: () => AsyncIterable<{ blocks: Block[] }>, view: Viewport, a: Appearance, lang: string,
  assetUrl: (key: string) => string | undefined, onChapter: (n: number) => void, cancelled: () => boolean,
): Promise<BookCheck> {
  const total: BookCheck = { chars: 0, missing: 0, repeated: 0, altered: 0, samples: [], pages: 0 };
  const host = document.createElement('div');
  host.className = 'measure';
  const flow = document.createElement('div');
  host.append(flow);
  document.body.append(host);
  try {
    let n = 0;
    for await (const c of chapters()) {
      if (cancelled()) break;
      const { pages } = await layoutChapter(flow, c.blocks, view, a, lang, assetUrl);
      const r = verify(flow, c.blocks, pages);
      total.chars += r.chars;
      total.missing += r.missing;
      total.repeated += r.repeated;
      total.altered += r.altered;
      total.pages += pages.length;
      total.samples.push(...r.samples.slice(0, 5 - total.samples.length));
      onChapter(++n);
      await new Promise((r) => setTimeout(r));
    }
  } finally {
    host.remove();
  }
  return total;
}
