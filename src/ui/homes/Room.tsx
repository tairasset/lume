import { useMemo, useState } from 'react';
import { skyAt, type Sky } from '../../core/appearance';
import type { Item } from '../shelf';
import { Continue, Cover, GetTranslator, HomeBar, Listen, Shelf, usePlace, useSize, type HomeProps } from './common';

const SKIES: Record<Sky, [string, string, string]> = {
  night: ['#1a1446', '#3b2b7c', '#7a4f9c'], dawn: ['#6c6fc0', '#f0a08f', '#ffd9a0'], day: ['#4f9bd8', '#96cdec', '#dff0ee'], dusk: ['#4b3a8f', '#b5608f', '#ff9e6d'],
};
const SPINES: [string, string][] = [['#2f6f8f', '#fbe9d4'], ['#c2472f', '#ffe2b5'], ['#d9a441', '#3b2147'], ['#8c4a6b', '#ffe2c9'], ['#4c7d5a', '#f6ecc9'], ['#2c2347', '#ffc27a'], ['#b9783f', '#fff0d8'], ['#55618f', '#f4e6d2']];

/** Постоянный «случай»: город не меняется от раза к разу. */
function seeded(seed: number) { let r = seed; return () => (r = (r * 16807) % 2147483647) / 2147483647; }

function City({ x, y, w, h, sky }: { x: number; y: number; w: number; h: number; sky: Sky }) {
  const parts = useMemo(() => {
    const R = seeded(77);
    const back: string[] = [], front: string[] = [], lit: [string, string][] = [];
    for (const list of [back, front]) {
      for (let c = x; c < x + w;) {
        const bw = (0.08 + R() * 0.13) * w, bh = h * (list === front ? 0.25 + R() * 0.4 : 0.3 + R() * 0.36), top = y + h - bh;
        list.push(`M${c} ${y + h}V${top}h${bw}V${y + h}z`);
        const step = Math.max(8, w / 30);
        if (list === front) for (let a = c + step / 2; a < c + bw - step * 0.7; a += step) for (let b = top + step * 0.8; b < y + h - step * 0.7; b += step * 1.4) if (R() < 0.42) lit.push([`M${a} ${b}h${step * 0.45}v${step * 0.65}h-${step * 0.45}z`, R() < 0.7 ? '#ffcf87' : '#ff9d6b']);
        c += bw;
      }
    }
    return { back: back.join(''), front: front.join(''), lit };
  }, [x, y, w, h]);
  const light = sky === 'day' || sky === 'dawn';
  return (
    <>
      <path d={parts.back} fill={sky === 'day' ? '#a3bcd2' : sky === 'dawn' ? '#a482b0' : '#5a3f86'} />
      <path d={parts.front} fill={sky === 'day' ? '#6d86a8' : sky === 'dawn' ? '#6b5590' : '#3a2a66'} />
      {['#ffcf87', '#ff9d6b'].map((c) => <path key={c} d={parts.lit.filter((l) => l[1] === c).map((l) => l[0]).join('')} fill={light ? '#dfeaf2' : c} opacity={light ? 0.55 : 1} />)}
    </>
  );
}

