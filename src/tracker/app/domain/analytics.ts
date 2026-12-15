import { businessDaysBetween, diffDays, endOfMonth, isValidISO, monthKey } from './dates';
import { emptyComplexity, proposalComplexity, type ProposalComplexity } from './scoring';
import type {
  Category,
  CategoryId,
  ComplexityConfig,
  ISODate,
  Proposal,
  RefreshMode,
  Settings,
  TierCode,
} from './types';

/**
 * Centralized analytics layer. Every KPI, chart, table and drill-down calls these functions;
 * no UI component re-implements a calculation.
 *
 * Reporting-date rules
 *   • Output metrics (completed, OTD, FPA, mix, refreshes, lead time, complexity) → completion date.
 *   • Demand metrics (incoming, new assignments, new refresh requests)            → kickoff date
 *     (provisional proxy for receipt date).
 */

export interface AnalyticsContext {
  config: ComplexityConfig;
  categories: Category[];
  settings: Pick<Settings, 'leadTimeUnit' | 'holidays' | 'exceptionsAdjustOnTime'>;
  today: ISODate;
}

export interface Row {
  /** Unique per row: the proposal id for its current round, `id~rN` for an earlier round. */
  key: string;
  /**
   * The proposal as it stood in this round. For an earlier round the round's dates, outcome and
   * snapshot are overlaid on the proposal, so every metric reads the same fields.
   */
  p: Proposal;
  /** 0 = original, 1+ = refresh rounds. */
  round: number;
  /** True for an archived earlier round (not shown on the board or tracker). */
  historical: boolean;
  /** Employee credited: owner at completion for completed work, current assignee otherwise. */
  ownerId: string;
  /** Everyone credited with this proposal: the owner plus collaborators. */
  creditIds: string[];
  /** Credit is shared with at least one collaborator. */
  shared: boolean;
  complexity: ProposalComplexity;
  /** Lead time in the configured unit, or null when not computable. */
  leadTime: number | null;
  leadTimeIssue: 'notCompleted' | 'missingBaseline' | 'invalidDates' | null;
  /** null = not eligible (not completed or missing due date). */
  onTimeRaw: boolean | null;
  onTimeAdjusted: boolean | null;
  viaException: boolean;
  overdue: boolean;
}

/** One entry per round: archived rounds first (overlaid on the proposal), then the current round. */
export function expandRounds(p: Proposal): { key: string; p: Proposal; round: number; historical: boolean }[] {
  const rounds = p.rounds ?? [];
  const out: { key: string; p: Proposal; round: number; historical: boolean }[] = rounds.map((r, i) => ({
    key: `${p.id}~r${i}`,
    round: i,
    historical: true,
    p: {
      ...p,
      status: 'completed' as const,
      isRefresh: r.isRefresh,
      kickoffDate: r.kickoffDate,
      planningStartDate: r.planningStartDate,
      dueDate: r.dueDate,
      completedDate: r.completedDate,
      completedBy: r.completedBy,
      collaboratorIds: r.collaboratorIds,
      partNumber: r.partNumber,
      // Never the current round's inputs: an unscored round stays unscored.
      complexity: r.complexity ?? { ...emptyComplexity(), ...(r.complexitySnapshot && { scores: { ...emptyComplexity().scores, ...r.complexitySnapshot.scores } }) },
      complexitySnapshot: r.complexitySnapshot,
      firstPass: r.firstPass,
      deliveryException: r.deliveryException,
      untracked: r.untracked ?? [],
    },
  }));
  out.push({ key: p.id, round: rounds.length, historical: false, p });
  return out;
}

export function buildRows(proposals: Proposal[], ctx: AnalyticsContext): Row[] {
  const catMap = new Map(ctx.categories.map((c) => [c.id, c]));
  return proposals.flatMap((p) => buildProposalRows(p, ctx, catMap.get(p.category)));
}

