import { completedIn, firstPassStats, leadStats, onTimeStats, type Filters, type Row } from './analytics';
import { diffDays } from './dates';
import { goalProgress, personKey } from './lta';
import type { Agreement, Employee, Goal, GoalMetric, ISODate, Settings } from './types';

/**
 * Yearly goals. Every page asks this module for a goal's target and progress, so adding a goal or
 * changing a target in Configuration shows up everywhere without touching the pages.
 *
 * To add something new to measure: add it to GoalMetric, GOAL_METRICS and `measure` below.
 */

export const LTA_GOAL_ID = 'goal-ltas';

export interface MetricInfo {
  label: string;
  hint: string;
  /** count: adds up through the year. percent and days: an average that has to stay on the right side of the target. */
  kind: 'count' | 'percent' | 'days';
  /** Word after the target in forms, e.g. "15 LTAs". */
  unit: string;
  better: 'up' | 'down';
  /** Can be limited to some proposal types. */
  byCategory: boolean;
  max: number;
}

export const GOAL_METRICS: Record<GoalMetric, MetricInfo> = {
  ltas: { label: 'LTAs received', hint: 'LTAs (12+ month price agreements, or marked as LTAs) received in the year that count toward the goal.', kind: 'count', unit: 'LTAs', better: 'up', byCategory: false, max: 9999 },
  completed: { label: 'Completed proposals', hint: 'Proposals completed in the year, refreshes included.', kind: 'count', unit: 'proposals', better: 'up', byCategory: true, max: 99999 },
  refreshes: { label: 'Completed refreshes', hint: 'Refreshes completed in the year.', kind: 'count', unit: 'refreshes', better: 'up', byCategory: true, max: 99999 },
  onTime: { label: 'On-time delivery', hint: 'Share of completed proposals delivered on time.', kind: 'percent', unit: '%', better: 'up', byCategory: true, max: 100 },
  firstPass: { label: 'First-pass accuracy', hint: 'Share of completed proposals that needed no corrections.', kind: 'percent', unit: '%', better: 'up', byCategory: true, max: 100 },
  leadTime: { label: 'Average lead time', hint: 'Stay at or under this many days on average.', kind: 'days', unit: 'days', better: 'down', byCategory: true, max: 999 },
  manual: { label: 'Something else', hint: 'Any other number. You type in the progress here.', kind: 'count', unit: '', better: 'up', byCategory: false, max: 999_999_999 },
};

/** Metrics offered for new goals. LTAs already have their own goal. */
export const NEW_GOAL_METRICS: GoalMetric[] = ['completed', 'onTime', 'firstPass', 'leadTime', 'refreshes', 'manual'];

/** The LTA goal: for the whole team. Individual goals stay off until someone turns them on. */
export function defaultLtaGoal(target = 15, personTargets: Record<string, number> = {}): Goal {
  return { id: LTA_GOAL_ID, name: 'LTAs', metric: 'ltas', target, yearTargets: {}, year: null, categoryIds: [], individual: false, personTargets };
}

export function ltaGoalOf(settings: Pick<Settings, 'goals'>): Goal {
  return settings.goals.find((g) => g.id === LTA_GOAL_ID) ?? defaultLtaGoal();
}

export function appliesTo(goal: Goal, year: number): boolean {
  return goal.year == null || goal.year === year;
}

/**
 * Target for a year. A year without its own number carries on from the latest earlier year that has
 * one, so raising next year's goal keeps it raised and never rewrites the years before.
 */
export function goalTarget(goal: Goal, year: number): number {
  let from = -Infinity;
  for (const y of Object.keys(goal.yearTargets)) if (Number(y) <= year && Number(y) > from) from = Number(y);
  return goal.yearTargets[from] ?? goal.target;
}

/** Years someone set up for this goal, so every year picker can offer them. */
export function goalYears(goal: Goal): number[] {
  return goal.year != null ? [goal.year] : Object.keys(goal.yearTargets).map(Number);
}

/**
 * Set a year's target, or clear it with null to carry on from the year before. Changing a past year
 * leaves the years after it as they were.
 */
export function withTarget(goal: Goal, year: number, target: number | null, currentYear: number): Goal {
  const yearTargets = { ...goal.yearTargets };
  if (year < currentYear && !(year + 1 in yearTargets)) yearTargets[year + 1] = goalTarget(goal, year + 1);
  if (target == null) delete yearTargets[year];
  else yearTargets[year] = target;
  return { ...goal, yearTargets };
}

/** Whole numbers for counts, one decimal for percentages and days; null when out of range. */
export function parseTarget(metric: GoalMetric, text: string): number | null {
  const { kind, max } = GOAL_METRICS[metric];
  const n = text.trim() === '' ? NaN : Number(text);
  const v = kind === 'count' ? Math.round(n) : Math.round(n * 10) / 10;
  return Number.isFinite(v) && v > 0 && v <= max ? v : null;
}

/** What each active teammate would need for the team to reach a count, rounded up. */
export function evenShare(target: number, employees: Employee[]): number {
  return Math.max(1, Math.ceil(target / Math.max(1, employees.filter((e) => e.active).length)));
}

