import { useMemo } from 'react';
import { fmtDate } from '../../domain/dates';
import { goalTarget } from '../../domain/goals';
import { countsTowardGoal, cumulativeByMonth, goalProgress, involves, ltaStatus, personKey, personName, signedBetween, tallyPeople } from '../../domain/lta';
import type { Agreement } from '../../domain/types';
import { useLookups, useLtaGoal, useLtas } from '../../state/hooks';
import { useData } from '../../state/store';
import { navigate } from '../../state/ui';
import { LineChart } from '../../ui/charts';
import { GoalBar, LtaStatusPill, OffGoalChip, PersonAvatar, PersonName } from '../../ui/LtaParts';
import type { AnalyticsScope } from '../Analytics';
import { DataTable, KpiTile, NoData, Panel, SectionTitle, periodLabel } from './shared';

const SIGNED_COLOR = '#1F3F66';
const PACE_COLOR = '#8A929D';

/** The Price Agreements page, showing LTAs only. */
function openLtas(query: Record<string, string> = {}) {
  navigate('ltas', { kind: 'lta', ...query });
}

/** Team view: goal progress for the selected year, who made LTAs in the period, and what is expiring. */
export function TeamLtaSection({ scope }: { scope: AnalyticsScope }) {
  const L = useLookups();
  const all = useLtas();
  const ltaGoal = useLtaGoal();
  const windowDays = useData((d) => d.settings.ltaExpiringDays);
  const { year, today, period } = scope;
  // Only the employee filter applies to LTAs (they have no category, tier or refresh).
  const emp = scope.dims.employeeIds;
  const list = useMemo(() => (emp.length ? all.filter((a) => emp.some((id) => involves(a, `emp:${id}`))) : all), [all, emp]);
  const otherFilters = scope.dims.categoryIds.length > 0 || scope.dims.tiers.length > 0 || scope.dims.refresh !== 'all';
  // Progress toward the goal goes by owner, so a filter never counts an LTA for a collaborator.
  const owned = useMemo(() => (emp.length ? all.filter((a) => emp.some((id) => personKey(a.owner) === `emp:${id}`)) : all), [all, emp]);
  const goal = goalTarget(ltaGoal, year);
  const g = goalProgress(owned, year, goal, today);
  const inPeriod = signedBetween(list, period.start, period.end);
  const offGoal = inPeriod.filter((a) => !countsTowardGoal(a)).length;
  const tally = tallyPeople(inPeriod, L.employees);
  const cumulative = cumulativeByMonth(owned, year, today);
  const isCurrent = String(year) === today.slice(0, 4);
  const futureFrom = isCurrent ? Number(today.slice(5, 7)) : String(year) > today.slice(0, 4) ? 0 : undefined;
  const watch = useMemo(() => {
    const rows = list.filter((a) => a.expiresDate && ltaStatus(a, today, windowDays) !== 'active');
    // Ending soonest first, then the most recently expired.
    const soon = rows.filter((a) => ltaStatus(a, today, windowDays) === 'expiring').sort((a, b) => a.expiresDate!.localeCompare(b.expiresDate!));
    const gone = rows.filter((a) => ltaStatus(a, today, windowDays) === 'expired').sort((a, b) => b.expiresDate!.localeCompare(a.expiresDate!));
    return [...soon, ...gone];
  }, [list, today, windowDays]);
  const expiring = watch.filter((a) => ltaStatus(a, today, windowDays) === 'expiring');
  const expired = watch.filter((a) => ltaStatus(a, today, windowDays) === 'expired');
  const active = list.filter((a) => ltaStatus(a, today, windowDays) !== 'expired').length;

  return (
    <>
      <SectionTitle id="sec-lta">Long-term agreements</SectionTitle>
      {emp.length > 0 && <p className="muted small lta-filter-note">Showing LTAs the selected employees own or collaborate on. Goal progress counts only the ones they own.{otherFilters ? ' Category, tier and refresh filters don’t apply to LTAs.' : ''}</p>}
      {!emp.length && otherFilters && <p className="muted small lta-filter-note">Category, tier and refresh filters don’t apply to LTAs.</p>}
      <section className="kpi-strip lta-kpis" aria-label="LTA KPIs">
        <KpiTile label={`${year} goal`} value={`${g.signed} / ${goal}`} sub={<GoalBar signed={g.signed} goal={goal} label={`LTAs counted toward the ${year} goal`} />} onClick={() => openLtas({ year: String(year), goal: 'yes' })} />
        <KpiTile label="Made this period" value={inPeriod.length} sub={offGoal ? `${periodShort(scope)} · ${offGoal} not in goal` : periodShort(scope)} onClick={() => openLtas()} />
        <KpiTile label="Active" value={active} sub="Not expired, as of today" onClick={() => openLtas({ status: 'active' })} />
        <KpiTile label="Expiring soon" value={expiring.length} sub={`Within ${windowDays} days`} onClick={() => openLtas({ status: 'expiring' })} />
        <KpiTile label="Expired" value={expired.length} sub="Past their end date" onClick={() => openLtas({ status: 'expired' })} />
      </section>
      <div className="grid-2">
        <Panel title={`${year} progress toward ${goal}`}>
          <p className="muted small lta-panel-sub">{paceSentence(g, year, today)}</p>
          <LineChart
            height={260}
            ariaLabel={`LTAs counted toward the ${year} goal, running total, against an even pace to ${goal}`}
            futureFrom={futureFrom}
            series={[
              { key: 'signed', label: 'LTAs in goal (running total)', color: SIGNED_COLOR, points: cumulative },
              { key: 'pace', label: `Even pace to ${goal}`, color: PACE_COLOR, dashed: true, points: Array.from({ length: 12 }, (_, i) => Math.round(((goal * (i + 1)) / 12) * 10) / 10) },
            ]}
          />
        </Panel>
        <Panel title="LTAs by person" actions={<span className="muted small">{inPeriod.length} made · {periodShort(scope)}</span>}>
          {tally.length ? (
            <DataTable
              head={['Person', 'Owner', 'Collaborator', 'Total', 'In goal']}
              rows={tally.map((t) => [
                <PersonName key="p" person={t.person} role />,
                t.owned || <span className="muted">0</span>,
                t.collaborated || <span className="muted">0</span>,
                <b key="t">{t.owned + t.collaborated}</b>,
                t.towardGoal || <span className="muted">0</span>,
              ])}
            />
          ) : (
            <NoData>No LTAs were made in this period.</NoData>
          )}
          <p className="muted small lta-panel-sub">“In goal” is the LTAs a person owns that count toward the goal; each one counts once. Owners and collaborators are both listed, so the other columns can add up to more than the number of LTAs.</p>
        </Panel>
      </div>
      <ExpirationWatch rows={watch} windowDays={windowDays} />
    </>
  );
}