/** Rows for one proposal (one per round). The store caches these, so an edit only rebuilds its own rows. */
export function buildProposalRows(proposal: Proposal, ctx: AnalyticsContext, cat: Category | undefined): Row[] {
  return expandRounds(proposal).map(({ key, p, round, historical }) => {
    const complexity = proposalComplexity(p, ctx.config, cat);
    const completed = p.status === 'completed' && isValidISO(p.completedDate);

    let leadTime: number | null = null;
    let leadTimeIssue: Row['leadTimeIssue'] = null;
    if (!completed) {
      leadTimeIssue = 'notCompleted';
    } else {
      const baseline = cat?.leadTimeBaseline === 'planningStart' ? p.planningStartDate : p.kickoffDate;
      if (!isValidISO(baseline)) {
        leadTimeIssue = 'missingBaseline';
      } else if (baseline > (p.completedDate as string)) {
        leadTimeIssue = 'invalidDates';
      } else {
        leadTime =
          ctx.settings.leadTimeUnit === 'business'
            ? businessDaysBetween(baseline, p.completedDate as string, ctx.settings.holidays)
            : diffDays(baseline, p.completedDate as string);
      }
    }

    let onTimeRaw: boolean | null = null;
    let onTimeAdjusted: boolean | null = null;
    let viaException = false;
    if (completed && isValidISO(p.dueDate)) {
      onTimeRaw = (p.completedDate as string) <= p.dueDate;
      const exceptionApplies = !onTimeRaw && !!p.deliveryException?.reason && ctx.settings.exceptionsAdjustOnTime;
      onTimeAdjusted = onTimeRaw || exceptionApplies;
      viaException = exceptionApplies;
    }

    const ownerId = completed ? p.completedBy ?? p.assigneeId : p.assigneeId;
    const creditIds = [ownerId, ...(p.collaboratorIds ?? []).filter((id) => id !== ownerId)];
    return {
      key,
      p,
      round,
      historical,
      ownerId,
      creditIds: [...new Set(creditIds)],
      shared: creditIds.length > 1,
      complexity,
      leadTime,
      leadTimeIssue,
      onTimeRaw,
      onTimeAdjusted,
      viaException,
      overdue: p.status === 'active' && isValidISO(p.dueDate) && p.dueDate < ctx.today,
    };
  });
}

/* ─────────────────────────────── Filters ─────────────────────────────── */

export interface Filters {
  start: ISODate;
  end: ISODate;
  employeeIds: string[];
  categoryIds: CategoryId[];
  tiers: TierCode[];
  refresh: RefreshMode;
}

function matchesDims(r: Row, f: Omit<Filters, 'start' | 'end'>): boolean {
  if (f.employeeIds.length && !f.employeeIds.some((id) => r.creditIds.includes(id))) return false;
  if (f.categoryIds.length && !f.categoryIds.includes(r.p.category)) return false;
  if (f.tiers.length && (!r.complexity.tier || !f.tiers.includes(r.complexity.tier))) return false;
  if (f.refresh === 'original' && r.p.isRefresh) return false;
  if (f.refresh === 'refresh' && !r.p.isRefresh) return false;
  return true;
}

/** Completed proposals whose completion date falls inside the period. */
export function completedIn(rows: Row[], f: Filters): Row[] {
  return rows.filter(
    (r) =>
      r.p.status === 'completed' &&
      isValidISO(r.p.completedDate) &&
      r.p.completedDate >= f.start &&
      r.p.completedDate <= f.end &&
      matchesDims(r, f),
  );
}

/** Proposals whose kickoff (receipt proxy) date falls inside the period. */
export function incomingIn(rows: Row[], f: Filters): Row[] {
  return rows.filter(
    (r) => isValidISO(r.p.kickoffDate) && r.p.kickoffDate >= f.start && r.p.kickoffDate <= f.end && matchesDims(r, f),
  );
}

export function activeRows(rows: Row[]): Row[] {
  return rows.filter((r) => r.p.status === 'active');
}

/** Rows for the board and tracker: each proposal's current round only. */
export function currentRows(rows: Row[]): Row[] {
  return rows.filter((r) => !r.historical);
}

