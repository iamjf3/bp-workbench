import { useMemo, useState } from 'react';
import { completedIn, countBy, credited, fmtPct, groupRows, summarize, type Row } from '../../domain/analytics';
import { fmtDate } from '../../domain/dates';
import { LEAD_STAT_COLORS, SHARED_COLOR } from '../../domain/defaults';
import type { CategoryId, TierCode } from '../../domain/types';
import { useLookups } from '../../state/hooks';
import { useData, useRows } from '../../state/store';
import { openProposal, openRecords } from '../../state/ui';
import { BarChart, Donut, Legend } from '../../ui/charts';
import { IconRefresh, IconSearch } from '../../ui/icons';
import { Avatar, CategoryChip, Segmented, TierBadge, cx } from '../../ui/primitives';
import type { AnalyticsScope } from '../Analytics';
import { GoalsPanel } from '../../ui/Goals';
import { IndividualLtaSection } from './LtaAnalytics';
import { PersonLtaKpi, PersonLtaPanel } from './LtaGoal';
import { ClickCount, comparison, DataTable, Delta, FirstPassDonut, fmtDays, fmtScore, KpiTile, NoData, OnTimeDonut, Panel, Swatch } from './shared';
import { CategoryBars, Trends } from './TeamAnalytics';

export function IndividualAnalytics({ scope, employeeId, onSelect }: { scope: AnalyticsScope; employeeId: string; onSelect: (id: string) => void }) {
  const L = useLookups();
  const rows = useRows();
  const leadUnit = useData((d) => d.settings.leadTimeUnit);
  const emp = L.empById.get(employeeId);
  const filters = { ...scope.filters, employeeIds: [employeeId] };
  const dims = { ...scope.dims, employeeIds: [employeeId] };
  const done = useMemo(() => completedIn(rows, filters), [rows, filters.start, filters.end, filters.categoryIds, filters.tiers, filters.refresh, employeeId]); // eslint-disable-line react-hooks/exhaustive-deps
  const s = useMemo(() => summarize(done), [done]);
  const cmp = useMemo(() => comparison(rows, scope.period, dims, scope.today), [rows, scope.period, employeeId, scope.dims, scope.today]); // eslint-disable-line react-hooks/exhaustive-deps
  const active = rows.filter((r) => r.p.status === 'active' && r.p.assigneeId === employeeId);
  const catIds = L.categories.map((c) => c.id);
  const catCounts = countBy(done, (r) => r.p.category, catIds);
  const byCat = groupRows(done, (r) => r.p.category);
  const refreshes = done.filter((r) => r.p.isRefresh);
  const rec = (title: string, list: Row[]) => openRecords({ title: `${emp?.displayName} — ${title}`, ids: list.map((r) => r.key) });

  return (
    <div className="stack-xl" style={{ ['--emp' as string]: emp?.color }}>
      <div className="emp-selector" role="radiogroup" aria-label="Employee" data-pdf-skip>
        {L.employees
          .filter((e) => e.active || rows.some((r) => credited(r, e.id) && r.p.status === 'completed'))
          .map((e) => (
            <button key={e.id} type="button" role="radio" aria-checked={e.id === employeeId} className={cx('emp-tab', e.id === employeeId && 'is-on')} style={{ ['--emp' as string]: e.color }} onClick={() => onSelect(e.id)}>
              <Avatar employee={e} size={36} />
              <span>
                <span className="emp-tab-name">{e.displayName}</span>
                <span className="emp-tab-sub">{rows.filter((r) => r.p.status === 'active' && r.p.assigneeId === e.id).length} active{!e.active ? ' · archived' : ''}</span>
              </span>
            </button>
          ))}
      </div>

      <section className="kpi-strip kpi-strip-8" aria-label={`${emp?.displayName} KPIs`}>
        <KpiTile label="Completed" value={s.completed} delta={<Delta cur={s.completed} prev={cmp.prev?.completed} kind="count" betterWhen="neutral" label={cmp.label} />} sub={`${s.completed - s.shared} solo · ${s.shared} shared`} onClick={() => rec('completed', done)} />
        <KpiTile label="On-time delivery" value={fmtPct(s.onTime.rate)} delta={<Delta cur={s.onTime.rate} prev={cmp.prev?.onTime.rate} kind="pct" label={cmp.label} />} sub={`Raw ${fmtPct(s.onTime.rawRate)}`} />
        <KpiTile label="First-pass accuracy" value={fmtPct(s.firstPass.rate)} delta={<Delta cur={s.firstPass.rate} prev={cmp.prev?.firstPass.rate} kind="pct" label={cmp.label} />} />
        <PersonLtaKpi scope={scope} employeeId={employeeId} />
        <KpiTile label="Average lead time" value={fmtDays(s.lead.avg)} unit={leadUnit === 'business' ? 'bus. days' : 'days'} delta={<Delta cur={s.lead.avg} prev={cmp.prev?.lead.avg} kind="days" betterWhen="down" label={cmp.label} />} />
        <KpiTile label="Completed refreshes" value={s.refreshes} sub={`${fmtPct(s.refreshRate)} of completed`} onClick={() => rec('refreshes', refreshes)} />
        <KpiTile label="Average complexity" value={fmtScore(s.complexity.avg)} sub={`${Math.round(s.complexity.totalPoints).toLocaleString()} points*`} />
        <KpiTile label="Active workload" value={active.length} sub={`${active.filter((r) => r.overdue).length} overdue · now`} onClick={() => openRecords({ title: `${emp?.displayName} — active workload`, ids: active.map((r) => r.key) })} />
      </section>

      {s.completed === 0 ? (
        <>
          <Panel title="No completed proposals">
            <NoData>{emp?.displayName} has no completed proposals in this period with the current filters.</NoData>
          </Panel>
          <PersonLtaPanel scope={scope} employeeId={employeeId} />
          <GoalsPanel year={scope.year} employeeId={employeeId} />
        </>
      ) : (
        <>
          <div className="grid-2">
            <Panel title="Proposal volume by category">
              <CategoryBars counts={catCounts} height={280} label={`${emp?.displayName} completed by category`} onBar={(c) => rec(L.catById.get(c as CategoryId)!.name, byCat.get(c as CategoryId) ?? [])} />
            </Panel>
            <Panel title="Category mix">
              <div className="donut-row">
                <Donut slices={L.categories.map((c) => ({ key: c.id, label: c.name, color: c.color, value: catCounts[c.id] }))} centerValue={s.completed} centerLabel="Completed" ariaLabel="Category mix" size={200} onSlice={(k) => rec(L.catById.get(k as CategoryId)!.name, byCat.get(k as CategoryId) ?? [])} />
                <DataTable
                  head={['Category', 'Completed', 'Share']}
                  rows={L.categories.map((c) => [<Swatch key={c.id} color={c.color} label={c.name} />, <ClickCount key="n" n={catCounts[c.id]} onClick={() => rec(c.name, byCat.get(c.id) ?? [])} />, fmtPct(catCounts[c.id] / s.completed)])}
                  foot={['Total', s.completed, '100%']}
                />
              </div>
            </Panel>
          </div>

          <div className="grid-majors">
            <Panel title="On-time delivery">
              <OnTimeDonut s={s} rows={done} title={`${emp?.displayName} on-time delivery`} size={190} />
              {s.onTime.viaException > 0 && (
                <ul className="exception-list">
                  {done
                    .filter((r) => r.viaException)
                    .slice(0, 5)
                    .map((r) => (
                      <li key={r.key}>
                        <button type="button" className="link-btn mono" onClick={() => openProposal(r.p.id)}>
                          {r.p.bpNumber}
                        </button>
                        <span>{r.p.deliveryException?.reason}</span>
                        <span className="muted">due {fmtDate(r.p.dueDate)} · done {fmtDate(r.p.completedDate)}</span>
                      </li>
                    ))}
                </ul>
              )}
            </Panel>
            <Panel title="First-pass accuracy">
              <FirstPassDonut s={s} rows={done} title={`${emp?.displayName} first-pass accuracy`} size={190} />
            </Panel>
            <PersonLtaPanel scope={scope} employeeId={employeeId} />
          </div>

          <GoalsPanel year={scope.year} employeeId={employeeId} />

          <SharedWork done={done} employeeId={employeeId} onRecords={rec} />

          <div className="grid-2">
            <Panel title="Completed refreshes by category">
              <div className="refresh-inline">
                <div className="big-stat">
                  <span className="big-num">{refreshes.length}</span>
                  <span className="big-lbl">refreshes · {fmtPct(s.refreshRate)} of completed</span>
                </div>
              </div>
              <CategoryBars counts={countBy(refreshes, (r) => r.p.category, catIds)} height={220} label="Refreshes by category" onBar={(c) => rec(`refreshes — ${L.catById.get(c as CategoryId)?.name}`, refreshes.filter((r) => r.p.category === c))} />
            </Panel>
            <Panel title="Complexity mix">
              <div className="donut-row">
                <Donut
                  slices={L.config.tiers.map((t) => ({ key: t.code, label: `${t.code} ${t.label}`, color: t.color, value: s.complexity.byTier[t.code] }))}
                  centerValue={fmtScore(s.complexity.avg)}
                  centerLabel="Avg score"
                  size={200}
                  ariaLabel="Complexity mix"
                  onSlice={(k) => rec(`complexity ${k}`, done.filter((r) => r.complexity.tier === k))}
                />
                <Legend layout="column" items={L.config.tiers.map((t) => ({ key: t.code, label: `${t.code} ${t.label}`, color: t.color, value: s.complexity.byTier[t.code as TierCode] }))} />
              </div>
              {s.complexity.incomplete > 0 && <p className="muted small">{s.complexity.incomplete} completed with incomplete assessment (excluded).</p>}
              {s.complexity.notTracked > 0 && <p className="muted small">{s.complexity.notTracked} with complexity N/A — not tracked (excluded).</p>}
            </Panel>
          </div>

          <Panel title={`Lead time by category (${leadUnit === 'business' ? 'business days' : 'days'})`}>
            <BarChart
              ariaLabel="Lead time by category"
              categories={L.categories.map((c) => ({ key: c.id, label: c.name }))}
              series={[
                { key: 'min', label: 'Minimum', color: LEAD_STAT_COLORS.min },
                { key: 'avg', label: 'Average', color: LEAD_STAT_COLORS.avg },
                { key: 'max', label: 'Maximum', color: LEAD_STAT_COLORS.max },
              ]}
              values={Object.fromEntries(L.categories.map((c) => {
                const l = summarize(byCat.get(c.id) ?? []).lead;
                return [c.id, { min: l.min, avg: l.avg, max: l.max }];
              }))}
              yLabel="Days"
              height={280}
            />
          </Panel>
        </>
      )}

      <IndividualLtaSection scope={scope} employeeId={employeeId} />

      <Trends scope={{ ...scope, dims }} employeeId={employeeId} />

      <Panel title="Proposal history">
        <History employeeId={employeeId} done={done} active={active} />
      </Panel>
    </div>
  );
}

