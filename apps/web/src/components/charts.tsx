'use client';
/** Lightweight SVG charts (no chart library dependency). */
import { useEffect, useMemo, useRef, useState } from 'react';

export const SERIES_COLORS = ['#2ee6d6', '#a78bfa', '#fbbf24', '#38bdf8', '#fb7185', '#a3e635', '#f472b6', '#94a3b8'];

export interface Series {
  name: string;
  color?: string;
  points: [number, number][];
  /** optional band (min/max) */
  band?: [number, number, number][];
}

function niceTicks(min: number, max: number, count = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const span = max - min;
  const step0 = span / count;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count + 1) ?? step0;
  const ticks: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) ticks.push(+v.toFixed(10));
  return ticks;
}

export function LineChart({
  series,
  height = 180,
  xFormat = (v) => String(Math.round(v)),
  yFormat = (v) => (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1)),
  thresholds = [],
  yLabel,
}: {
  series: Series[];
  height?: number;
  xFormat?: (v: number) => string;
  yFormat?: (v: number) => string;
  thresholds?: { value: number; label: string; color?: string }[];
  yLabel?: string;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  // draw in real pixels so axis text keeps its size in narrow panels
  const [W, setW] = useState(600);
  useEffect(() => {
    const el = ref.current?.parentElement;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => e && e.contentRect.width > 0 && setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = height;
  const pad = { l: 44, r: 12, t: 10, b: 22 };
  const { xmin, xmax, ymin, ymax } = useMemo(() => {
    let xmin = Infinity,
      xmax = -Infinity,
      ymin = Infinity,
      ymax = -Infinity;
    for (const s of series) {
      for (const [x, y] of s.points) {
        if (x < xmin) xmin = x;
        if (x > xmax) xmax = x;
        if (y < ymin) ymin = y;
        if (y > ymax) ymax = y;
      }
      for (const [, lo, hi] of s.band ?? []) {
        if (lo < ymin) ymin = lo;
        if (hi > ymax) ymax = hi;
      }
    }
    for (const t of thresholds) {
      ymin = Math.min(ymin, t.value);
      ymax = Math.max(ymax, t.value);
    }
    const padY = (ymax - ymin) * 0.08 || 1;
    return { xmin, xmax: xmax === xmin ? xmin + 1 : xmax, ymin: ymin - padY, ymax: ymax + padY };
  }, [series, thresholds]);
  const empty = !series.some((s) => s.points.length);
  const sx = (x: number) => pad.l + ((x - xmin) / (xmax - xmin)) * (W - pad.l - pad.r);
  const sy = (y: number) => pad.t + (1 - (y - ymin) / (ymax - ymin)) * (H - pad.t - pad.b);
  const yt = niceTicks(ymin, ymax);
  const xt = niceTicks(xmin, xmax, Math.max(2, Math.min(6, Math.floor(W / 90))));
  const hoverX = hover !== null ? xmin + ((hover - pad.l) / (W - pad.l - pad.r)) * (xmax - xmin) : null;

  return (
    <div className="relative w-full">
      {yLabel && <div className="label absolute left-0 top-0">{yLabel}</div>}
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full select-none"
        onMouseMove={(e) => {
          const r = ref.current!.getBoundingClientRect();
          const x = ((e.clientX - r.left) / r.width) * W;
          setHover(x >= pad.l && x <= W - pad.r ? x : null);
        }}
        onMouseLeave={() => setHover(null)}
      >
        {yt.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={sy(t)} y2={sy(t)} stroke="#1a2638" strokeWidth={1} />
            <text x={pad.l - 6} y={sy(t) + 3} textAnchor="end" className="fill-fog-500 font-mono text-[10px]">
              {yFormat(t)}
            </text>
          </g>
        ))}
        {!empty &&
          xt.map((t) => (
            <text key={t} x={sx(t)} y={H - 6} textAnchor="middle" className="fill-fog-500 font-mono text-[10px]">
              {xFormat(t)}
            </text>
          ))}
        {thresholds.map((t) => (
          <g key={t.label}>
            <line x1={pad.l} x2={W - pad.r} y1={sy(t.value)} y2={sy(t.value)} stroke={t.color ?? '#fb7185'} strokeDasharray="4 4" strokeWidth={1} />
            <text x={W - pad.r} y={sy(t.value) - 3} textAnchor="end" className="font-mono text-[9px]" fill={t.color ?? '#fb7185'}>
              {t.label}
            </text>
          </g>
        ))}
        {series.map((s, i) => {
          const c = s.color ?? SERIES_COLORS[i % SERIES_COLORS.length];
          const d = s.points.map(([x, y], k) => `${k ? 'L' : 'M'}${sx(x).toFixed(1)},${sy(y).toFixed(1)}`).join('');
          const band = s.band?.length
            ? `M${s.band.map(([x, , hi]) => `${sx(x).toFixed(1)},${sy(hi).toFixed(1)}`).join('L')}L${[...s.band]
                .reverse()
                .map(([x, lo]) => `${sx(x).toFixed(1)},${sy(lo).toFixed(1)}`)
                .join('L')}Z`
            : null;
          return (
            <g key={s.name}>
              {band && <path d={band} fill={c} opacity={0.12} />}
              <path d={d} fill="none" stroke={c} strokeWidth={1.6} strokeLinejoin="round" />
              {s.points.length <= 3 && s.points.map(([x, y], k) => <circle key={k} cx={sx(x)} cy={sy(y)} r={3} fill={c} />)}
            </g>
          );
        })}
        {hover !== null && !empty && (
          <line x1={hover} x2={hover} y1={pad.t} y2={H - pad.b} stroke="#8b9bb0" strokeWidth={0.7} strokeDasharray="2 3" />
        )}
        {empty && (
          <text x={W / 2} y={H / 2} textAnchor="middle" className="fill-fog-500 text-[12px]">
            No data yet
          </text>
        )}
      </svg>
      {hoverX !== null && !empty && (
        <div className="glass pointer-events-none absolute right-2 top-2 rounded px-2 py-1 text-[11px]">
          <div className="readout text-fog-400">{xFormat(hoverX)}</div>
          {series.map((s, i) => {
            const p = nearest(s.points, hoverX);
            return p ? (
              <div key={s.name} className="readout flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: s.color ?? SERIES_COLORS[i % SERIES_COLORS.length] }} />
                <span className="text-fog-300">{s.name}</span>
                <span className="ml-auto pl-2">{yFormat(p[1])}</span>
              </div>
            ) : null;
          })}
        </div>
      )}
      {series.length > 1 && (
        <div className="mt-1 flex flex-wrap gap-3 text-[11px] text-fog-400">
          {series.map((s, i) => (
            <span key={s.name} className="flex items-center gap-1">
              <span className="h-0.5 w-3" style={{ background: s.color ?? SERIES_COLORS[i % SERIES_COLORS.length] }} />
              {s.name}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function nearest(points: [number, number][], x: number): [number, number] | null {
  if (!points.length) return null;
  let lo = 0,
    hi = points.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid]![0] < x) lo = mid;
    else hi = mid;
  }
  return Math.abs(points[lo]![0] - x) < Math.abs(points[hi]![0] - x) ? points[lo]! : points[hi]!;
}

export function Sparkline({ values, color = '#2ee6d6', height = 28, width = 100 }: { values: number[]; color?: string; height?: number; width?: number }) {
  if (values.length < 2) return <svg width={width} height={height} />;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${((i / (values.length - 1)) * width).toFixed(1)},${(height - 2 - ((v - min) / span) * (height - 4)).toFixed(1)}`).join('');
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
      <path d={d} fill="none" stroke={color} strokeWidth={1.3} />
    </svg>
  );
}

export function BarList({ items, color = '#2ee6d6', format = (v: number) => String(v) }: { items: { label: string; value: number }[]; color?: string; format?: (v: number) => string }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <div className="space-y-1.5">
      {items.map((it) => (
        <div key={it.label} className="grid grid-cols-[110px_1fr_56px] items-center gap-2 text-xs">
          <span className="truncate text-fog-300">{it.label}</span>
          <div className="h-1.5 rounded-full bg-ink-700">
            <div className="h-1.5 rounded-full" style={{ width: `${(it.value / max) * 100}%`, background: color }} />
          </div>
          <span className="readout text-right text-fog-300">{format(it.value)}</span>
        </div>
      ))}
    </div>
  );
}

export function Gauge({ value, max = 1, label, color = '#2ee6d6' }: { value: number; max?: number; label: string; color?: string }) {
  const f = Math.max(0, Math.min(1, value / max));
  const r = 34;
  const c = Math.PI * r;
  return (
    <div className="flex flex-col items-center">
      <svg width={84} height={50} viewBox="0 0 84 50">
        <path d="M8 44 A34 34 0 0 1 76 44" fill="none" stroke="#1a2638" strokeWidth={7} strokeLinecap="round" />
        <path d="M8 44 A34 34 0 0 1 76 44" fill="none" stroke={color} strokeWidth={7} strokeLinecap="round" strokeDasharray={`${c * f} ${c}`} />
      </svg>
      <div className="readout -mt-4 text-sm">{(f * 100).toFixed(0)}%</div>
      <div className="label mt-1">{label}</div>
    </div>
  );
}