/** True when the employee is credited (owner or collaborator). */
export function credited(r: Row, employeeId: string): boolean {
  return r.creditIds.includes(employeeId);
}

/** Per-employee credited counts: a shared proposal counts once for each person credited. */
export function creditCounts(rows: Row[], employeeIds: string[]): Record<string, number> {
  const out = Object.fromEntries(employeeIds.map((id) => [id, 0])) as Record<string, number>;
  for (const r of rows) for (const id of r.creditIds) if (id in out) out[id]++;
  return out;
}

/** Contribution split where every proposal counts once: solo work by owner, plus one shared bucket. */
export function contributionSplit(rows: Row[], employeeIds: string[]): { solo: Record<string, number>; shared: number } {
  const solo = Object.fromEntries(employeeIds.map((id) => [id, 0])) as Record<string, number>;
  let shared = 0;
  for (const r of rows) {
    if (r.shared) shared++;
    else if (r.ownerId in solo) solo[r.ownerId]++;
  }
  return { solo, shared };
}

/* ─────────────────────────────── Metrics ─────────────────────────────── */

export function pct(n: number, d: number): number | null {
  return d > 0 ? n / d : null;
}

export interface OnTimeStats {
  eligible: number;
  onTime: number;
  late: number;
  viaException: number;
  rawOnTime: number;
  rawLate: number;
  missingDueDate: number;
  rate: number | null;
  rawRate: number | null;
}

export function onTimeStats(completed: Row[]): OnTimeStats {
  const eligible = completed.filter((r) => r.onTimeAdjusted != null);
  const onTime = eligible.filter((r) => r.onTimeAdjusted).length;
  const rawOnTime = eligible.filter((r) => r.onTimeRaw).length;
  return {
    eligible: eligible.length,
    onTime,
    late: eligible.length - onTime,
    viaException: eligible.filter((r) => r.viaException).length,
    rawOnTime,
    rawLate: eligible.length - rawOnTime,
    missingDueDate: completed.length - eligible.length,
    rate: pct(onTime, eligible.length),
    rawRate: pct(rawOnTime, eligible.length),
  };
}

export interface FirstPassStats {
  /** Records whose first-pass accuracy was never tracked (excluded from the rate). */
  notTracked: number;
  eligible: number;
  accurate: number;
  corrections: number;
  rate: number | null;
}

export function firstPassStats(completed: Row[]): FirstPassStats {
  const tracked = completed.filter((r) => !r.p.untracked?.includes('firstPass'));
  const accurate = tracked.filter((r) => r.p.firstPass.status === 'accurate').length;
  return { notTracked: completed.length - tracked.length, eligible: tracked.length, accurate, corrections: tracked.length - accurate, rate: pct(accurate, tracked.length) };
}

export interface LeadStats {
  count: number;
  missing: number;
  avg: number | null;
  min: number | null;
  max: number | null;
}

export function leadStats(completed: Row[]): LeadStats {
  const vals = completed.map((r) => r.leadTime).filter((v): v is number => v != null);
  if (!vals.length) return { count: 0, missing: completed.length, avg: null, min: null, max: null };
  return {
    count: vals.length,
    missing: completed.length - vals.length,
    avg: vals.reduce((a, b) => a + b, 0) / vals.length,
    min: Math.min(...vals),
    max: Math.max(...vals),
  };
}

export interface ComplexityStats {
  assessed: number;
  incomplete: number;
  /** Records that never tracked complexity (N/A); not counted as incomplete. */
  notTracked: number;
  avg: number | null;
  totalPoints: number;
  byTier: Record<TierCode, number>;
}

