import { useMemo, useState } from 'react';
import { completedIn, contributionSplit, countBy, credited, creditCounts, fmtPct, groupRows, monthlySeries, summarize, type Row, type TrendMetric } from '../../domain/analytics';
import { LEAD_STAT_COLORS, SHARED_COLOR } from '../../domain/defaults';
import type { CategoryId, RefreshMode, TierCode } from '../../domain/types';
import { useLookups } from '../../state/hooks';
import { store, useData, useRows } from '../../state/store';
import { openRecords } from '../../state/ui';
import { BarChart, Donut, LineChart, Legend } from '../../ui/charts';
import { Avatar, Segmented, Select } from '../../ui/primitives';
import type { AnalyticsScope } from '../Analytics';
import { GoalsPanel } from '../../ui/Goals';
import { TeamLtaSection } from './LtaAnalytics';
import { GoalSwitch, LtaGoalCell, TeamLtaKpi, TeamLtaPanel } from './LtaGoal';
import { ClickCount, comparison, DataTable, Delta, FirstPassDonut, fmtDays, fmtScore, KpiTile, MiniDonut, NoData, OnTimeDonut, Panel, SectionTitle, Swatch } from './shared';

const TIER_CODES: TierCode[] = ['C1', 'C2', 'C3', 'C4', 'C5'];

