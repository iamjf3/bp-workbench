import { useMemo, type ReactNode } from 'react';
import { completedIn, fmtPct, makePeriod, onTimeStats, firstPassStats, type Row } from '../domain/analytics';
import { addDays, diffDays, fmtDate, fmtDateTime, MONTHS_LONG, startOfWeek } from '../domain/dates';
import { goalTarget } from '../domain/goals';
import { goalLeft, goalProgress } from '../domain/lta';
import { useLookups, useLtaGoal } from '../state/hooks';
import { useData, useRows, useToday } from '../state/store';
import { navigate, openProposal, openRecords } from '../state/ui';
import { Donut, HBarStack, Legend } from '../ui/charts';
import { GoalsPanel } from '../ui/Goals';
import { IconAlert, IconChevronRight, IconRefresh } from '../ui/icons';
import { Avatar, CategoryChip, TierBadge, cx } from '../ui/primitives';

export function Overview() {
  const L = useLookups();
  const rows = useRows();
  const today = useToday();
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const agreements = useData((d) => d.agreements);
  const ltaGoal = goalTarget(useLtaGoal(), year);
  const ltas = goalProgress(agreements, year, ltaGoal, today).signed;
  const weekStart = startOfWeek(today);
  const weekEnd = addDays(weekStart, 6);

  const m = useMemo(() => {
    const active = rows.filter((r) => r.p.status === 'active');
    const dueWeek = active.filter((r) => r.p.dueDate && r.p.dueDate >= weekStart && r.p.dueDate <= weekEnd && !r.overdue);
    const overdue = active.filter((r) => r.overdue).sort((a, b) => (a.p.dueDate ?? '').localeCompare(b.p.dueDate ?? ''));
    const noDims = { employeeIds: [], categoryIds: [], tiers: [], refresh: 'all' as const };
    const thisMonth = completedIn(rows, { ...makePeriod('month', year, month, today), ...noDims });
    const ytd = completedIn(rows, { ...makePeriod('ytd', year, month, today), ...noDims });
    const otd = onTimeStats(ytd);
    const fpa = firstPassStats(ytd);
    const upcoming = active.filter((r) => r.p.dueDate && r.p.dueDate >= today && diffDays(today, r.p.dueDate) <= 14).sort((a, b) => (a.p.dueDate ?? '').localeCompare(b.p.dueDate ?? ''));
    const high = active.filter((r) => r.complexity.tier === 'C4' || r.complexity.tier === 'C5').sort((a, b) => (b.complexity.final ?? 0) - (a.complexity.final ?? 0));
    const unscored = active.filter((r) => !r.complexity.complete && !r.complexity.notTracked);
    const recent = rows
      .filter((r) => !r.historical)
      .flatMap((r) => r.p.activity.map((a) => ({ a, r })))
      .sort((x, y) => y.a.at.localeCompare(x.a.at))
      .slice(0, 9);
    return { active, dueWeek, overdue, thisMonth, ytd, otd, fpa, upcoming, high, unscored, recent };
  }, [rows, today, weekStart, weekEnd, year, month]);

  const byCat = L.categories.map((c) => ({ key: c.id, label: c.name, color: c.color, value: m.active.filter((r) => r.p.category === c.id).length }));
  const workloadEmployees = L.employees.filter((e) => e.active || m.active.some((r) => r.p.assigneeId === e.id));

  return (
    <div className="page page-overview">
      <div className="page-head">
        <h1>Overview</h1>
        <div className="page-meta">
          {new Date(today + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}
        </div>
      </div>

      <section className="kpi-strip kpi-strip-7" aria-label="Key metrics">
        <Kpi label="Active proposals" value={m.active.length} sub={`${m.unscored.length} awaiting complexity score`} onClick={() => navigate('board')} />
        <Kpi label="Due this week" value={m.dueWeek.length} sub={`${fmtDate(weekStart)} – ${fmtDate(weekEnd)}`} onClick={() => navigate('board', { due: 'week' })} />
        <Kpi label="Overdue" value={m.overdue.length} tone={m.overdue.length ? 'bad' : undefined} sub={m.overdue.length ? `Oldest ${diffDays(m.overdue[0].p.dueDate!, today)}d past due` : 'Nothing overdue'} onClick={() => navigate('board', { due: 'overdue' })} />
        <Kpi label={`Completed in ${MONTHS_LONG[month - 1]}`} value={m.thisMonth.length} sub={`${m.ytd.length} year to date`} onClick={() => openRecords({ title: `Completed in ${MONTHS_LONG[month - 1]} ${year}`, ids: m.thisMonth.map((r) => r.key) })} />
        <Kpi label="On-time delivery" value={fmtPct(m.otd.rate)} sub={`YTD · ${m.otd.onTime} of ${m.otd.eligible}${m.otd.viaException ? ` · ${m.otd.viaException} by exception` : ''}`} onClick={() => navigate('analytics', { view: 'team', focus: 'otd' })} />
        <Kpi label="First-pass accuracy" value={fmtPct(m.fpa.rate)} sub={`YTD · ${m.fpa.corrections} needed corrections`} onClick={() => navigate('analytics', { view: 'team', focus: 'fpa' })} />
        <Kpi label="LTAs" value={<>{ltas}<span className="kpi-of">/ {ltaGoal}</span></>} sub={`${year} goal · ${goalLeft(ltas, ltaGoal)}`} onClick={() => navigate('ltas')} />
      </section>

      <GoalsPanel year={year} />

      <div className="grid-2-1">
        <section className="panel">
          <header className="panel-head">
            <h2>Team workload</h2>
            <Legend items={L.categories.map((c) => ({ key: c.id, label: c.name, color: c.color }))} />
          </header>
          <HBarStack
            segments={L.categories.map((c) => ({ key: c.id, label: c.name, color: c.color }))}
            rows={workloadEmployees.map((e) => {
              const mine = m.active.filter((r) => r.p.assigneeId === e.id);
              const od = mine.filter((r) => r.overdue).length;
              return {
                key: e.id,
                label: (
                  <span className="emp-name">
                    <Avatar employee={e} size={28} />
                    <span>{e.displayName}</span>
                  </span>
                ),
                values: Object.fromEntries(L.categories.map((c) => [c.id, mine.filter((r) => r.p.category === c.id).length])),
                aside: <span className={cx('hbar-aside', od > 0 && 'text-bad')}>{od ? `${od} overdue` : ''}</span>,
              };
            })}
            onRow={(id) => navigate('board', { employee: id })}
            onSegment={(id, cat) => navigate('board', { employee: id, category: cat })}
          />
          <div className="panel-foot">
            <span className="muted">Complexity points in flight:</span>
            {workloadEmployees.map((e) => {
              const pts = m.active.filter((r) => r.p.assigneeId === e.id).reduce((s, r) => s + (r.complexity.final ?? 0), 0);
              return (
                <span key={e.id} className="pts-chip">
                  <span className="dot" style={{ background: e.color }} />
                  {e.displayName} <b>{Math.round(pts)}</b>
                </span>
              );
            })}
          </div>
        </section>
        <section className="panel">
          <header className="panel-head">
            <h2>Active by category</h2>
          </header>
          <div className="donut-row">
            <Donut
              slices={byCat}
              centerValue={m.active.length}
              centerLabel="Active"
              size={200}
              thickness={26}
              ariaLabel="Active proposals by category"
              onSlice={(k) => navigate('tracker/' + k)}
            />
            <Legend layout="column" items={byCat.map((s) => ({ key: s.key, label: s.label, color: s.color, value: s.value }))} onClick={(k) => navigate('tracker/' + k)} />
          </div>
        </section>
      </div>

      <div className="grid-3">
        <ListPanel
          title="Overdue"
          count={m.overdue.length}
          tone="bad"
          rows={m.overdue}
          empty="Nothing overdue."
          right={(r) => <span className="text-bad strong">{diffDays(r.p.dueDate!, today)}d late</span>}
          more={() => navigate('board', { due: 'overdue' })}
        />
        <ListPanel
          title="Upcoming deadlines"
          count={m.upcoming.length}
          rows={m.upcoming}
          empty="No deadlines in the next 14 days."
          right={(r) => {
            const n = diffDays(today, r.p.dueDate!);
            return <span className={cx(n <= 2 && 'text-warn', 'strong')}>{n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : fmtDate(r.p.dueDate)}</span>;
          }}
          more={() => navigate('board', { due: 'next14' })}
        />
        <ListPanel
          title="High complexity in flight"
          count={m.high.length}
          rows={m.high}
          empty="No active C4 or C5 proposals."
          right={(r) => <TierBadge na={r.complexity.notTracked} tier={r.complexity.tier} tiers={L.config.tiers} />}
          more={() => navigate('board', { tier: 'C4,C5' })}
        />
      </div>

      <section className="panel">
        <header className="panel-head">
          <h2>Recent activity</h2>
        </header>
        <ul className="activity-feed">
          {m.recent.map(({ a, r }) => (
            <li key={a.id}>
              <button type="button" className="activity-row" onClick={() => openProposal(r.p.id)}>
                <Avatar employee={L.empById.get(r.p.assigneeId)} size={26} />
                <span className="mono strong">{r.p.bpNumber}</span>
                <span className="activity-text">{a.summary}</span>
                <span className="muted activity-when">{fmtDateTime(a.at)}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function Kpi({ label, value, sub, onClick, tone }: { label: string; value: ReactNode; sub?: string; onClick?: () => void; tone?: 'bad' }) {
  return (
    <button type="button" className={cx('kpi', tone && `kpi-${tone}`)} onClick={onClick}>
      <span className="kpi-label">
        {label}
        <IconChevronRight size={15} className="kpi-chev" />
      </span>
      <span className="kpi-value">{value}</span>
      {sub && <span className="kpi-sub">{sub}</span>}
    </button>
  );
}

function ListPanel({ title, count, rows, empty, right, more, tone }: { title: string; count: number; rows: Row[]; empty: string; right: (r: Row) => React.ReactNode; more: () => void; tone?: 'bad' }) {
  const L = useLookups();
  return (
    <section className="panel list-panel">
      <header className="panel-head">
        <h2>
          {title} <span className={cx('count-pill', tone === 'bad' && count > 0 && 'is-overdue')}>{count}</span>
        </h2>
        {count > 6 && (
          <button type="button" className="link-btn" onClick={more}>
            View all
          </button>
        )}
      </header>
      {rows.length === 0 ? (
        <p className="muted pad-sm">{empty}</p>
      ) : (
        <ul className="mini-list">
          {rows.slice(0, 6).map((r) => (
            <li key={r.key}>
              <button type="button" className="mini-row" onClick={() => openProposal(r.p.id)}>
                <Avatar employee={L.empById.get(r.p.assigneeId)} size={24} />
                <span className="mini-main">
                  <span className="mono strong">
                    {r.p.bpNumber}
                    {r.p.isRefresh && <IconRefresh size={12} className="inline-icon" />}
                    {r.overdue && tone !== 'bad' && <IconAlert size={12} className="inline-icon text-bad" />}
                  </span>
                  <CategoryChip category={L.catById.get(r.p.category)} compact />
                </span>
                <span className="mini-right">{right(r)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
