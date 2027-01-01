import type { ReactNode } from 'react';
import { FONTS, THEMES, type Appearance, type FontName, type ThemeName } from '../core/appearance';

interface Props { value: Appearance; onChange: (patch: Partial<Appearance>) => void; children?: ReactNode }

export function Slider({ label, value, min, max, step, show, onChange }: {
  label: string; value: number; min: number; max: number; step: number; show: string; onChange: (v: number) => void;
}) {
  return (
    <label className="slider">
      <span>{label}</span><output>{show}</output>
      <input type="range" min={min} max={max} step={step} value={value} aria-label={label} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

export function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="choice" role="group" aria-label={label}>
      {options.map(([v, text]) => <button key={v} aria-pressed={v === value} onClick={() => onChange(v)}>{text}</button>)}
    </div>
  );
}

export function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="toggle">
      <span>{label}</span>
      <input type="checkbox" role="switch" checked={on} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

export function AppearancePanel({ value: a, onChange, children }: Props) {
  const themes = [...Object.entries(THEMES).map(([k, t]) => [k, t.label, t.bg, t.ink]), ['custom', 'Своя', a.customBg, a.customInk]] as [ThemeName, string, string, string][];
  return (
    <>
      <Choice label="Как листать" value={a.mode} options={[['pages', 'Страницы'], ['scroll', 'Прокрутка']]} onChange={(mode) => onChange({ mode })} />
      {a.mode === 'pages' && <Toggle label="Две страницы на широком экране" on={a.spread} onChange={(spread) => onChange({ spread })} />}
      <div className="themes" role="group" aria-label="Тема">
        {themes.map(([k, label, bg, ink]) => (
          <button key={k} aria-pressed={a.theme === k} onClick={() => onChange({ theme: k })}>
            <i style={{ background: bg, color: ink }}>Аа</i>{label}
          </button>
        ))}
      </div>
      {a.theme === 'custom' && (
        <div className="colors">
          <label>Фон <input type="color" value={a.customBg} onChange={(e) => onChange({ customBg: e.target.value })} /></label>
          <label>Текст <input type="color" value={a.customInk} onChange={(e) => onChange({ customInk: e.target.value })} /></label>
        </div>
      )}
      <Toggle label="Тёмная тема вместе с устройством" on={a.autoDark} onChange={(autoDark) => onChange({ autoDark })} />
      <hr />
      <Choice<FontName> label="Шрифт" value={a.font} options={Object.entries(FONTS).map(([k, f]) => [k as FontName, f.label])} onChange={(font) => onChange({ font })} />
      <Slider label="Размер" value={a.size} min={14} max={34} step={1} show={String(a.size)} onChange={(size) => onChange({ size })} />
      <Slider label="Жирность" value={a.weight} min={300} max={600} step={50} show={String(a.weight)} onChange={(weight) => onChange({ weight })} />
      <Slider label="Между строками" value={a.line} min={1.3} max={2.1} step={0.05} show={a.line.toFixed(2)} onChange={(line) => onChange({ line })} />
      <Slider label="Поля" value={a.margin} min={2} max={16} step={1} show={`${a.margin}%`} onChange={(margin) => onChange({ margin })} />
      <Toggle label="Ровный правый край" on={a.justify} onChange={(justify) => onChange({ justify })} />
      <hr />
      <Toggle label="Fast Serif: жирные начала слов" on={a.fast} onChange={(fast) => onChange({ fast })} />
      {a.fast && <Slider label="Сколько выделять" value={a.strength} min={0.2} max={0.7} step={0.05} show={`${Math.round(a.strength * 100)}%`} onChange={(strength) => onChange({ strength })} />}
      {children}
    </>
  );
}