export function TeamAnalytics({ scope, onEmployee }: { scope: AnalyticsScope; onEmployee: (id: string) => void }) {
  const L = useLookups();
  const rows = useRows();
  const leadUnit = useData((d) => d.settings.leadTimeUnit);
  const done = useMemo(() => completedIn(rows, scope.filters), [rows, scope.filters]);
  const s = useMemo(() => summarize(done), [done]);
  const cmp = useMemo(() => comparison(rows, scope.period, scope.dims, scope.today), [rows, scope.period, scope.dims, scope.today]);
  const [volMode, setVolMode] = useState<'grouped' | 'stacked'>('grouped');
  const empIds = L.employees.map((e) => e.id);
  // When the employee filter is set, show only the selected people instead of zero rows for the rest.
  const contributingEmps = L.employees.filter((e) =>
    scope.dims.employeeIds.length ? scope.dims.employeeIds.includes(e.id) : e.active || done.some((r) => credited(r, e.id)),
  );
  // Per-person lists credit a shared proposal to everyone on it.
  const byEmp = new Map(L.employees.map((e) => [e.id, done.filter((r) => credited(r, e.id))]));
  const byCat = groupRows(done, (r) => r.p.category);
  const catCounts = countBy(done, (r) => r.p.category, L.categories.map((c) => c.id));
  const empCounts = creditCounts(done, empIds);
  const split = contributionSplit(done, empIds);
  const sharedRows = done.filter((r) => r.shared);
  const rec = (title: string, list: Row[]) => openRecords({ title, ids: list.map((r) => r.key), subtitle: periodShort(scope) });
  const unit = leadUnit === 'business' ? 'business days' : 'days';

  return (
    <div className="stack-xl">
      <section className="kpi-strip kpi-strip-8" aria-label="Team KPIs">
        <KpiTile label="Completed proposals" value={s.completed} delta={<Delta cur={s.completed} prev={cmp.prev?.completed} kind="count" betterWhen="neutral" label={cmp.label} />} sub={`${s.completed - s.refreshes} originals · ${s.refreshes} refreshes`} onClick={() => rec('Completed proposals', done)} />
        <KpiTile label="On-time delivery" value={fmtPct(s.onTime.rate)} delta={<Delta cur={s.onTime.rate} prev={cmp.prev?.onTime.rate} kind="pct" label={cmp.label} />} sub={`Raw ${fmtPct(s.onTime.rawRate)} · ${s.onTime.viaException} by exception`} onClick={() => document.getElementById('sec-otd')?.scrollIntoView({ behavior: 'smooth' })} />
        <KpiTile label="First-pass accuracy" value={fmtPct(s.firstPass.rate)} delta={<Delta cur={s.firstPass.rate} prev={cmp.prev?.firstPass.rate} kind="pct" label={cmp.label} />} sub={`${s.firstPass.corrections} needed corrections`} onClick={() => rec('Corrections required', done.filter((r) => r.p.firstPass.status === 'corrections'))} />
        <TeamLtaKpi scope={scope} />
        <KpiTile
          label="Shared proposals"
          value={
            <span className="kpi-shared">
              <span className="kpi-shared-dot" style={{ background: SHARED_COLOR }} aria-hidden="true" />
              {s.shared}
            </span>
          }
          sub={`${fmtPct(s.sharedRate)} of completed`}
          onClick={() => rec('Shared proposals', sharedRows)}
        />
        <KpiTile label="Completed refreshes" value={s.refreshes} delta={<Delta cur={s.refreshes} prev={cmp.prev?.refreshes} kind="count" betterWhen="neutral" label={cmp.label} />} sub={`${fmtPct(s.refreshRate)} of completed`} onClick={() => rec('Completed refreshes', done.filter((r) => r.p.isRefresh))} />
        <KpiTile label="Average lead time" value={fmtDays(s.lead.avg)} unit={leadUnit === 'business' ? 'bus. days' : 'days'} delta={<Delta cur={s.lead.avg} prev={cmp.prev?.lead.avg} kind="days" betterWhen="down" label={cmp.label} />} sub={s.lead.missing ? `${s.lead.missing} missing baseline date` : `Range ${fmtDays(s.lead.min)}–${fmtDays(s.lead.max)}`} />
        <KpiTile label="Average complexity" value={fmtScore(s.complexity.avg)} delta={<Delta cur={s.complexity.avg} prev={cmp.prev?.complexity.avg} kind="score" betterWhen="neutral" label={cmp.label} />} sub={s.complexity.incomplete ? `${s.complexity.incomplete} with incomplete scoring` : `${Math.round(s.complexity.totalPoints).toLocaleString()} total points`} />
      </section>

      {s.completed === 0 ? (
        <>
          <Panel title="No completed proposals">
            <NoData>Nothing was completed in this period with the current filters. Choose another month, YTD, or clear filters.</NoData>
          </Panel>
          <TeamLtaPanel scope={scope} onEmployee={onEmployee} />
          <GoalsPanel year={scope.year} />
        </>
      ) : (
        <>
          <div className="grid-2">
            <Panel title="Proposal category mix">
              <div className="donut-row">
                <Donut
                  slices={L.categories.map((c) => ({ key: c.id, label: c.name, color: c.color, value: catCounts[c.id] }))}
                  centerValue={s.completed}
                  centerLabel="Completed"
                  ariaLabel="Completed proposals by category"
                  onSlice={(k) => rec(`${L.catById.get(k as CategoryId)?.name} — completed`, byCat.get(k as CategoryId) ?? [])}
                />
                <DataTable
                  head={['Category', 'Completed', 'Share']}
                  rows={L.categories.map((c) => [
                    <Swatch key={c.id} color={c.color} label={c.name} />,
                    <ClickCount key="n" n={catCounts[c.id]} onClick={() => rec(`${c.name} — completed`, byCat.get(c.id) ?? [])} />,
                    fmtPct(catCounts[c.id] / s.completed),
                  ])}
                  foot={['Total', s.completed, '100%']}
                />
              </div>
            </Panel>
            <Panel title="Individual contribution">
              <div className="donut-row">
                <Donut
                  slices={[
                    ...contributingEmps.map((e) => ({ key: e.id, label: `${e.displayName} (solo)`, color: e.color, value: split.solo[e.id] ?? 0 })),
                    { key: '__shared', label: 'Shared', color: SHARED_COLOR, value: split.shared },
                  ]}
                  centerValue={s.completed}
                  centerLabel="Completed"
                  ariaLabel="Completed proposals by employee, with shared proposals as one slice"
                  onSlice={(k) => (k === '__shared' ? rec('Shared proposals', sharedRows) : onEmployee(k))}
                />
                <DataTable
                  head={['Employee', 'Solo', 'Shared', 'Credited']}
                  rows={[
                    ...contributingEmps.map((e) => [
                      <button key={e.id} type="button" className="emp-link" onClick={() => onEmployee(e.id)}>
                        <Avatar employee={e} size={22} />
                        {e.displayName}
                      </button>,
                      <ClickCount key="solo" n={split.solo[e.id] ?? 0} onClick={() => rec(`${e.displayName} — solo`, done.filter((r) => !r.shared && credited(r, e.id)))} />,
                      <ClickCount key="sh" n={sharedRows.filter((r) => credited(r, e.id)).length} onClick={() => rec(`${e.displayName} — shared`, sharedRows.filter((r) => credited(r, e.id)))} />,
                      <ClickCount key="n" n={empCounts[e.id] ?? 0} onClick={() => rec(`${e.displayName} — credited`, done.filter((r) => credited(r, e.id)))} />,
                    ]),
                    [<Swatch key="shared" color={SHARED_COLOR} label="Shared" />, '', <ClickCount key="sh" n={split.shared} onClick={() => rec('Shared proposals', sharedRows)} />, fmtPct(s.sharedRate)],
                  ]}
                  foot={['Total completed', '', '', s.completed]}
                />
              </div>
              <p className="muted small chart-note">A shared proposal counts once in the team total and is credited in full to each person on it.</p>
            </Panel>
          </div>

          <Panel title="Employee contribution by category">
            <div className="small-multiples">
              {L.categories.map((c) => {
                const list = byCat.get(c.id) ?? [];
                const cs = contributionSplit(list, empIds);
                const credit = creditCounts(list, empIds);
                return (
                  <div key={c.id} className="multiple">
                    <div className="multiple-title">
                      <Swatch color={c.color} label={c.name} />
                    </div>
                    {list.length ? (
                      <>
                        <Donut
                          slices={[
                            ...contributingEmps.map((e) => ({ key: e.id, label: `${e.displayName} (solo)`, color: e.color, value: cs.solo[e.id] ?? 0 })),
                            { key: '__shared', label: 'Shared', color: SHARED_COLOR, value: cs.shared },
                          ]}
                          centerValue={list.length}
                          centerLabel={c.name}
                          size={168}
                          thickness={22}
                          ariaLabel={`${c.name} completed by employee`}
                          onSlice={(k) => rec(k === '__shared' ? `${c.name} — shared` : `${c.name} — ${L.empById.get(k)?.displayName}`, k === '__shared' ? list.filter((r) => r.shared) : list.filter((r) => !r.shared && r.ownerId === k))}
                        />
                        <ul className="multiple-list">
                          {contributingEmps.map((e) => (
                            <li key={e.id}>
                              <Swatch color={e.color} label={e.displayName} />
                              <span>
                                <b>{credit[e.id] ?? 0}</b> <span className="muted">credited</span>
                              </span>
                            </li>
                          ))}
                          {cs.shared > 0 && (
                            <li>
                              <Swatch color={SHARED_COLOR} label="Shared" />
                              <span>
                                <b>{cs.shared}</b> <span className="muted">{fmtPct(cs.shared / list.length, 0)}</span>
                              </span>
                            </li>
                          )}
                        </ul>
                      </>
                    ) : (
                      <NoData>None completed</NoData>
                    )}
                  </div>
                );
              })}
            </div>
          </Panel>

          <div className="grid-majors">
            <Panel title="On-time delivery" id="sec-otd">
              <OnTimeDonut s={s} rows={done} title="Team on-time delivery" />
            </Panel>
            <Panel title="First-pass accuracy" id="sec-fpa">
              <FirstPassDonut s={s} rows={done} title="Team first-pass accuracy" />
            </Panel>
            <TeamLtaPanel scope={scope} onEmployee={onEmployee} />
          </div>

          <GoalsPanel year={scope.year} />

          <Panel
            title="Individual performance comparison"
            actions={<GoalSwitch page="team" label="LTAs against" />}
          >
            <ComparisonTable scope={scope} done={done} employees={contributingEmps} onEmployee={onEmployee} unit={unit} />
          </Panel>

          <Panel
            title={`Proposal lead time (${unit})`}
            actions={
              <Segmented
                size="sm"
                label="Lead time unit"
                value={leadUnit}
                onChange={(v) => store.updateSettings({ leadTimeUnit: v })}
                options={[
                  { value: 'calendar', label: 'Calendar days' },
                  { value: 'business', label: 'Business days' },
                ]}
              />
            }
          >
            <LeadTime done={done} />
          </Panel>

          <Panel
            title="Individual proposal volume"
            actions={
              <Segmented size="sm" label="Bar layout" value={volMode} onChange={setVolMode} options={[{ value: 'grouped', label: 'Grouped' }, { value: 'stacked', label: 'Stacked' }]} />
            }
          >
            <BarChart
              ariaLabel="Completed proposals by employee and category"
              mode={volMode}
              categories={contributingEmps.map((e) => ({ key: e.id, label: e.displayName }))}
              series={L.categories.map((c) => ({ key: c.id, label: c.name, color: c.color }))}
              values={Object.fromEntries(contributingEmps.map((e) => [e.id, countBy(byEmp.get(e.id) ?? [], (r) => r.p.category, L.categories.map((c) => c.id))]))}
              onBar={(emp, cat) => rec(`${L.empById.get(emp)?.displayName} — ${L.catById.get(cat as CategoryId)?.name}`, (byEmp.get(emp) ?? []).filter((r) => r.p.category === cat))}
              height={300}
            />
            <DataTable
              head={['Employee', ...L.categories.map((c) => c.name), 'Total']}
              rows={contributingEmps.map((e) => {
                const list = byEmp.get(e.id) ?? [];
                const cc = countBy(list, (r) => r.p.category, L.categories.map((c) => c.id));
                return [<Swatch key={e.id} color={e.color} label={e.displayName} />, ...L.categories.map((c) => cc[c.id]), list.length];
              })}
            />
            <div className="small-multiples small-multiples-tight">
              {contributingEmps.map((e) => {
                const cc = countBy(byEmp.get(e.id) ?? [], (r) => r.p.category, L.categories.map((c) => c.id));
                return (
                  <div key={e.id} className="multiple">
                    <div className="multiple-title">
                      <Swatch color={e.color} label={e.displayName} />
                    </div>
                    <CategoryBars counts={cc} height={180} label={`${e.displayName} completed by category`} onBar={(cat) => rec(`${e.displayName} — ${L.catById.get(cat as CategoryId)?.name}`, (byEmp.get(e.id) ?? []).filter((r) => r.p.category === cat))} />
                  </div>
                );
              })}
            </div>
          </Panel>

          <RefreshAnalysis done={done} employees={contributingEmps} rec={rec} />

          <ComplexityMix done={done} employees={contributingEmps} s={s} rec={rec} />
        </>
      )}

      <TeamLtaSection scope={scope} />

      <Trends scope={scope} />
    </div>
  );
}

