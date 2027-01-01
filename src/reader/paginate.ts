/** Неделимая по высоте часть главы: строка текста, картинка или линия. */
export interface Atom {
  top: number;
  bottom: number;
  block: number;
  /** Номер строки внутри блока и сколько строк всего. */
  line: number;
  lines: number;
  heading: boolean;
}

/** Окно страницы в координатах главы: [top, bottom). */
export interface Page {
  top: number;
  bottom: number;
}

function canBreakAfter(atoms: Atom[], i: number): boolean {
  const a = atoms[i]!;
  if (a.heading) return false;
  const last = a.line === a.lines - 1;
  if (last || a.lines < 4) return last || a.lines === 1;
  return a.line >= 1 && a.lines - 1 - a.line >= 2;
}

/**
 * Режет главу на окна строго по границам строк. Каждый атом попадает ровно в одно окно
 * по построению: следующее окно начинается с атома, идущего сразу за последним показанным.
 */
export function paginate(atoms: Atom[], height: number, endsSentence: (i: number) => boolean = () => false): Page[] {
  const pages: Page[] = [];
  let i = 0;
  while (i < atoms.length) {
    const top = atoms[i]!.top;
    let last = i;
    while (last + 1 < atoms.length && atoms[last + 1]!.bottom - top <= height) last++;

    if (atoms[last]!.bottom - top > height) {
      // Один атом выше экрана (высокая картинка): показываем его по частям, а не обрезаем.
      const { bottom } = atoms[last]!;
      for (let y = top; y < bottom - 0.5; y += height) pages.push({ top: y, bottom: Math.min(bottom, y + height) });
      i = last + 1;
      continue;
    }

    if (last + 1 < atoms.length) {
      // Отступаем назад к хорошему месту разрыва, но не жертвуем больше чем третью страницы.
      let good = last;
      while (good > i && !canBreakAfter(atoms, good) && atoms[good]!.bottom - top > height * 0.66) good--;
      if (canBreakAfter(atoms, good)) last = good;
      if (!endsSentence(last)) {
        for (let j = last - 1; j >= last - 2 && j > i; j--) {
          if (canBreakAfter(atoms, j) && endsSentence(j)) {
            last = j;
            break;
          }
        }
      }
    }
    pages.push({ top, bottom: atoms[last]!.bottom });
    i = last + 1;
  }
  return pages.length ? pages : [{ top: 0, bottom: height }];
}

export function pageAt(pages: Page[], y: number): number {
  let lo = 0;
  let hi = pages.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (pages[mid]!.top <= y) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}