function History({ done, active }: { employeeId: string; done: Row[]; active: Row[] }) {
  const L = useLookups();
  const [which, setWhich] = useState<'completed' | 'active'>('completed');
  const [q, setQ] = useState('');
  const list = (which === 'completed' ? done : active)
    .filter((r) => !q || r.p.bpNumber.toLowerCase().includes(q.toLowerCase()) || r.p.partNumber.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => (b.p.completedDate ?? b.p.dueDate ?? '').localeCompare(a.p.completedDate ?? a.p.dueDate ?? ''));
  return (
    <>
      <div className="filter-bar filter-bar-flat">
        <Segmented size="sm" label="History type" value={which} onChange={setWhich} options={[{ value: 'completed', label: `Completed in period (${done.length})` }, { value: 'active', label: `Active now (${active.length})` }]} />
        <div className="search-box">
          <IconSearch size={16} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by B&P or part" aria-label="Filter history" />
        </div>
      </div>
      <div className="table-scroll max-h">
        <table className="records-table">
          <thead>
            <tr>
              <th>B&P</th>
              <th>Category</th>
              <th>Kickoff</th>
              <th>Due</th>
              <th>Completed</th>
              <th>Tier</th>
              <th>On time</th>
              <th>First pass</th>
              <th className="num">Lead</th>
            </tr>
          </thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.key} onClick={() => openProposal(r.p.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && openProposal(r.p.id)}>
                <td className="mono strong">
                  {r.p.bpNumber}
                  {r.p.isRefresh && <IconRefresh size={13} className="inline-icon" />}
                </td>
                <td><CategoryChip category={L.catById.get(r.p.category)} compact /></td>
                <td>{fmtDate(r.p.kickoffDate)}</td>
                <td className={cx(r.overdue && 'text-bad')}>{fmtDate(r.p.dueDate)}</td>
                <td>{fmtDate(r.p.completedDate)}</td>
                <td><TierBadge na={r.complexity.notTracked} tier={r.complexity.tier} tiers={L.config.tiers} incomplete /></td>
                <td>{r.onTimeAdjusted == null ? <span className="muted">—</span> : <span className={cx('outcome', r.onTimeAdjusted ? 'good' : 'bad')}>{r.onTimeAdjusted ? (r.viaException ? 'Exception' : 'On time') : 'Late'}</span>}</td>
                <td>{r.p.status === 'completed' ? <span className={cx('outcome', r.p.firstPass.status === 'accurate' ? 'good' : 'bad')}>{r.p.firstPass.status === 'accurate' ? 'Accurate' : 'Corrected'}</span> : <span className="muted">—</span>}</td>
                <td className="num">{r.leadTime ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!list.length && <NoData>No proposals.</NoData>}
      </div>
    </>
  );
}

