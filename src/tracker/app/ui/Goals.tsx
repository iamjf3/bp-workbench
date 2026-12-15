import { useMemo } from 'react';
import { appliesTo, describeTarget, formatGoal, GOAL_METRICS, goalStatus, isIndividual, LTA_GOAL_ID, type GoalData, type GoalStatus } from '../domain/goals';
import type { Goal } from '../domain/types';
import { useLookups } from '../state/hooks';
import { useData, useRows, useToday } from '../state/store';
import { cx } from './primitives';

/** Everything goals are measured from. */
export function useGoalData(): GoalData {
  const rows = useRows();
  const agreements = useData((d) => d.agreements);
  const today = useToday();
  return useMemo(() => ({ rows, agreements, today }), [rows, agreements, today]);
}

/** Bar with a line at the target. Percentages run to 100; everything else runs a third past the target. */
export function GoalMeter({ goal, status, label }: { goal: Goal; status: GoalStatus; label: string }) {
  const { kind, better } = GOAL_METRICS[goal.metric];
  const { value, target, met } = status;
  const max = kind === 'percent' ? 100 : Math.max((target * 4) / 3, value ?? 0);
  const at = (n: number) => `${(Math.min(n, max) / max) * 100}%`;
  return (
    <div className="goal-bar">
      <div className="goal-bar-track" role="meter" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value ?? 0} aria-valuetext={`${formatGoal(goal, value)}, goal ${describeTarget(goal, target)}`} aria-label={label}>
        <span className={cx('goal-bar-fill', met && 'is-done', better === 'down' && !met && value != null && 'is-over')} style={{ width: at(value ?? 0) }} />
        <span className="goal-bar-line" style={{ left: at(target) }} />
      </div>
    </div>
  );
}

/** What a goal covers, e.g. "On-time delivery · Spares, Repairs". */
export function useGoalScope() {
  const L = useLookups();
  return (goal: Goal) => [GOAL_METRICS[goal.metric].label, goal.categoryIds.map((id) => L.catById.get(id)?.name).filter(Boolean).join(', '), goal.year != null && `${goal.year} only`].filter(Boolean).join(' · ');
}

/**
 * The goals added in Configuration, for the team or one person. LTAs have their own tile and panel
 * on these pages, so they are left out here. Shows nothing until there is a goal for the year.
 */
export function GoalsPanel({ year, employeeId }: { year: number; employeeId?: string }) {
  const L = useLookups();
  const all = useData((d) => d.settings.goals);
  const data = useGoalData();
  const scopeOf = useGoalScope();
  const goals = all.filter((g) => g.id !== LTA_GOAL_ID && appliesTo(g, year) && (!employeeId || isIndividual(g)));
  const list = useMemo(() => goals.map((goal) => ({ goal, status: goalStatus(goal, year, data, L.employees, employeeId) })), [all, year, data, L.employees, employeeId]);
  if (!list.length) return null;
  return (
    <section className="panel goals-panel">
      <header className="panel-head">
        <h2>
          {year} goals
        </h2>
        <a className="link-btn" href="#/config?section=goals" data-pdf-skip>
          Change goals
        </a>
      </header>
      <ul className="goal-tiles">
        {list.map(({ goal, status }) => (
          <li key={goal.id} className="goal-tile">
            <span className="goal-tile-name">{goal.name}</span>
            <span className="goal-tile-value">
              <b>{formatGoal(goal, status.value)}</b>
              <span className="muted">goal {describeTarget(goal, status.target)}</span>
            </span>
            <GoalMeter goal={goal} status={status} label={`${goal.name}, ${year}`} />
            <span className={cx('small', status.met ? 'text-good' : 'muted')}>{status.summary}</span>
            {scopeOf(goal) !== goal.name && <span className="muted small">{scopeOf(goal)}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}