function Spines({ items, current, x, y, width, h, onPick, onAdd }: { items: Item[]; current: Item; x: number; y: number; width: number; h: number; onPick: (id: string) => void; onAdd: () => void }) {
  const order = [...items].sort((a, b) => b.book.addedAt - a.book.addedAt);
  let c = x;
  const out: React.ReactNode[] = [];
  let last = -1;
  for (const i of order) {
    const seed = parseInt(i.book.id.slice(0, 6), 16);
    const w = h * (0.2 + (seed % 7) / 90), tall = h * (0.78 + ((seed >> 3) % 9) / 40);
    if (c + w > x + width - h * 0.2) break;
    let tone = seed % SPINES.length;
    if (tone === last) tone = (tone + 1) % SPINES.length;
    last = tone;
    const [back, ink] = SPINES[tone]!;
    const name = i.book.title.replace(/^(The Autobiography of|The Adventures of) /, '').split(':')[0]!;
    const fs = Math.max(h * 0.052, Math.min(h * 0.084, (tall - h * 0.27) / (name.length * 0.5)));
    const fits = Math.floor((tall - h * 0.25) / (fs * 0.5));
    const at = c;
    out.push(
      <g key={i.book.id} className="spine" role="button" tabIndex={0} aria-label={`Выбрать «${i.book.title}»`} data-on={i === current || undefined} onClick={() => onPick(i.book.id)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(i.book.id); } }}>
        <title>{i.book.title}</title>
        <rect x={at} y={y - tall} width={w} height={tall} rx={3} fill={back} />
        <rect x={at} y={y - tall + h * 0.06} width={w} height={h * 0.022} fill={ink} opacity={0.7} />
        <rect x={at} y={y - h * 0.1} width={w} height={h * 0.022} fill={ink} opacity={0.7} />
        <rect x={at} y={y - tall} width={w * 0.1} height={tall} opacity={0.15} />
        <text transform={`translate(${at + w / 2 + fs * 0.33},${y - h * 0.14}) rotate(-90)`} fontSize={fs} fontWeight={700} fill={ink}>{name.length > fits ? `${name.slice(0, fits - 1).trimEnd()}…` : name}</text>
      </g>,
    );
    c += w + 3;
  }
  out.push(
    <g key="add" className="spine" role="button" tabIndex={0} aria-label="Добавить книгу" onClick={onAdd} onKeyDown={(e) => { if (e.key === 'Enter') onAdd(); }}>
      <rect x={c + 4} y={y - h * 0.8} width={h * 0.18} height={h * 0.8 - 2} rx={3} fill="#ffffff14" stroke="#e9cfae" strokeOpacity={0.6} strokeWidth={2} strokeDasharray="6 6" />
      <path d={`M${c + 4 + h * 0.09} ${y - h * 0.46}v${h * 0.1}m${-h * 0.05} ${-h * 0.05}h${h * 0.1}`} stroke="#e9cfae" strokeWidth={2.5} strokeLinecap="round" />
    </g>,
  );
  return <>{out}</>;
}

