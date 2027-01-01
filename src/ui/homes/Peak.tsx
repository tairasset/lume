import { useMemo, useState } from 'react';
import { skyAt, type Sky } from '../../core/appearance';
import { time } from '../shelf';
import { plural } from '../hooks';
import { Continue, Cover, GetTranslator, HomeBar, Listen, openSection, Shelf, usePlace, useSize, type HomeProps, type Place } from './common';

type P = [number, number];
interface Paint { sky: [string, string, string]; sun: string; far: string[]; lit: string; shade: string; snow: string; snowShade: string; ground: string[]; trail: string }
const PAINT: Record<Sky, Paint> = {
  dawn: { sky: ['#7d9cc4', '#f2b8a0', '#fbe3bd'], sun: '#fff3d2', far: ['#d9a7a8', '#b98aa0', '#8f7397'], lit: '#c98a80', shade: '#6d5a86', snow: '#fff1e2', snowShade: '#c3abc4', ground: ['#5d5a78', '#46506a', '#333f55'], trail: '#fff6e0' },
  day: { sky: ['#3f93c9', '#8cc6de', '#dcefe6'], sun: '#fffbe6', far: ['#a9cbd6', '#82b0c2', '#5f95a9'], lit: '#5d8f9c', shade: '#2f5f74', snow: '#ffffff', snowShade: '#bcd8e2', ground: ['#4f8a6a', '#3a7358', '#285a47'], trail: '#fff4cf' },
  dusk: { sky: ['#2f3d78', '#c0607a', '#ffb267'], sun: '#ffe2a6', far: ['#a2597f', '#7a4a7c', '#573d70'], lit: '#b8596a', shade: '#40315f', snow: '#ffd9bd', snowShade: '#9c6c93', ground: ['#3b3159', '#2c284b', '#1f1f3a'], trail: '#ffe9bd' },
  night: { sky: ['#0b1733', '#1a3157', '#3d5d80'], sun: '#f2f0dc', far: ['#2a4467', '#223a5a', '#1b304c'], lit: '#3c5b7c', shade: '#152741', snow: '#c9dcea', snowShade: '#6a89a8', ground: ['#14263a', '#0f1d2f', '#0a1524'], trail: '#ffdf9a' },
};

function seeded(seed: number) { let r = seed; return () => (r = (r * 16807) % 2147483647) / 2147483647; }
/** Ломаная гряда: середины отрезков сдвигаются всё меньше и меньше. */
function jagged(points: P[], rough: number, seed: number, depth = 4): P[] {
  const R = seeded(seed);
  let line = points;
  for (let d = 0; d < depth; d++) {
    line = line.flatMap(([x, y], i): P[] => {
      const n = line[i + 1];
      if (!n) return [[x, y]];
      return [[x, y], [(x + n[0]) / 2 + (R() - 0.5) * rough * 0.5, (y + n[1]) / 2 + (R() - 0.5) * rough]];
    });
    rough *= 0.52;
  }
  return line;
}
const draw = (p: P[]) => p.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');
/** Плавная тропа через опорные точки. */
function smooth(p: P[]): P[] {
  const out: P[] = [];
  for (let i = 0; i + 1 < p.length; i++) {
    const [a, b, c, d] = [p[i - 1] ?? p[i]!, p[i]!, p[i + 1]!, p[i + 2] ?? p[i + 1]!];
    for (let k = 0; k < 24; k++) {
      const t = k / 24;
      const f = (n: 0 | 1) => 0.5 * (2 * b[n] + (c[n] - a[n]) * t + (2 * a[n] - 5 * b[n] + 4 * c[n] - d[n]) * t * t + (3 * b[n] - a[n] - 3 * c[n] + d[n]) * t ** 3);
      out.push([f(0), f(1)]);
    }
  }
  return [...out, p[p.length - 1]!];
}

