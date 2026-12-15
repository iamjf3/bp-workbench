import type { ReactNode } from 'react';
import { fmtPct, previousPeriod, hasCoverage, completedIn, summarize, type Filters, type Period, type Row, type Summary } from '../../domain/analytics';
import { fmtDate, MONTHS_LONG } from '../../domain/dates';
import { OUTCOME } from '../../domain/defaults';
import { openRecords } from '../../state/ui';
import { Donut, Legend } from '../../ui/charts';
import { cx } from '../../ui/primitives';

export const fmtDays = (v: number | null) => (v == null ? '—' : `${v.toFixed(1).replace(/\.0$/, '')}`);
export const fmtScore = (v: number | null) => (v == null ? '—' : v.toFixed(1));

export function periodLabel(p: Period): string {
  if (p.kind === 'month') return `${MONTHS_LONG[p.month - 1]} ${p.year}`;
  if (p.kind === 'year') return `Full year ${p.year}`;
  if (p.kind === 'ytd') return `${p.year} year to date · ${fmtDate(p.start)} – ${fmtDate(p.end)}`;
  return `${fmtDate(p.start, true)} – ${fmtDate(p.end, true)}`;
}

export interface Comparison {
  prev: Summary | null;
  label: string;
}

/** Previous equivalent period, only when the dataset actually covers it (never fabricated). */
export function comparison(rows: Row[], period: Period, dims: Omit<Filters, 'start' | 'end'>, today: string): Comparison {
  // Compare like with like: a period still in progress is compared up to the same point.
  const effective = period.end > today ? { ...period, end: today } : period;
  if (effective.start > effective.end) return { prev: null, label: '' };
  const pp = previousPeriod(effective);
  if (!pp || !hasCoverage(rows, pp.start, pp.end)) return { prev: null, label: '' };
  const partialMonth = period.kind === 'month' && effective.end !== period.end;
  const label =
    period.kind === 'month'
      ? partialMonth
        ? `vs ${MONTHS_LONG[pp.month - 1].slice(0, 3)} 1–${Number(pp.end.slice(8, 10))}`
        : `vs ${MONTHS_LONG[pp.month - 1]}`
      : `vs same period ${pp.year}`;
  return { prev: summarize(completedIn(rows, { ...dims, start: pp.start, end: pp.end })), label };
}

export function Delta({ cur, prev, kind, betterWhen = 'up', label }: { cur: number | null; prev: number | null | undefined; kind: 'count' | 'pct' | 'days' | 'score'; betterWhen?: 'up' | 'down' | 'neutral'; label: string }) {
  if (cur == null || prev == null) return null;
  const d = cur - prev;
  if (Math.abs(d) < 1e-9) return <span className="delta">No change {label}</span>;
  const good = betterWhen === 'neutral' ? null : betterWhen === 'up' ? d > 0 : d < 0;
  const txt = kind === 'pct' ? `${(Math.abs(d) * 100).toFixed(1)} pts` : kind === 'count' ? Math.abs(d).toLocaleString('en-US') : Math.abs(d).toFixed(1);
  return (
    <span className={cx('delta', good === true && 'good', good === false && 'bad')}>
      {d > 0 ? '▲' : '▼'} {txt} {label}
    </span>
  );
}

export function KpiTile({ label, value, unit, sub, delta, onClick }: { label: string; value: ReactNode; unit?: string; sub?: ReactNode; delta?: ReactNode; onClick?: () => void }) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag type={onClick ? 'button' : undefined} className={cx('kpi', !onClick && 'is-static')} onClick={onClick}>
      <span className="kpi-label">{label}</span>
      <span className="kpi-value">
        {value}
        {unit && value !== '—' && <span className="kpi-unit">{unit}</span>}
      </span>
      {delta}
      {sub && <span className="kpi-sub">{sub}</span>}
    </Tag>
  );
}

