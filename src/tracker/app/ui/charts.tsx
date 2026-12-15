import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { MONTHS_SHORT } from '../domain/dates';
import { cx } from './primitives';

/**
 * Hand-built SVG charts (no chart library): thin marks, 2px surface gaps, rounded data ends,
 * hairline grids, hover tooltips, legends for ≥2 series, and click-through to records.
 */

export function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize((s) => (Math.abs(s.width - width) > 0.5 || Math.abs(s.height - height) > 0.5 ? { width, height } : s));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

export function niceTicks(max: number, count = 5, integer = false): number[] {
  if (!(max > 0)) return [0, 1];
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  let step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  // Counts never get fractional ticks (no "0.8 proposals").
  if (integer) step = Math.max(1, step === 2.5 * mag && mag >= 1 ? 2 * mag : Math.round(step));
  const top = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = 0; v <= top + 1e-9; v += step) out.push(Math.round(v * 1000) / 1000);
  return out;
}

/* ───────────── Tooltip ───────────── */

interface TipState {
  x: number;
  y: number;
  content: ReactNode;
}

function Tooltip({ tip, bounds }: { tip: TipState | null; bounds: { width: number } }) {
  if (!tip) return null;
  const flip = tip.x > bounds.width * 0.62;
  return (
    <div className="chart-tip" style={{ left: tip.x, top: tip.y, transform: `translate(${flip ? 'calc(-100% - 14px)' : '14px'}, -50%)` }} role="status">
      {tip.content}
    </div>
  );
}

export function TipRow({ color, label, value, strong }: { color?: string; label: ReactNode; value: ReactNode; strong?: boolean }) {
  return (
    <div className={cx('tip-row', strong && 'tip-strong')}>
      {color && <span className="tip-swatch" style={{ background: color }} />}
      <span className="tip-label">{label}</span>
      <span className="tip-value">{value}</span>
    </div>
  );
}

/* ───────────── Legend ───────────── */

export interface LegendItem {
  key: string;
  label: string;
  color: string;
  value?: ReactNode;
  hidden?: boolean;
}