function periodShort(scope: AnalyticsScope) {
  return `${scope.period.start} to ${scope.period.end}`;
}

/** Bars per category, each in its category color. */
export function CategoryBars({ counts, height = 220, label, onBar, format }: { counts: Record<string, number | null>; height?: number; label: string; onBar?: (cat: string) => void; format?: (v: number) => string }) {
  const L = useLookups();
  return (
    <BarChart
      ariaLabel={label}
      mode="stacked"
      showLegend={false}
      height={height}
      format={format}
      categories={L.categories.map((c) => ({ key: c.id, label: c.name }))}
      series={L.categories.map((c) => ({ key: c.id, label: c.name, color: c.color }))}
      values={Object.fromEntries(L.categories.map((c) => [c.id, { [c.id]: counts[c.id] ?? 0 }]))}
      onBar={onBar ? (cat) => onBar(cat) : undefined}
    />
  );
}

function ComparisonTable({ scope, done, employees, onEmployee, unit }: { scope: AnalyticsScope; done: Row[]; employees: ReturnType<typeof useLookups>['employees']; onEmployee: (id: string) => void; unit: string }) {
  const L = useLookups();
  return (
    <div className="table-scroll">
      <table className="data-table compare-table">
        <thead>
          <tr>
            <th>Employee</th>
            <th className="num">Completed</th>
            <th className="num">Shared</th>
            <th>Category mix</th>
            <th className="num">On-time</th>
            <th className="num">First-pass</th>
            <th className="num" title={`LTAs owned in ${scope.year} that count toward the goal`}>LTAs ({scope.year})</th>
            <th className="num">Refreshes</th>
            <th className="num">Avg lead ({unit})</th>
            <th className="num">Avg complexity</th>
            <th className="num" title="Sum of weighted complexity scores — a workload proxy, not labor hours">Complexity points*</th>
          </tr>
        </thead>
        <tbody>
          {employees.map((e) => {
            const list = done.filter((r) => credited(r, e.id));
            const s = summarize(list);
            const cc = countBy(list, (r) => r.p.category, L.categories.map((c) => c.id));
            return (
              <tr key={e.id}>
                <td>
                  <button type="button" className="emp-link" onClick={() => onEmployee(e.id)}>
                    <Avatar employee={e} size={26} />
                    {e.displayName}
                  </button>
                </td>
                <td className="num strong">{s.completed}</td>
                <td className="num">
                  {s.shared} <span className="muted">({fmtPct(s.sharedRate, 0)})</span>
                </td>
                <td>
                  <div className="mix-bar" title={L.categories.map((c) => `${c.name}: ${cc[c.id]}`).join(' · ')}>
                    {L.categories.map((c) => (cc[c.id] ? <span key={c.id} style={{ flexGrow: cc[c.id], background: c.color }} /> : null))}
                  </div>
                </td>
                <td className="num">
                  <span className="cell-donut">
                    <MiniDonut value={s.onTime.rate} size={34} />
                    {fmtPct(s.onTime.rate)}
                  </span>
                </td>
                <td className="num">
                  <span className="cell-donut">
                    <MiniDonut value={s.firstPass.rate} size={34} />
                    {fmtPct(s.firstPass.rate)}
                  </span>
                </td>
                <td className="num">
                  <LtaGoalCell scope={scope} employeeId={e.id} />
                </td>
                <td className="num">
                  {s.refreshes} <span className="muted">({fmtPct(s.refreshRate, 0)})</span>
                </td>
                <td className="num">{fmtDays(s.lead.avg)}</td>
                <td className="num">{fmtScore(s.complexity.avg)}</td>
                <td className="num">{Math.round(s.complexity.totalPoints).toLocaleString()}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="muted small table-note">Listed in team order, not ranked. Read volume together with category mix and complexity — ten C5 proposals are not equivalent to ten C1 proposals. LTAs cover the whole year, whatever period is selected, and are credited to the owner. *Complexity points are a workload proxy, not a measure of labor hours or productivity.</p>
    </div>
  );
}

function LeadTime({ done }: { done: Row[] }) {
  const L = useLookups();
  const byCat = groupRows(done, (r) => r.p.category);
  const stats = L.categories.map((c) => ({ c, s: summarize(byCat.get(c.id) ?? []).lead }));
  return (
    <>
      <BarChart
        ariaLabel="Minimum, average and maximum lead time by category"
        categories={L.categories.map((c) => ({ key: c.id, label: c.name }))}
        series={[
          { key: 'min', label: 'Minimum', color: LEAD_STAT_COLORS.min },
          { key: 'avg', label: 'Average', color: LEAD_STAT_COLORS.avg },
          { key: 'max', label: 'Maximum', color: LEAD_STAT_COLORS.max },
        ]}
        values={Object.fromEntries(stats.map(({ c, s }) => [c.id, { min: s.min, avg: s.avg, max: s.max }]))}
        yLabel="Days"
        height={300}
      />
      <DataTable
        head={['Category', 'Baseline', 'Min', 'Average', 'Max', 'Records', 'Missing baseline']}
        rows={stats.map(({ c, s }) => [
          <Swatch key={c.id} color={c.color} label={c.name} />,
          c.leadTimeBaseline === 'planningStart' ? 'Planning start' : 'Kickoff',
          fmtDays(s.min),
          fmtDays(s.avg),
          fmtDays(s.max),
          s.count,
          s.missing ? <span className="text-warn">{s.missing}</span> : 0,
        ])}
      />
    </>
  );
}

function RefreshAnalysis({ done, employees, rec }: { done: Row[]; employees: ReturnType<typeof useLookups>['employees']; rec: (t: string, l: Row[]) => void }) {
  const L = useLookups();
  const refreshes = done.filter((r) => r.p.isRefresh);
  const catIds = L.categories.map((c) => c.id);
  const byCat = countBy(refreshes, (r) => r.p.category, catIds);
  return (
    <Panel title="Refresh analysis">
      <div className="refresh-head">
        <div className="big-stat">
          <span className="big-num">{refreshes.length}</span>
          <span className="big-lbl">completed refreshes</span>
        </div>
        <div className="big-stat">
          <span className="big-num">{fmtPct(done.length ? refreshes.length / done.length : null)}</span>
          <span className="big-lbl">of completed proposals</span>
        </div>
        <div className="refresh-cats">
          <CategoryBars counts={byCat} height={150} label="Refreshes by category" onBar={(cat) => rec(`Refreshes — ${L.catById.get(cat as CategoryId)?.name}`, refreshes.filter((r) => r.p.category === cat))} />
        </div>
      </div>
      <BarChart
        ariaLabel="Refreshes by employee and category"
        categories={employees.map((e) => ({ key: e.id, label: e.displayName }))}
        series={L.categories.map((c) => ({ key: c.id, label: c.name, color: c.color }))}
        values={Object.fromEntries(employees.map((e) => [e.id, countBy(refreshes.filter((r) => credited(r, e.id)), (r) => r.p.category, catIds)]))}
        onBar={(emp, cat) => rec(`Refreshes — ${L.empById.get(emp)?.displayName}, ${L.catById.get(cat as CategoryId)?.name}`, refreshes.filter((r) => credited(r, emp) && r.p.category === cat))}
        height={260}
      />
      <DataTable
        head={['Employee', ...L.categories.map((c) => c.name), 'Refreshes', 'Share of own work']}
        rows={employees.map((e) => {
          const mine = done.filter((r) => credited(r, e.id));
          const mineR = mine.filter((r) => r.p.isRefresh);
          const cc = countBy(mineR, (r) => r.p.category, catIds);
          return [<Swatch key={e.id} color={e.color} label={e.displayName} />, ...catIds.map((c) => cc[c]), mineR.length, fmtPct(mine.length ? mineR.length / mine.length : null)];
        })}
      />
    </Panel>
  );
}

function ComplexityMix({ done, employees, s, rec }: { done: Row[]; employees: ReturnType<typeof useLookups>['employees']; s: ReturnType<typeof summarize>; rec: (t: string, l: Row[]) => void }) {
  const L = useLookups();
  const tiers = L.config.tiers;
  const tierSeries = tiers.map((t) => ({ key: t.code, label: `${t.code} ${t.label}`, color: t.color }));
  const assessed = done.filter((r) => r.complexity.tier);
  return (
    <Panel title="Complexity mix">
      <div className="grid-1-2">
        <div className="donut-col">
          <Donut
            slices={tiers.map((t) => ({ key: t.code, label: `${t.code} ${t.label}`, color: t.color, value: s.complexity.byTier[t.code] }))}
            centerValue={fmtScore(s.complexity.avg)}
            centerLabel="Avg score"
            ariaLabel="Completed proposals by complexity tier"
            onSlice={(k) => rec(`Complexity ${k}`, assessed.filter((r) => r.complexity.tier === k))}
          />
          <Legend layout="column" items={tiers.map((t) => ({ key: t.code, label: `${t.code} ${t.label}`, color: t.color, value: `${s.complexity.byTier[t.code]} · ${fmtPct(s.complexity.assessed ? s.complexity.byTier[t.code] / s.complexity.assessed : null, 0)}` }))} />
          {s.complexity.incomplete > 0 && (
            <button type="button" className="link-btn text-warn" onClick={() => rec('Completed with incomplete complexity', done.filter((r) => !r.complexity.complete && !r.complexity.notTracked))}>
              {s.complexity.incomplete} completed with incomplete assessment (excluded)
            </button>
          )}
          {s.complexity.notTracked > 0 && (
            <button type="button" className="link-btn muted" onClick={() => rec('Completed with complexity not tracked (N/A)', done.filter((r) => r.complexity.notTracked))}>
              {s.complexity.notTracked} with complexity N/A — not tracked (excluded)
            </button>
          )}
        </div>
        <div className="stack-lg">
          <div>
            <h3 className="sub-title">By employee</h3>
            <BarChart
              ariaLabel="Complexity tiers by employee"
              mode="stacked"
              categories={employees.map((e) => ({ key: e.id, label: e.displayName }))}
              series={tierSeries}
              values={Object.fromEntries(employees.map((e) => [e.id, countBy(assessed.filter((r) => credited(r, e.id)), (r) => r.complexity.tier as TierCode, TIER_CODES)]))}
              onBar={(emp, t) => rec(`${L.empById.get(emp)?.displayName} — ${t}`, assessed.filter((r) => credited(r, emp) && r.complexity.tier === t))}
              height={240}
            />
          </div>
          <div>
            <h3 className="sub-title">By category</h3>
            <BarChart
              ariaLabel="Complexity tiers by category"
              mode="stacked"
              showLegend={false}
              categories={L.categories.map((c) => ({ key: c.id, label: c.name }))}
              series={tierSeries}
              values={Object.fromEntries(L.categories.map((c) => [c.id, countBy(assessed.filter((r) => r.p.category === c.id), (r) => r.complexity.tier as TierCode, TIER_CODES)]))}
              onBar={(cat, t) => rec(`${L.catById.get(cat as CategoryId)?.name} — ${t}`, assessed.filter((r) => r.p.category === cat && r.complexity.tier === t))}
              height={240}
            />
          </div>
        </div>
      </div>
    </Panel>
  );
}

/* ───────────── Trends ───────────── */

const PERF_METRICS: { key: TrendMetric; label: string; pct?: boolean; unit?: string }[] = [
  { key: 'onTime', label: 'On-time delivery', pct: true },
  { key: 'firstPass', label: 'First-pass accuracy', pct: true },
  { key: 'leadTime', label: 'Average lead time', unit: 'days' },
  { key: 'refreshes', label: 'Refresh volume' },
  { key: 'complexity', label: 'Average complexity' },
];

export function Trends({ scope, employeeId }: { scope: AnalyticsScope; employeeId?: string }) {
  const L = useLookups();
  const rows = useRows();
  const [mix, setMix] = useState<RefreshMode>(scope.dims.refresh);
  const [catMode, setCatMode] = useState<'completed' | 'incoming'>('completed');
  const [perf, setPerf] = useState<TrendMetric>('onTime');
  const [perfLevel, setPerfLevel] = useState<'team' | 'individual'>('team');
  const today = scope.today;
  const year = scope.year;
  const futureFrom = String(year) === today.slice(0, 4) ? Number(today.slice(5, 7)) : String(year) > today.slice(0, 4) ? 0 : undefined;
  const base = { ...scope.dims, employeeIds: employeeId ? [employeeId] : scope.dims.employeeIds };
  const val = (m: TrendMetric, dims = base) => monthlySeries(rows, year, dims, m, today).map((p) => p.value);
  const metric = PERF_METRICS.find((m) => m.key === perf)!;
  const fmtPerf = (v: number) => (metric.pct ? `${Math.round(v * 100)}%` : metric.key === 'refreshes' ? String(Math.round(v)) : v.toFixed(1));
  const emps = L.employees.filter((e) =>
    scope.dims.employeeIds.length ? scope.dims.employeeIds.includes(e.id) : e.active || rows.some((r) => credited(r, e.id) && r.p.completedDate?.startsWith(String(year))),
  );

  return (
    <>
      <SectionTitle id="sec-trends">{year} trends</SectionTitle>
      <Panel
        title="Incoming demand vs completed output"
        actions={<Segmented size="sm" label="Proposal type" value={mix} onChange={setMix} options={[{ value: 'all', label: 'All' }, { value: 'original', label: 'Originals' }, { value: 'refresh', label: 'Refreshes' }]} />}
      >
        <LineChart
          ariaLabel="Monthly incoming demand and completed proposals"
          futureFrom={futureFrom}
          series={[
            { key: 'incoming', label: 'Incoming demand (by kickoff)', color: '#8A929D', points: val('incoming', { ...base, refresh: mix }), dashed: true },
            { key: 'completed', label: 'Completed (by completion date)', color: '#1F3F66', points: val('completed', { ...base, refresh: mix }) },
          ]}
        />
      </Panel>
      {!employeeId && (
        <Panel title="Monthly completions by employee">
          <LineChart ariaLabel="Monthly completed proposals by employee" futureFrom={futureFrom} series={emps.map((e) => ({ key: e.id, label: e.displayName, color: e.color, points: val('completed', { ...base, employeeIds: [e.id] }) }))} />
        </Panel>
      )}
      <Panel
        title={`Monthly volume by category — ${catMode === 'completed' ? 'completed output' : 'incoming demand'}`}
        actions={<Segmented size="sm" label="Volume basis" value={catMode} onChange={setCatMode} options={[{ value: 'completed', label: 'Completed' }, { value: 'incoming', label: 'Incoming' }]} />}
      >
        <LineChart ariaLabel="Monthly volume by category" futureFrom={futureFrom} series={L.categories.filter((c) => !scope.dims.categoryIds.length || scope.dims.categoryIds.includes(c.id)).map((c) => ({ key: c.id, label: c.name, color: c.color, points: val(catMode, { ...base, categoryIds: [c.id] }) }))} />
      </Panel>
      <Panel
        title={`Monthly ${metric.label.toLowerCase()}`}
        actions={
          <>
            <Select size="sm" label="Performance metric" value={perf} onChange={setPerf} options={PERF_METRICS.map((m) => ({ value: m.key, label: m.label }))} />
            {!employeeId && <Segmented size="sm" label="Level" value={perfLevel} onChange={setPerfLevel} options={[{ value: 'team', label: 'Team' }, { value: 'individual', label: 'By employee' }]} />}
          </>
        }
      >
        <LineChart
          ariaLabel={`Monthly ${metric.label}`}
          futureFrom={futureFrom}
          format={fmtPerf}
          yMax={metric.pct ? 1 : undefined}
          series={
            perfLevel === 'individual' && !employeeId
              ? emps.map((e) => ({ key: e.id, label: e.displayName, color: e.color, points: val(perf, { ...base, employeeIds: [e.id] }) }))
              : [{ key: 'team', label: employeeId ? L.empById.get(employeeId)?.displayName ?? '' : 'Team', color: employeeId ? L.empById.get(employeeId)?.color ?? '#1F3F66' : '#1F3F66', points: val(perf) }]
          }
        />
        <p className="muted small">Months with no eligible records show as gaps (No data), never as 0%.</p>
      </Panel>
    </>
  );
}