export function complexityStats(completed: Row[]): ComplexityStats {
  const byTier: Record<TierCode, number> = { C1: 0, C2: 0, C3: 0, C4: 0, C5: 0 };
  let total = 0;
  let assessed = 0;
  let notTracked = 0;
  for (const r of completed) {
    if (r.complexity.notTracked) notTracked++;
    else if (r.complexity.complete && r.complexity.final != null && r.complexity.tier) {
      assessed++;
      total += r.complexity.final;
      byTier[r.complexity.tier]++;
    }
  }
  return { assessed, incomplete: completed.length - assessed - notTracked, notTracked, avg: assessed ? total / assessed : null, totalPoints: total, byTier };
}

export interface Summary {
  completed: number;
  shared: number;
  sharedRate: number | null;
  onTime: OnTimeStats;
  firstPass: FirstPassStats;
  refreshes: number;
  refreshRate: number | null;
  lead: LeadStats;
  complexity: ComplexityStats;
}

export function summarize(completed: Row[]): Summary {
  const refreshes = completed.filter((r) => r.p.isRefresh).length;
  const shared = completed.filter((r) => r.shared).length;
  return {
    completed: completed.length,
    shared,
    sharedRate: pct(shared, completed.length),
    onTime: onTimeStats(completed),
    firstPass: firstPassStats(completed),
    refreshes,
    refreshRate: pct(refreshes, completed.length),
    lead: leadStats(completed),
    complexity: complexityStats(completed),
  };
}

export function countBy<K extends string>(rows: Row[], key: (r: Row) => K, keys: K[]): Record<K, number> {
  const out = Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;
  for (const r of rows) {
    const k = key(r);
    if (k in out) out[k]++;
  }
  return out;
}

export function groupRows<K extends string>(rows: Row[], key: (r: Row) => K): Map<K, Row[]> {
  const m = new Map<K, Row[]>();
  for (const r of rows) {
    const k = key(r);
    const list = m.get(k);
    if (list) list.push(r);
    else m.set(k, [r]);
  }
  return m;
}

/* ─────────────────────────────── Periods ─────────────────────────────── */

export type PeriodKind = 'month' | 'ytd' | 'year' | 'custom';

export interface Period {
  kind: PeriodKind;
  year: number;
  month: number; // 1–12, used by kind=month
  start: ISODate;
  end: ISODate;
}

export function makePeriod(kind: PeriodKind, year: number, month: number, today: ISODate, custom?: { start: ISODate; end: ISODate }): Period {
  const pad = (n: number) => String(n).padStart(2, '0');
  if (kind === 'month') return { kind, year, month, start: `${year}-${pad(month)}-01`, end: endOfMonth(year, month) };
  if (kind === 'year') return { kind, year, month, start: `${year}-01-01`, end: `${year}-12-31` };
  if (kind === 'custom' && custom) return { kind, year, month, start: custom.start, end: custom.end };
  // YTD: Jan 1 through today when the year is current, otherwise the full year.
  const end = String(year) === today.slice(0, 4) ? today : `${year}-12-31`;
  return { kind: 'ytd', year, month, start: `${year}-01-01`, end };
}

/** The previous equivalent period, or null when no meaningful comparison exists. */
export function previousPeriod(p: Period): Period | null {
  if (p.kind === 'month') {
    const y = p.month === 1 ? p.year - 1 : p.year;
    const m = p.month === 1 ? 12 : p.month - 1;
    const full = makePeriod('month', y, m, '9999-12-31');
    // A month still in progress compares against the same days of the previous month.
    const endDay = Number(p.end.slice(8, 10));
    const isFullMonth = p.end === endOfMonth(p.year, p.month);
    if (isFullMonth) return full;
    const prevLast = Number(full.end.slice(8, 10));
    return { ...full, end: `${full.end.slice(0, 8)}${String(Math.min(endDay, prevLast)).padStart(2, '0')}` };
  }
  if (p.kind === 'ytd' || p.kind === 'year') {
    const shift = (d: ISODate) => {
      const y = Number(d.slice(0, 4)) - 1;
      const md = d.slice(5) === '02-29' ? '02-28' : d.slice(5);
      return `${y}-${md}`;
    };
    return { ...p, year: p.year - 1, start: shift(p.start), end: shift(p.end) };
  }
  return null;
}