export function Panel({ title, children, actions, className, id }: { title: ReactNode; children: ReactNode; actions?: ReactNode; className?: string; id?: string }) {
  return (
    <section className={cx('panel', className)} id={id}>
      <header className="panel-head">
        <h2>{title}</h2>
        {actions && <div className="panel-actions">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

export function SectionTitle({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <h2 className="section-title" id={id}>
      {children}
    </h2>
  );
}

/** On-time donut: on time, on time via documented exception, late. */
export function OnTimeDonut({ s, rows, title, size = 210 }: { s: Summary; rows: Row[]; title: string; size?: number }) {
  const o = s.onTime;
  const slices = [
    { key: 'ontime', label: 'On time', value: o.onTime - o.viaException, color: OUTCOME.good },
    { key: 'exception', label: 'On time by exception', value: o.viaException, color: OUTCOME.exception },
    { key: 'late', label: 'Late', value: o.late, color: OUTCOME.bad },
  ];
  const pick = (k: string) => {
    const ids = rows.filter((r) => (k === 'late' ? r.onTimeAdjusted === false : k === 'exception' ? r.viaException : r.onTimeRaw === true)).map((r) => r.key);
    openRecords({ title: `${title} — ${slices.find((x) => x.key === k)?.label}`, ids });
  };
  return (
    <div className="outcome-block">
      <Donut slices={slices} centerValue={fmtPct(o.rate)} centerLabel="On time" size={size} ariaLabel={`${title}: ${fmtPct(o.rate)} on time`} onSlice={pick} />
      <div className="outcome-stats">
        <Legend layout="column" items={slices.map((x) => ({ key: x.key, label: x.label, color: x.color, value: x.value }))} onClick={pick} />
        <dl className="stat-list">
          <div><dt>Eligible completed</dt><dd>{o.eligible}</dd></div>
          <div><dt>Raw on-time</dt><dd>{fmtPct(o.rawRate)} <span className="muted">({o.rawOnTime})</span></dd></div>
          {o.missingDueDate > 0 && <div><dt>Missing due date</dt><dd className="text-warn">{o.missingDueDate} excluded</dd></div>}
        </dl>
      </div>
    </div>
  );
}

export function FirstPassDonut({ s, rows, title, size = 210 }: { s: Summary; rows: Row[]; title: string; size?: number }) {
  const f = s.firstPass;
  const slices = [
    { key: 'accurate', label: 'First-pass accurate', value: f.accurate, color: OUTCOME.good },
    { key: 'corrections', label: 'Corrections required', value: f.corrections, color: OUTCOME.bad },
  ];
  const pick = (k: string) => openRecords({ title: `${title} — ${slices.find((x) => x.key === k)?.label}`, ids: rows.filter((r) => r.p.firstPass.status === k && !r.p.untracked?.includes('firstPass')).map((r) => r.key) });
  return (
    <div className="outcome-block">
      <Donut slices={slices} centerValue={fmtPct(f.rate)} centerLabel="Accurate" size={size} ariaLabel={`${title}: ${fmtPct(f.rate)}`} onSlice={pick} />
      <div className="outcome-stats">
        <Legend layout="column" items={slices.map((x) => ({ key: x.key, label: x.label, color: x.color, value: x.value }))} onClick={pick} />
        <dl className="stat-list">
          <div><dt>Completed proposals</dt><dd>{f.eligible}</dd></div>
          {f.notTracked > 0 && <div><dt>Not tracked (N/A, excluded)</dt><dd>{f.notTracked}</dd></div>}
        </dl>
      </div>
    </div>
  );
}

/** `rest` colors the remainder: red for a miss rate, neutral for progress toward a goal. */
export function MiniDonut({ value, color = OUTCOME.good, size = 44, rest = OUTCOME.bad }: { value: number | null; color?: string; size?: number; rest?: string }) {
  const r = size / 2 - 4;
  const C = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true" className="mini-donut">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#eceef2" strokeWidth={6} />
      {value != null && (
        <>
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={rest} strokeWidth={6} opacity={value < 1 ? 1 : 0} />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={color}
            strokeWidth={6}
            strokeDasharray={`${value * C} ${C}`}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
            className="donut-seg mini-arc"
            style={{ ['--len' as string]: `${value * C}px`, ['--c' as string]: `${C}px` }}
          />
        </>
      )}
    </svg>
  );
}

export function NoData({ children = 'No completed proposals in this period.' }: { children?: ReactNode }) {
  return <div className="no-data">{children}</div>;
}

/** First column is a label; the rest are right-aligned numbers unless `text` is set. */
export function DataTable({ head, rows, foot, text }: { head: ReactNode[]; rows: ReactNode[][]; foot?: ReactNode[]; text?: boolean }) {
  return (
    <div className="table-scroll">
    <table className="data-table">
      <thead>
        <tr>
          {head.map((h, i) => (
            <th key={i} className={i > 0 && !text ? 'num' : undefined}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            {r.map((c, j) => (
              <td key={j} className={j > 0 && !text ? 'num' : undefined}>
                {c}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
      {foot && (
        <tfoot>
          <tr>
            {foot.map((c, j) => (
              <td key={j} className={j > 0 && !text ? 'num' : undefined}>
                {c}
              </td>
            ))}
          </tr>
        </tfoot>
      )}
    </table>
    </div>
  );
}

export function Swatch({ color, label }: { color: string; label: ReactNode }) {
  return (
    <span className="swatch-label">
      <span className="dot" style={{ background: color }} />
      {label}
    </span>
  );
}

export function ClickCount({ n, onClick }: { n: number; onClick: () => void }) {
  if (!n) return <span className="muted">0</span>;
  return (
    <button type="button" className="count-link" onClick={onClick}>
      {n}
    </button>
  );
}