/** Target for someone without their own number: an even share of a count, or the same rate as the team. */
export function defaultPersonTarget(goal: Goal, year: number, employees: Employee[]): number {
  const target = goalTarget(goal, year);
  return GOAL_METRICS[goal.metric].kind === 'count' ? evenShare(target, employees) : target;
}

export function personTarget(goal: Goal, year: number, employees: Employee[], employeeId: string): number {
  return goal.personTargets[employeeId] ?? defaultPersonTarget(goal, year, employees);
}

/** Shown per person only when it is set up that way and can be worked out per person. */
export function isIndividual(goal: Goal): boolean {
  return goal.individual && goal.metric !== 'manual';
}

export function formatGoal(goal: Goal, n: number | null): string {
  if (n == null) return '—';
  const { kind } = GOAL_METRICS[goal.metric];
  if (kind === 'percent') return `${n.toFixed(1).replace(/\.0$/, '')}%`;
  if (kind === 'days') return n.toFixed(1).replace(/\.0$/, '');
  return n.toLocaleString('en-US');
}

/** "15 LTAs", "95%", "20 days or less" */
export function describeTarget(goal: Goal, target: number): string {
  const m = GOAL_METRICS[goal.metric];
  if (m.kind === 'percent') return `${formatGoal(goal, target)} or better`;
  if (m.kind === 'days') return `${formatGoal(goal, target)} days or less`;
  return `${formatGoal(goal, target)} ${goal.metric === 'manual' ? goal.unit ?? '' : m.unit}`.trim();
}

export interface GoalData {
  rows: Row[];
  agreements: Agreement[];
  today: ISODate;
}

export interface GoalStatus {
  /** null when there is nothing to measure yet. */
  value: number | null;
  target: number;
  met: boolean;
  /** Where an even pace would be by now. Only for counts. */
  pace: number | null;
  /** "3 to go", "Goal met", "2 points below" */
  summary: string;
}

const yearFilters = (goal: Goal, year: number, employeeId?: string): Filters => ({
  start: `${year}-01-01`,
  end: `${year}-12-31`,
  employeeIds: employeeId ? [employeeId] : [],
  categoryIds: goal.categoryIds,
  tiers: [],
  refresh: goal.metric === 'refreshes' ? 'refresh' : 'all',
});

function measure(goal: Goal, year: number, data: GoalData, employeeId?: string): number | null {
  if (goal.metric === 'manual') return goal.values?.[year] ?? 0;
  if (goal.metric === 'ltas') {
    const list = employeeId ? data.agreements.filter((a) => personKey(a.owner) === `emp:${employeeId}`) : data.agreements;
    return goalProgress(list, year, 1, data.today).signed;
  }
  const done = completedIn(data.rows, yearFilters(goal, year, employeeId));
  const percent = (rate: number | null) => (rate == null ? null : rate * 100);
  switch (goal.metric) {
    case 'onTime':
      return percent(onTimeStats(done).rate);
    case 'firstPass':
      return percent(firstPassStats(done).rate);
    case 'leadTime':
      return leadStats(done).avg;
    default:
      return done.length;
  }
}

/** Share of the year that has passed: 0 for a future year, 1 for a past one. */
function yearElapsed(year: number, today: ISODate): number {
  const start = `${year}-01-01`;
  const end = `${year}-12-31`;
  if (today < start) return 0;
  return today > end ? 1 : (diffDays(start, today) + 1) / (diffDays(start, end) + 1);
}

/** Progress for a year, for the team or (with `employeeId`) one person. */
export function goalStatus(goal: Goal, year: number, data: GoalData, employees: Employee[], employeeId?: string): GoalStatus {
  const { kind, better } = GOAL_METRICS[goal.metric];
  const target = employeeId ? personTarget(goal, year, employees, employeeId) : goalTarget(goal, year);
  const value = measure(goal, year, data, employeeId);
  // Compare what people read: 94.96% shows as 95%, so it counts as meeting 95%.
  const shown = value == null ? null : kind === 'count' ? value : Math.round(value * 10) / 10;
  const met = shown != null && (better === 'up' ? shown >= target : shown <= target);
  const pace = kind === 'count' ? target * yearElapsed(year, data.today) : null;
  return { value: shown, target, met, pace, summary: summarizeGoal(goal, shown, target, met) };
}

function summarizeGoal(goal: Goal, value: number | null, target: number, met: boolean): string {
  const { kind } = GOAL_METRICS[goal.metric];
  if (value == null) return 'Nothing to measure yet';
  const gap = Math.round(Math.abs(value - target) * 10) / 10;
  const plain = gap.toLocaleString('en-US');
  if (kind === 'count') return met ? (gap ? `Goal met, ${plain} over` : 'Goal met') : `${plain} to go`;
  const word = kind === 'percent' ? `point${gap === 1 ? '' : 's'}` : `day${gap === 1 ? '' : 's'}`;
  if (met) return gap ? `Meeting goal by ${plain} ${word}` : 'Meeting goal';
  return `${plain} ${word} ${kind === 'percent' ? 'below' : 'over'} goal`;
}