/** Solo vs shared completions for one person, and who they shared with. */
function SharedWork({ done, employeeId, onRecords }: { done: Row[]; employeeId: string; onRecords: (title: string, list: Row[]) => void }) {
  const L = useLookups();
  const emp = L.empById.get(employeeId);
  const shared = done.filter((r) => r.shared);
  const solo = done.filter((r) => !r.shared);
  const partners = L.employees
    .filter((e) => e.id !== employeeId)
    .map((e) => ({ e, list: shared.filter((r) => credited(r, e.id)) }))
    .filter((x) => x.list.length);
  return (
    <Panel title="Solo and shared work">
      <div className="donut-row">
        <Donut
          slices={[
            { key: 'solo', label: 'Solo', color: emp?.color ?? '#5D6672', value: solo.length },
            { key: 'shared', label: 'Shared', color: SHARED_COLOR, value: shared.length },
          ]}
          centerValue={done.length}
          centerLabel="Credited"
          ariaLabel={`${emp?.displayName} solo and shared proposals`}
          size={200}
          onSlice={(k) => onRecords(k === 'shared' ? 'shared proposals' : 'solo proposals', k === 'shared' ? shared : solo)}
        />
        <DataTable
          head={['', 'Proposals', 'Share']}
          rows={[
            [<Swatch key="solo" color={emp?.color ?? '#5D6672'} label="Solo" />, <ClickCount key="n" n={solo.length} onClick={() => onRecords('solo proposals', solo)} />, fmtPct(done.length ? solo.length / done.length : null)],
            [<Swatch key="sh" color={SHARED_COLOR} label="Shared" />, <ClickCount key="n" n={shared.length} onClick={() => onRecords('shared proposals', shared)} />, fmtPct(done.length ? shared.length / done.length : null)],
            ...partners.map(({ e, list }) => [
              <span key={e.id} className="emp-link is-indent">
                <Avatar employee={e} size={20} />
                with {e.displayName}
              </span>,
              <ClickCount key="n" n={list.length} onClick={() => onRecords(`shared with ${e.displayName}`, list)} />,
              '',
            ]),
          ]}
          foot={['Total credited', done.length, '100%']}
        />
      </div>
    </Panel>
  );
}