/** True when the dataset contains any record at all inside the period (prevents fabricated comparisons). */
export function hasCoverage(rows: Row[], start: ISODate, end: ISODate): boolean {
  const earliest = rows.reduce<string | null>((min, r) => {
    const d = r.p.kickoffDate;
    return d && (!min || d < min) ? d : min;
  }, null);
  return !!earliest && earliest <= start && start <= end;
}

/* ─────────────────────────────── Trends ─────────────────────────────── */

export type TrendMetric =
  | 'completed'
  | 'incoming'
  | 'onTime'
  | 'firstPass'
  | 'leadTime'
  | 'refreshes'
  | 'complexity';

export interface TrendPoint {
  month: number; // 1–12
  key: string; // YYYY-MM
  value: number | null;
  /** Denominator / count used, for tooltips. */
  n: number;
  future: boolean;
}

/** One monthly series for a year. Periods without eligible records yield `null` (No Data), never 0%. */
export function monthlySeries(
  rows: Row[],
  year: number,
  dims: Omit<Filters, 'start' | 'end'>,
  metric: TrendMetric,
  today: ISODate,
): TrendPoint[] {
  const out: TrendPoint[] = [];
  const todayKey = monthKey(today);
  // Months before the first record in the dataset are No Data, not zero.
  const firstKey = rows.reduce<string | null>((min, r) => {
    // Completed work can be older than the first kickoff on record: older files often have no kickoff dates.
    for (const d of metric === 'incoming' ? [r.p.kickoffDate] : [r.p.kickoffDate, r.p.completedDate]) {
      const k = d ? monthKey(d) : null;
      if (k && (!min || k < min)) min = k;
    }
    return min;
  }, null);
  for (let m = 1; m <= 12; m++) {
    const key = `${year}-${String(m).padStart(2, '0')}`;
    const future = key > todayKey;
    const f: Filters = { ...dims, start: `${key}-01`, end: endOfMonth(year, m) };
    if (future || !firstKey || key < firstKey) {
      out.push({ month: m, key, value: null, n: 0, future });
      continue;
    }
    if (metric === 'incoming') {
      const n = incomingIn(rows, f).length;
      out.push({ month: m, key, value: n, n, future });
      continue;
    }
    const done = completedIn(rows, f);
    let value: number | null = null;
    let n = done.length;
    switch (metric) {
      case 'completed':
        value = done.length;
        break;
      case 'refreshes':
        value = done.filter((r) => r.p.isRefresh).length;
        break;
      case 'onTime': {
        const s = onTimeStats(done);
        value = s.rate;
        n = s.eligible;
        break;
      }
      case 'firstPass': {
        const s = firstPassStats(done);
        value = s.rate;
        n = s.eligible;
        break;
      }
      case 'leadTime': {
        const s = leadStats(done);
        value = s.avg;
        n = s.count;
        break;
      }
      case 'complexity': {
        const s = complexityStats(done);
        value = s.avg;
        n = s.assessed;
        break;
      }
    }
    out.push({ month: m, key, value, n, future });
  }
  return out;
}

/** Years that contain at least one kickoff or completion. */
export function dataYears(rows: Row[], today: ISODate): number[] {
  const ys = new Set<number>([Number(today.slice(0, 4))]);
  for (const r of rows) {
    if (r.p.kickoffDate) ys.add(Number(r.p.kickoffDate.slice(0, 4)));
    if (r.p.completedDate) ys.add(Number(r.p.completedDate.slice(0, 4)));
  }
  return [...ys].sort((a, b) => a - b);
}

/* ─────────────────────────────── Formatting ─────────────────────────────── */

export function fmtPct(v: number | null, digits = 1): string {
  if (v == null) return '—';
  return `${(v * 100).toFixed(digits).replace(/\.0$/, '')}%`;
}

export function fmtNum(v: number | null, digits = 1): string {
  if (v == null) return '—';
  return Number.isInteger(v) ? v.toLocaleString('en-US') : v.toFixed(digits);
}