function ExpirationWatch({ rows, windowDays }: { rows: Agreement[]; windowDays: number }) {
  const L = useLookups();
  const shown = rows.slice(0, 8);
  return (
    <Panel title="Expiration watch" actions={<button type="button" className="link-btn" onClick={() => openLtas({ status: 'expiring' })}>Open LTAs</button>}>
      {shown.length ? (
        <DataTable
          text
          head={['Supplier', 'Owner', 'Expires', 'Status']}
          rows={shown.map((a) => [
            <b key="s">{a.supplier}</b>,
            <span key="o">{personName(a.owner, L.empById)}</span>,
            <span key="e">{fmtDate(a.expiresDate, true)}</span>,
            <LtaStatusPill key="st" a={a} size="sm" />,
          ])}
        />
      ) : (
        <NoData>Nothing has expired or ends within {windowDays} days.</NoData>
      )}
      {rows.length > shown.length && <p className="muted small lta-panel-sub">{rows.length - shown.length} more on the Price Agreements page.</p>}
    </Panel>
  );
}

/** Individual view: the person's LTAs as owner and collaborator. */
export function IndividualLtaSection({ scope, employeeId }: { scope: AnalyticsScope; employeeId: string }) {
  const L = useLookups();
  const all = useLtas();
  const windowDays = useData((d) => d.settings.ltaExpiringDays);
  const { period, today } = scope;
  const key = `emp:${employeeId}`;
  const mine = all.filter((a) => involves(a, key));
  const inPeriod = signedBetween(mine, period.start, period.end).sort((a, b) => b.signedDate.localeCompare(a.signedDate));
  const owned = inPeriod.filter((a) => personKey(a.owner) === key).length;
  const expiring = mine.filter((a) => personKey(a.owner) === key && ltaStatus(a, today, windowDays) === 'expiring');
  const name = L.empById.get(employeeId)?.displayName ?? '';
  return (
    <>
      <SectionTitle id="sec-lta">Long-term agreements</SectionTitle>
      <section className="kpi-strip lta-kpis lta-kpis-3" aria-label={`${name} LTA KPIs`}>
        <KpiTile label="Owned" value={owned} sub={periodShort(scope)} onClick={() => openLtas({ person: key })} />
        <KpiTile label="Collaborated" value={inPeriod.length - owned} sub={periodShort(scope)} onClick={() => openLtas({ person: key })} />
        <KpiTile label="Their LTAs expiring soon" value={expiring.length} sub={`As owner, within ${windowDays} days`} onClick={() => openLtas({ person: key, status: 'expiring' })} />
      </section>
      <Panel title={`${name}'s LTAs`} actions={<span className="muted small">{periodShort(scope)}</span>}>
        {inPeriod.length ? (
          <DataTable
            text
            head={['Supplier', 'Role', 'With', 'Made', 'Status']}
            rows={inPeriod.map((a) => {
              const others = [a.owner, ...a.collaborators].filter((p) => personKey(p) !== key);
              return [
                <span key="s">
                  <b>{a.supplier}</b>
                  {!countsTowardGoal(a) && <OffGoalChip />}
                </span>,
                <span key="r">{personKey(a.owner) === key ? 'Owner' : 'Collaborator'}</span>,
                <span key="w" className="lta-with">
                  {others.length ? others.map((p) => <PersonAvatar key={personKey(p)} person={p} size={20} />) : <span className="muted">—</span>}
                  {others.length > 0 && <span className="muted small">{others.map((p) => personName(p, L.empById)).join(', ')}</span>}
                </span>,
                <span key="m">{fmtDate(a.signedDate, true)}</span>,
                <LtaStatusPill key="st" a={a} size="sm" />,
              ];
            })}
          />
        ) : (
          <NoData>{name} has no LTAs made in this period.</NoData>
        )}
      </Panel>
    </>
  );
}

function periodShort(scope: AnalyticsScope) {
  return periodLabel(scope.period).split(' · ')[0];
}

function paceSentence(g: ReturnType<typeof goalProgress>, year: number, today: string) {
  if (String(year) > today.slice(0, 4)) return 'This year hasn’t started yet.';
  if (g.signed >= g.goal) return `Goal reached with ${g.signed} LTAs${g.signed > g.goal ? `, ${g.signed - g.goal} over` : ''}.`;
  if (g.complete) return `${g.signed} LTAs made, ${g.remaining} short of the goal.`;
  const by = Math.round(g.pace);
  if (g.ahead >= 0.5) return `${g.signed} made so far, ahead of the even pace (${by} by today). ${g.remaining} to go.`;
  if (g.ahead <= -0.5) return `${g.signed} made so far, behind the even pace (${by} by today). ${g.remaining} to go.`;
  return `${g.signed} made so far, on pace. ${g.remaining} to go.`;
}