export function Legend({ items, onToggle, onClick, layout = 'row' }: { items: LegendItem[]; onToggle?: (key: string) => void; onClick?: (key: string) => void; layout?: 'row' | 'column' }) {
  return (
    <ul className={cx('legend', layout === 'column' && 'legend-col')}>
      {items.map((it) => {
        const interactive = onToggle || onClick;
        const inner = (
          <>
            <span className="legend-swatch" style={{ background: it.hidden ? 'transparent' : it.color, borderColor: it.color }} />
            <span className="legend-label">{it.label}</span>
            {it.value != null && <span className="legend-value">{it.value}</span>}
          </>
        );
        return (
          <li key={it.key} className={cx(it.hidden && 'is-hidden')}>
            {interactive ? (
              <button type="button" className="legend-btn" aria-pressed={onToggle ? !it.hidden : undefined} onClick={() => (onToggle ? onToggle(it.key) : onClick?.(it.key))}>
                {inner}
              </button>
            ) : (
              <span className="legend-btn">{inner}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/* ───────────── Donut ───────────── */

const prefersReducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** 0 → 1 over `ms` with ease-out, once on mount (sweep-in). */
function useEntrance(ms = 950) {
  const [p, setP] = useState(() => (prefersReducedMotion() ? 1 : 0));
  useEffect(() => {
    if (prefersReducedMotion()) return;
    let raf = 0;
    const start = performance.now();
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / ms);
      setP(1 - Math.pow(1 - k, 3));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [ms]);
  return p;
}

export interface Slice {
  key: string;
  label: string;
  value: number;
  color: string;
}

export function Donut({
  slices,
  size = 220,
  thickness = 30,
  centerValue,
  centerLabel,
  onSlice,
  format = (v: number) => v.toLocaleString('en-US'),
  ariaLabel,
}: {
  slices: Slice[];
  size?: number;
  thickness?: number;
  centerValue: ReactNode;
  centerLabel?: ReactNode;
  onSlice?: (key: string) => void;
  format?: (v: number) => string;
  ariaLabel: string;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const progress = useEntrance();
  const total = slices.reduce((s, x) => s + x.value, 0);
  const r = (size - thickness) / 2 - 4;
  const C = 2 * Math.PI * r;
  const visible = slices.filter((s) => s.value > 0);
  const gap = visible.length > 1 ? 2.5 : 0;
  let acc = 0;
  const hovered = slices.find((s) => s.key === hover);
  return (
    <div className={cx('donut', progress < 1 && 'is-sweeping')} style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={ariaLabel}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#eceef2" strokeWidth={thickness} />
        {total > 0 &&
          slices.map((s) => {
            const frac = s.value / total;
            // During the entrance sweep each arc only reveals the part the sweep has reached,
            // so the wheel fills clockwise from 12 o'clock.
            const len = Math.max(0, Math.min(frac * C - gap, progress * C - acc * C));
            const offset = -acc * C - gap / 2;
            acc += frac;
            if (s.value <= 0) return null;
            return (
              <circle
                key={s.key}
                className={cx('donut-seg', onSlice && 'is-clickable', hover && hover !== s.key && 'is-dim')}
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                stroke={s.color}
                strokeWidth={hover === s.key ? thickness + 6 : thickness}
                strokeDasharray={`${len} ${C}`}
                strokeDashoffset={offset}
                transform={`rotate(-90 ${size / 2} ${size / 2})`}
                onMouseEnter={() => setHover(s.key)}
                onMouseLeave={() => setHover(null)}
                onClick={() => onSlice?.(s.key)}
              >
                <title>{`${s.label}: ${format(s.value)} (${((s.value / total) * 100).toFixed(1)}%)`}</title>
              </circle>
            );
          })}
      </svg>
      <div className="donut-center">
        {hovered ? (
          <>
            <div className="donut-value">{format(hovered.value)}</div>
            <div className="donut-label">{hovered.label}</div>
            <div className="donut-sub">{total ? ((hovered.value / total) * 100).toFixed(1) : 0}%</div>
          </>
        ) : (
          <>
            <div className="donut-value">{centerValue}</div>
            {centerLabel && <div className="donut-label">{centerLabel}</div>}
          </>
        )}
      </div>
    </div>
  );
}

/* ───────────── Bar chart (grouped / stacked) ───────────── */

export interface BarSeries {
  key: string;
  label: string;
  color: string;
}

export function BarChart({
  categories,
  series,
  values,
  mode = 'grouped',
  height = 300,
  format = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 1 }),
  yLabel,
  onBar,
  ariaLabel,
  showLegend = true,
}: {
  categories: { key: string; label: string }[];
  series: BarSeries[];
  /** values[categoryKey][seriesKey] — null renders as "No data". */
  values: Record<string, Record<string, number | null>>;
  mode?: 'grouped' | 'stacked';
  height?: number;
  format?: (v: number) => string;
  yLabel?: string;
  onBar?: (categoryKey: string, seriesKey: string) => void;
  ariaLabel: string;
  showLegend?: boolean;
}) {
  const [ref, { width }] = useSize<HTMLDivElement>();
  const [tip, setTip] = useState<TipState | null>(null);
  const [hoverCat, setHoverCat] = useState<string | null>(null);
  const bandGuess = categories.length ? Math.max(0, width - 64) / categories.length : 0;
  const wrapLabels = categories.some((c) => c.label.length * 7.6 > bandGuess - 8);
  const pad = { top: 18, right: 12, bottom: wrapLabels ? 52 : 40, left: 52 };
  const w = Math.max(0, width - pad.left - pad.right);
  const h = height - pad.top - pad.bottom;
  const maxVal = useMemo(() => {
    let m = 0;
    for (const c of categories) {
      const row = values[c.key] ?? {};
      if (mode === 'stacked') m = Math.max(m, series.reduce((s, x) => s + (row[x.key] ?? 0), 0));
      else for (const s of series) m = Math.max(m, row[s.key] ?? 0);
    }
    return m;
  }, [categories, series, values, mode]);
  const allInt = useMemo(
    () => categories.every((c) => series.every((s) => { const v = values[c.key]?.[s.key]; return v == null || Number.isInteger(v); })),
    [categories, series, values],
  );
  const ticks = niceTicks(maxVal || 1, 4, allInt);
  const top = ticks[ticks.length - 1];
  const y = (v: number) => h - (v / top) * h;
  const band = categories.length ? w / categories.length : 0;
  // Shrink x labels when the longest word cannot fit its band, so neighbors never overlap.
  const longestWord = Math.max(1, ...categories.flatMap((c) => c.label.split(' ').map((x) => x.length)));
  const labelScale = band > 0 ? Math.max(0.72, Math.min(1, (band - 6) / (longestWord * 7.6))) : 1;
  const barW = mode === 'stacked' ? Math.min(44, band * 0.5) : Math.min(24, (band * 0.72) / Math.max(1, series.length) - 2);
  const groupW = mode === 'stacked' ? barW : series.length * (barW + 2) - 2;

  const showTip = (e: React.MouseEvent, catKey: string) => {
    const box = ref.current!.getBoundingClientRect();
    const cat = categories.find((c) => c.key === catKey)!;
    const row = values[catKey] ?? {};
    setHoverCat(catKey);
    setTip({
      x: e.clientX - box.left,
      y: e.clientY - box.top,
      content: (
        <>
          <div className="tip-title">{cat.label}</div>
          {series.map((s) => (
            <TipRow key={s.key} color={s.color} label={s.label} value={row[s.key] == null ? 'No data' : format(row[s.key] as number)} />
          ))}
          {mode === 'stacked' && <TipRow label="Total" value={format(series.reduce((a, s) => a + (row[s.key] ?? 0), 0))} strong />}
        </>
      ),
    });
  };

  return (
    <div className="chart">
      {showLegend && series.length > 1 && <Legend items={series.map((s) => ({ key: s.key, label: s.label, color: s.color }))} />}
      <div ref={ref} className="chart-canvas" style={{ height }} onMouseLeave={() => { setTip(null); setHoverCat(null); }}>
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-label={ariaLabel}>
            <g transform={`translate(${pad.left},${pad.top})`}>
              {ticks.map((t) => (
                <g key={t}>
                  <line x1={0} x2={w} y1={y(t)} y2={y(t)} className={t === 0 ? 'axis-base' : 'grid'} stroke={t === 0 ? '#c9ced6' : '#eceef2'} strokeWidth={1} />
                  <text x={-10} y={y(t)} className="tick" textAnchor="end" dominantBaseline="middle" fill="#5d6672" fontSize={13}>
                    {format(t)}
                  </text>
                </g>
              ))}
              {yLabel && (
                <text className="axis-label" fill="#5d6672" fontSize={12.5} fontWeight={600} transform={`translate(${-pad.left + 12},${h / 2}) rotate(-90)`} textAnchor="middle">
                  {yLabel}
                </text>
              )}
              {categories.map((c, ci) => {
                const cx0 = ci * band + band / 2 - groupW / 2;
                const row = values[c.key] ?? {};
                let stackAcc = 0;
                return (
                  <g key={c.key} onMouseMove={(e) => showTip(e, c.key)} style={{ ['--bar-delay' as string]: `${ci * 45}ms` }}>
                    <rect x={ci * band} y={0} width={band} height={h} className={cx('band-hit', hoverCat === c.key && 'is-hover')} fill="#14171c" fillOpacity={hoverCat === c.key ? 0.035 : 0} />
                    {series.map((s, si) => {
                      const v = row[s.key];
                      if (v == null || v <= 0) return null;
                      let bx: number, by: number, bh: number;
                      if (mode === 'stacked') {
                        bx = cx0;
                        by = y(stackAcc + v);
                        bh = y(stackAcc) - y(stackAcc + v);
                        stackAcc += v;
                        const isTop = series.slice(si + 1).every((x) => !(row[x.key] && (row[x.key] as number) > 0));
                        return (
                          <BarRect key={s.key} x={bx} y={by} w={barW} h={Math.max(0, bh - (stackAcc - v > 0 ? 2 : 0))} color={s.color} roundTop={isTop} onClick={onBar ? () => onBar(c.key, s.key) : undefined} />
                        );
                      }
                      bx = cx0 + si * (barW + 2);
                      by = y(v);
                      bh = h - by;
                      return <BarRect key={s.key} x={bx} y={by} w={barW} h={bh} color={s.color} roundTop onClick={onBar ? () => onBar(c.key, s.key) : undefined} />;
                    })}
                    {mode === 'stacked' && stackAcc > 0 && (
                      <text x={cx0 + barW / 2} y={y(stackAcc) - 7} className="bar-value" textAnchor="middle" fill="#353a42" fontSize={13} fontWeight={650}>
                        {format(stackAcc)}
                      </text>
                    )}
                    <text x={ci * band + band / 2} y={h + 22} className="tick tick-x" textAnchor="middle" fill="#353a42" fontSize={13.5} style={labelScale < 1 ? { fontSize: `${(13.5 * labelScale).toFixed(1)}px` } : undefined}>
                      {wrapLabels && c.label.includes(' ')
                        ? c.label.split(' ').map((word, wi) => (
                            <tspan key={wi} x={ci * band + band / 2} dy={wi === 0 ? 0 : 16}>
                              {word}
                            </tspan>
                          ))
                        : c.label}
                    </text>
                  </g>
                );
              })}
            </g>
          </svg>
        )}
        <Tooltip tip={tip} bounds={{ width }} />
      </div>
    </div>
  );
}

function BarRect({ x, y, w, h, color, roundTop, onClick }: { x: number; y: number; w: number; h: number; color: string; roundTop: boolean; onClick?: () => void }) {
  const r = Math.min(4, w / 2, h);
  const d = roundTop
    ? `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`
    : `M${x},${y + h} V${y} H${x + w} V${y + h} Z`;
  return <path d={d} fill={color} className={cx('bar', onClick && 'is-clickable')} onClick={onClick} style={{ animationDelay: 'var(--bar-delay, 0ms)' }} />;
}

/* ───────────── Line chart (monthly) ───────────── */

export interface LineSeries {
  key: string;
  label: string;
  color: string;
  points: (number | null)[];
  dashed?: boolean;
}

export function LineChart({
  series,
  height = 300,
  format = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 1 }),
  yMax,
  futureFrom,
  labels = MONTHS_SHORT,
  ariaLabel,
  onPoint,
}: {
  series: LineSeries[];
  height?: number;
  format?: (v: number) => string;
  yMax?: number;
  /** Index from which months are in the future (shaded, no data). */
  futureFrom?: number;
  labels?: string[];
  ariaLabel: string;
  onPoint?: (seriesKey: string, index: number) => void;
}) {
  const [ref, { width }] = useSize<HTMLDivElement>();
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const pad = { top: 16, right: 20, bottom: 34, left: 52 };
  const w = Math.max(0, width - pad.left - pad.right);
  const h = height - pad.top - pad.bottom;
  const shown = series.filter((s) => !hidden.has(s.key));
  const max = yMax ?? Math.max(1, ...shown.flatMap((s) => s.points.filter((p): p is number => p != null)));
  const lineInt = shown.every((s) => s.points.every((p) => p == null || Number.isInteger(p)));
  const ticks = yMax != null ? [0, 0.25, 0.5, 0.75, 1].map((t) => t * yMax) : niceTicks(max, 4, lineInt);
  const top = ticks[ticks.length - 1] || 1;
  const n = labels.length;
  const x = (i: number) => (n <= 1 ? w / 2 : (i / (n - 1)) * w);
  const y = (v: number) => h - (v / top) * h;

  const path = (pts: (number | null)[]) => {
    let d = '';
    let pen = false;
    pts.forEach((v, i) => {
      if (v == null) {
        pen = false;
        return;
      }
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };

  const onMove = (e: React.MouseEvent) => {
    const box = ref.current!.getBoundingClientRect();
    const px = e.clientX - box.left - pad.left;
    const i = Math.round((px / Math.max(1, w)) * (n - 1));
    setHoverIdx(Math.max(0, Math.min(n - 1, i)));
  };

  const tip: TipState | null =
    hoverIdx != null
      ? {
          x: pad.left + x(hoverIdx),
          y: pad.top + h / 2,
          content: (
            <>
              <div className="tip-title">{labels[hoverIdx]}</div>
              {futureFrom != null && hoverIdx >= futureFrom ? (
                <div className="tip-row">Future period</div>
              ) : (
                shown.map((s) => <TipRow key={s.key} color={s.color} label={s.label} value={s.points[hoverIdx] == null ? 'No data' : format(s.points[hoverIdx] as number)} />)
              )}
            </>
          ),
        }
      : null;

  return (
    <div className="chart">
      {series.length > 1 && (
        <Legend
          items={series.map((s) => ({ key: s.key, label: s.label, color: s.color, hidden: hidden.has(s.key) }))}
          onToggle={(k) =>
            setHidden((prev) => {
              const next = new Set(prev);
              if (next.has(k)) next.delete(k);
              else if (series.length - next.size > 1) next.add(k);
              return next;
            })
          }
        />
      )}
      <div ref={ref} className="chart-canvas" style={{ height }} onMouseMove={onMove} onMouseLeave={() => setHoverIdx(null)}>
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-label={ariaLabel}>
            <g transform={`translate(${pad.left},${pad.top})`}>
              {futureFrom != null && futureFrom < n && (
                <g>
                  <rect x={x(Math.max(0, futureFrom - 0.5))} y={0} width={w - x(Math.max(0, futureFrom - 0.5))} height={h} className="future-zone" fill="#14171c" fillOpacity={0.025} />
                  <text x={(x(Math.max(0, futureFrom - 0.5)) + w) / 2} y={14} className="future-label" textAnchor="middle" fill="#8a929d" fontSize={12} fontWeight={600}>
                    Future
                  </text>
                </g>
              )}
              {ticks.map((t) => (
                <g key={t}>
                  <line x1={0} x2={w} y1={y(t)} y2={y(t)} className={t === 0 ? 'axis-base' : 'grid'} stroke={t === 0 ? '#c9ced6' : '#eceef2'} strokeWidth={1} />
                  <text x={-10} y={y(t)} className="tick" textAnchor="end" dominantBaseline="middle" fill="#5d6672" fontSize={13}>
                    {format(t)}
                  </text>
                </g>
              ))}
              {labels.map((l, i) => {
                // On narrow charts show every 2nd or 3rd month so labels never collide (hovered month always shows).
                const spacing = n > 1 ? w / (n - 1) : w;
                const every = spacing < 20 ? 3 : spacing < 36 ? 2 : 1;
                if (i % every !== 0 && hoverIdx !== i) return null;
                return (
                  <text key={l + i} x={x(i)} y={h + 22} className={cx('tick tick-x', hoverIdx === i && 'is-hover')} textAnchor="middle" fill="#353a42" fontSize={13.5}>
                    {l}
                  </text>
                );
              })}
              {hoverIdx != null && <line x1={x(hoverIdx)} x2={x(hoverIdx)} y1={0} y2={h} className="crosshair" stroke="#b9bfc8" strokeWidth={1} />}
              {shown.map((s) => (
                <g key={s.key}>
                  <path
                    d={path(s.points)}
                    fill="none"
                    stroke={s.color}
                    strokeWidth={2.25}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    strokeDasharray={s.dashed ? '5 4' : undefined}
                    pathLength={s.dashed ? undefined : 1}
                    className={cx('line-path', !s.dashed && 'line-draw', s.dashed && 'line-fade')}
                  />
                  {s.points.map((v, i) =>
                    v == null ? null : (
                      <circle
                        key={i}
                        cx={x(i)}
                        cy={y(v)}
                        r={hoverIdx === i ? 6 : 4.5}
                        fill={s.color}
                        stroke="#ffffff"
                        strokeWidth={2}
                        className={cx('line-dot', onPoint && 'is-clickable')}
                        style={{ animationDelay: `${250 + i * 45}ms` }}
                        onClick={onPoint ? () => onPoint(s.key, i) : undefined}
                      />
                    ),
                  )}
                </g>
              ))}
            </g>
          </svg>
        )}
        <Tooltip tip={tip} bounds={{ width }} />
      </div>
    </div>
  );
}

/* ───────────── Horizontal stacked bars (HTML) ───────────── */

export function HBarStack({
  rows,
  segments,
  onRow,
  onSegment,
}: {
  rows: { key: string; label: ReactNode; values: Record<string, number>; aside?: ReactNode }[];
  segments: BarSeries[];
  onRow?: (key: string) => void;
  onSegment?: (rowKey: string, segKey: string) => void;
}) {
  // Same hover as the donut: the segment grows, the rest of that bar fades, and its count and share show.
  const [hover, setHover] = useState<{ row: string; seg: string } | null>(null);
  const max = Math.max(1, ...rows.map((r) => segments.reduce((s, x) => s + (r.values[x.key] ?? 0), 0)));
  return (
    <div className="hbars">
      {rows.map((r) => {
        const total = segments.reduce((s, x) => s + (r.values[x.key] ?? 0), 0);
        const hi = hover?.row === r.key ? segments.findIndex((s) => s.key === hover.seg && r.values[s.key]) : -1;
        const hovered = hi >= 0 ? segments[hi] : null;
        const hv = hovered ? r.values[hovered.key] : 0;
        const before = hovered ? segments.slice(0, hi).reduce((s, x) => s + (r.values[x.key] ?? 0), 0) : 0;
        return (
          <div key={r.key} className={cx('hbar-row', onRow && 'is-clickable')} onClick={onRow ? () => onRow(r.key) : undefined} role={onRow ? 'button' : undefined} tabIndex={onRow ? 0 : undefined} onKeyDown={(e) => onRow && e.key === 'Enter' && onRow(r.key)}>
            <div className="hbar-label">{r.label}</div>
            <div className="hbar-track">
              <div className="hbar-fill" style={{ width: `${(total / max) * 100}%` }} onMouseLeave={() => setHover(null)}>
                {segments.map((s) => {
                  const v = r.values[s.key] ?? 0;
                  if (!v) return null;
                  return (
                    <span
                      key={s.key}
                      className={cx('hbar-seg', hovered && (hovered.key === s.key ? 'is-hover' : 'is-dim'))}
                      style={{ flexGrow: v, background: s.color }}
                      role="img"
                      aria-label={`${s.label}: ${v}`}
                      onMouseEnter={() => setHover({ row: r.key, seg: s.key })}
                      onClick={
                        onSegment
                          ? (e) => {
                              e.stopPropagation();
                              onSegment(r.key, s.key);
                            }
                          : undefined
                      }
                    />
                  );
                })}
              </div>
              {hovered && (
                <div className="chart-tip hbar-tip" style={{ left: `${((before + hv / 2) / max) * 100}%` }}>
                  <TipRow
                    color={hovered.color}
                    label={hovered.label}
                    value={
                      <>
                        {hv} <span className="hbar-tip-share">{((hv / total) * 100).toFixed(1)}%</span>
                      </>
                    }
                  />
                </div>
              )}
            </div>
            <div className="hbar-total">{total}</div>
            {r.aside}
          </div>
        );
      })}
    </div>
  );
}