function Scene({ w: W, h: H, lamp, onLamp, ...p }: { w: number; h: number; lamp: boolean; onLamp: () => void; items: Item[]; current: Item; onPick: (id: string) => void; onAdd: () => void }) {
  const sky = skyAt(new Date().getHours());
  const wide = W > 760;
  const floor = H * (wide ? 0.77 : 0.86);
  const k = wide ? Math.min(1.35, Math.max(0.75, Math.min(W / 1280, H / 720))) : W / 390;
  const win = wide ? { x: W * 0.0625, y: 84 * k, w: 330 * k, h: Math.min(330 * k, H * 0.42) } : { x: 24, y: 18, w: 156 * k, h: 140 * k };
  const shelf = wide ? { x: win.x + win.w + 76 * k, y: 84 * k + 262 * k, h: 226 * k, w: 0 } : { x: 18, y: floor - 22, h: 148 * k, w: W - 116 * k };
  if (wide) shelf.w = W * 0.72 - shelf.x;
  const light = wide ? { x: W * 0.74, y: 345 * k, r: 390 * k, k: k * 1.05 } : { x: W - 56 * k, y: 92 * k, r: 210 * k, k: k * 0.82 };
  const [top, mid, low] = SKIES[sky];
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="scene-svg">
      <defs>
        <linearGradient id="sky" x2="0" y2="1"><stop stopColor={top} /><stop offset=".55" stopColor={mid} /><stop offset="1" stopColor={low} /></linearGradient>
        <radialGradient id="glow"><stop stopColor="#ffc77d" stopOpacity=".85" /><stop offset=".45" stopColor="#ff9e5e" stopOpacity=".28" /><stop offset="1" stopColor="#ff9e5e" stopOpacity="0" /></radialGradient>
        <clipPath id="glass"><rect x={win.x} y={win.y} width={win.w} height={win.h} rx={10} /></clipPath>
      </defs>
      <rect width={W} height={H} fill="#4a3468" /><rect y={floor} width={W} height={H - floor} fill="#33244d" />
      <rect x={win.x - 11 * k} y={win.y - 11 * k} width={win.w + 22 * k} height={win.h + 22 * k} rx={15} fill="#6d4a7d" />
      <g clipPath="url(#glass)">
        <rect x={win.x} y={win.y} width={win.w} height={win.h} fill="url(#sky)" />
        {sky === 'night' && seededStars(win)}
        <circle cx={win.x + win.w * 0.72} cy={win.y + win.h * (sky === 'dawn' ? 0.5 : 0.24)} r={win.w * 0.075} fill={sky === 'day' ? '#fff6cf' : '#ffe9c2'} />
        <City {...win} sky={sky} />
      </g>
      <rect x={win.x + win.w / 2 - 4} y={win.y} width={8} height={win.h} fill="#6d4a7d" />
      <rect x={win.x - 22 * k} y={win.y + win.h + 11 * k} width={win.w + 44 * k} height={12 * k} rx={4} fill="#805a8c" />
      <rect x={shelf.x - 14} y={shelf.y} width={shelf.w + 28} height={14 * k} rx={3} fill="#8f5f56" />
      {wide && [0.08, 0.9].map((t) => <rect key={t} x={shelf.x + shelf.w * t} y={shelf.y + 14 * k} width={10} height={24} fill="#6b4447" />)}
      <Spines {...p} x={shelf.x} y={shelf.y} width={shelf.w} h={shelf.h} />
      {wide && (
        <g transform={`translate(${W * 0.785},${floor - 236 * k}) scale(${k})`}>
          <path d="M10 120Q0 0 70-10H170Q235 0 225 120V230H10Z" fill="#d9683f" /><rect x="-22" y="95" width="62" height="150" rx="28" fill="#c2552f" /><rect x="196" y="95" width="62" height="150" rx="28" fill="#c2552f" />
          <rect x="34" y="130" width="168" height="66" rx="22" fill="#ee8154" /><rect x="8" y="240" width="14" height="36" fill="#2a1d42" /><rect x="214" y="240" width="14" height="36" fill="#2a1d42" /><path d="M80 60q35-22 70 0v60q-35-18-70 0z" fill="#ffe2b5" />
        </g>
      )}
      <circle className="glow" cx={light.x} cy={light.y} r={light.r} fill="url(#glow)" opacity={lamp ? (sky === 'day' ? 0.6 : 1) : 0} />
      <g className="lamp" role="button" tabIndex={0} aria-label={lamp ? 'Выключить лампу' : 'Включить лампу'} transform={`translate(${light.x},${light.y}) scale(${light.k})`} onClick={onLamp} onKeyDown={(e) => { if (e.key === 'Enter') onLamp(); }}>
        <rect x="-3" y="10" width="6" height={(floor + 24 - light.y) / light.k} fill="#2a1d42" /><ellipse cy={(floor + 30 - light.y) / light.k} rx="34" ry="8" fill="#2a1d42" />
        <path d="M-30 -34H30L52 18H-52Z" fill={lamp ? '#ffd596' : '#a98aa0'} />
      </g>
    </svg>
  );
}
function seededStars(win: { x: number; y: number; w: number; h: number }) {
  const R = seeded(5);
  return Array.from({ length: 26 }, (_, i) => <circle key={i} cx={win.x + R() * win.w} cy={win.y + R() * win.h * 0.5} r={0.7 + R()} fill="#fff" opacity={0.4 + R() * 0.5} />);
}

/** «Комната»: вечер, лампа и книги на полке. Корешок выбирает книгу, лампа включается и гаснет. */
export function Room({ items, current, onPick, onAdd, onRemove, onLook, greeting }: HomeProps) {
  const { now, left, percent } = usePlace(current);
  const [ref, size] = useSize();
  const [lamp, setLamp] = useState(true);
  return (
    <div className="home">
      <section className="room">
        <HomeBar title={greeting} onLook={onLook} onAdd={onAdd} />
        <div className="room-scene" ref={ref}>{size && size.w > 0 && <Scene {...size} lamp={lamp} onLamp={() => setLamp(!lamp)} items={items} current={current} onPick={onPick} onAdd={onAdd} />}</div>
        <div className="on-table">
          <Cover item={current} />
          <div>
            <h1>{current.book.title}</h1>
            <p className="author">{current.book.author}</p>
            {current.progress && <><div className="track"><i style={{ width: `${percent}%` }} /></div><p className="left">{now?.title}, {left} до конца главы</p></>}
            <div className="row"><Continue item={current} /><Listen item={current} /></div>
          </div>
        </div>
      </section>
      <div className="under">
        <GetTranslator />
        <Shelf items={items} onAdd={onAdd} onRemove={onRemove} title="Все книги" />
      </div>
    </div>
  );
}