function Mountain({ w: W, h: H, place, onOpen }: { w: number; h: number; place: Place; onOpen: (i: number) => void }) {
  const sky = skyAt(new Date().getHours());
  const c = PAINT[sky];
  const wide = W > 760;
  const [over, setOver] = useState<number>();
  const g = useMemo(() => {
    const at = (x: number, y: number): P => [x * W, y * H];
    const k = Math.min(W, H) / 800;
    const top: P = wide ? at(0.69, 0.17) : at(0.6, 0.43);
    const base = H * (wide ? 0.86 : 0.84);
    const left: P = [top[0] - (wide ? 0.4 : 0.85) * W, base], right: P = [top[0] + (wide ? 0.46 : 0.75) * W, base];
    const mix = (a: P, b: P, t: number): P => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const slopeL = jagged([left, mix(left, top, 0.45), top], 46 * k, 11), slopeR = jagged([top, mix(top, right, 0.4), right], 54 * k, 29);
    const spine = jagged([top, [top[0] + 0.02 * W, top[1] + (base - top[1]) * 0.3], [top[0] - 0.035 * W, top[1] + (base - top[1]) * 0.62], [top[0] + 0.05 * W, base]], 44 * k, 41);
    const snow = (from: P[], depth: number, seed: number) => {
      const edge = top[1] + (base - top[1]) * depth;
      const cut = from.filter((q) => q[1] < edge), mid = spine.filter((q) => q[1] < edge);
      const a = cut[0]!, b = mid[mid.length - 1]!;
      const R = seeded(seed);
      const teeth: P[] = Array.from({ length: 9 }, (_, i) => { const m = mix(a, b, (i + 1) / 10); return [m[0], m[1] + (i % 2 ? -1 : 1) * (10 + R() * 24) * k]; });
      return draw([...cut, ...mid, ...teeth.reverse()]) + 'z';
    };
    const far = [0, 1, 2].map((n) => {
      const y = (wide ? [0.56, 0.64, 0.74] : [0.58, 0.66, 0.74])[n]! * H;
      const pts: P[] = Array.from({ length: wide ? 9 : 6 }, (_, i, all = wide ? 8 : 5) => [(i / all) * W * 1.04 - W * 0.02, y - (i % 2 ? [0.17, 0.11, 0.07][n]! : 0) * H * (0.6 + seeded(7 + n * 31 + i)())]);
      return draw([[-20, H], ...jagged(pts, [60, 48, 34][n]! * k, 3 + n), [W + 20, H]]) + 'z';
    });
    const ground = [0, 1, 2].map((n) => {
      const y = H * (wide ? [0.83, 0.89, 0.95] : [0.81, 0.87, 0.93])[n]!;
      return draw([[-10, H + 2], ...smooth([[-10, y], [W * 0.25, y - [26, 10, 14][n]! * k], [W * 0.55, y + [10, -16, 8][n]! * k], [W * 0.8, y - 8 * k], [W + 10, y + 6]]), [W + 10, H + 2]]) + 'z';
    });
    const trail = smooth((wide
      ? [[0.47, 0.975], [0.52, 0.91], [0.6, 0.855], [0.69, 0.79], [0.55, 0.715], [0.58, 0.64], [0.72, 0.585], [0.74, 0.52], [0.63, 0.45], [0.66, 0.385], [0.718, 0.33], [0.674, 0.26], [0.69, 0.175]]
      : [[0.12, 0.87], [0.4, 0.83], [0.72, 0.8], [0.8, 0.755], [0.42, 0.715], [0.34, 0.67], [0.66, 0.625], [0.74, 0.585], [0.5, 0.545], [0.52, 0.505], [0.63, 0.47], [0.6, 0.433]]
    ).map(([x, y]) => at(x!, y!)));
    const length = [0];
    for (let i = 1; i < trail.length; i++) length.push(length[i - 1]! + Math.hypot(trail[i]![0] - trail[i - 1]![0], trail[i]![1] - trail[i - 1]![1]));
    const along = (t: number): P => {
      const d = Math.min(1, Math.max(0, t)) * length[length.length - 1]!;
      const i = Math.max(1, length.findIndex((l) => l >= d));
      return mix(trail[i - 1]!, trail[i]!, (d - length[i - 1]!) / (length[i]! - length[i - 1]! || 1));
    };
    return {
      k, top, along, trail, far, ground,
      body: draw([...slopeL, ...slopeR]) + 'z', dark: draw([...spine.slice().reverse(), ...slopeR]) + 'z',
      snowL: snow(slopeL, 0.27, 5), snowR: snow(slopeR.slice().reverse(), 0.33, 9),
    };
  }, [W, H, wide]);
  const { list, read } = place;
  const all = list.length ? list[list.length - 1]!.from + list[list.length - 1]!.size : 1;
  const here = g.along(read / all);
  const steps: P[] = Array.from({ length: 121 }, (_, i) => g.along((i / 120) * (read / all)));
  const label = over ?? (read > 0 ? list.indexOf(place.now!) : undefined);
  const s = label === undefined ? undefined : list[label];
  const spot = over === undefined ? here : g.along((list[over]!.from + list[over]!.size / 2) / all);
  const R = seeded(13);
  const r = wide ? 5.5 : 4.5;
  return (
    <>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="scene-svg" data-sky={sky}>
        <defs>
          <linearGradient id="peak-sky" x2="0" y2="1"><stop stopColor={c.sky[0]} /><stop offset=".45" stopColor={c.sky[1]} /><stop offset=".8" stopColor={c.sky[2]} /></linearGradient>
          <radialGradient id="peak-sun"><stop stopColor={c.sun} stopOpacity=".7" /><stop offset="1" stopColor={c.sun} stopOpacity="0" /></radialGradient>
        </defs>
        <rect width={W} height={H} fill="url(#peak-sky)" />
        {sky === 'night' && Array.from({ length: 90 }, (_, i) => <circle key={i} cx={R() * W} cy={R() * H * 0.55} r={0.6 + R() * 1.1} fill="#fff" opacity={0.25 + R() * 0.7} />)}
        <circle cx={W * (wide ? 0.89 : 0.84)} cy={H * (sky === 'dusk' || sky === 'dawn' ? 0.42 : 0.2)} r={130 * g.k + 50} fill="url(#peak-sun)" />
        <circle cx={W * (wide ? 0.89 : 0.84)} cy={H * (sky === 'dusk' || sky === 'dawn' ? 0.42 : 0.2)} r={24 * g.k + 12} fill={c.sun} />
        {g.far.map((d, i) => <path key={i} d={d} fill={c.far[i]} />)}
        <path d={g.body} fill={c.lit} /><path d={g.dark} fill={c.shade} />
        <path d={g.snowL} fill={c.snow} /><path d={g.snowR} fill={c.snowShade} />
        {g.ground.map((d, i) => <path key={i} d={d} fill={c.ground[i]} />)}
        <path d={draw(g.trail)} fill="none" stroke={c.trail} strokeWidth={wide ? 2.5 : 2} strokeDasharray="1 9" strokeLinecap="round" opacity=".75" />
        {read > 0 && <path d={draw(steps)} fill="none" stroke={c.trail} strokeWidth={wide ? 5 : 4} strokeLinecap="round" strokeLinejoin="round" />}
        <g transform={`translate(${g.top[0]},${g.top[1]}) scale(${wide ? 1 : 0.8})`}><path d="M0 4V-40" stroke={c.trail} strokeWidth="3" strokeLinecap="round" /><path d="M0-40L30-31L0-20Z" fill="#e5533d" /></g>
        {list.map((x, i) => {
          const [px, py] = g.along((x.from + x.size / 2) / all);
          const past = x.from + x.size / 2 <= read;
          return (
            <g key={x.from} className="camp" role="button" tabIndex={0} aria-label={`Открыть «${x.title}»`} transform={`translate(${px},${py})`}
              onPointerEnter={(e) => { if (e.pointerType === 'mouse') setOver(i); }} onPointerLeave={(e) => { if (e.pointerType === 'mouse') setOver(undefined); }} onFocus={() => setOver(i)} onBlur={() => setOver(undefined)}
              onClick={() => (matchMedia('(hover: hover)').matches ? onOpen(i) : setOver(i))} onKeyDown={(e) => { if (e.key === 'Enter') onOpen(i); }}>
              <circle r={wide ? 13 : 15} fill="transparent" /><circle r={i === over ? r + 3 : r} fill={past ? c.trail : c.shade} stroke={c.trail} strokeWidth="2" />
            </g>
          );
        })}
        {read > 0 && (
          <g className="tent" transform={`translate(${here[0]},${here[1]}) scale(${wide ? 1 : 0.8})`}>
            <ellipse cy="2" rx="25" ry="5" opacity=".3" /><path d="M-24 2L0-32L24 2Z" fill="#e5533d" /><path d="M0-32L24 2H8Z" fill="#a83324" /><path d="M-9 2L0-17L8 2Z" fill="#ffe2a0" />
          </g>
        )}
      </svg>
      {s && (
        <button className="signpost" data-low={spot[1] < H * 0.3 || undefined} style={{ left: Math.min(W - (wide ? 150 : 108), Math.max(wide ? 150 : 108, spot[0])), top: spot[1] }} onClick={() => onOpen(label!)} tabIndex={-1}>
          <b>{s.title}</b><span>{over === undefined || list[over] === place.now ? `ещё ${place.left}` : time(s.size)}</span>
        </button>
      )}
    </>
  );
}

/** «Вершина»: книга — это подъём. Тропа проходит через главы, палатка стоит там, где вы остановились. */
export function Peak({ items, current, onPick, onAdd, onRemove, onLook, due }: HomeProps) {
  const place = usePlace(current);
  const [ref, size] = useSize();
  const others = items.filter((i) => i !== current).slice(0, 7);
  return (
    <div className="home">
      <section className="peak" ref={ref}>
        {size && size.w > 0 && <Mountain {...size} place={place} onOpen={(i) => openSection(current.book, place.list[i]!)} />}
        <HomeBar title="Lume" onLook={onLook} onAdd={onAdd} />
        <div className="ascent">
          <h1>{current.book.title}</h1>
          <p className="author">{current.book.author}</p>
          <p className="climb">{current.progress ? `Пройдено ${place.percent}% пути` : `Подъём займёт ${place.left}`}</p>
        </div>
        <div className="basecamp">
          <div className="row"><Continue item={current} /><Listen item={current} />{due > 0 && <a className="btn quiet" href="#/review">Повторить {plural(due, 'слово', 'слова', 'слов')}</a>}</div>
          <ul aria-label="Другие книги">{others.map((i) => <li key={i.book.id}><button onClick={() => onPick(i.book.id)} aria-label={`Выбрать «${i.book.title}»`} title={i.book.title}><Cover item={i} /></button></li>)}</ul>
        </div>
      </section>
      <div className="under">
        <GetTranslator />
        <Shelf items={items} onAdd={onAdd} onRemove={onRemove} title="Все книги" />
      </div>
    </div>
  );
}
