import { useEffect, useRef, useState } from 'react';
import { appliesTo, defaultPersonTarget, describeTarget, formatGoal, GOAL_METRICS, goalStatus, goalTarget, goalYears, LTA_GOAL_ID, NEW_GOAL_METRICS, parseTarget, withTarget } from '../../domain/goals';
import type { Goal, GoalMetric } from '../../domain/types';
import { useLookups } from '../../state/hooks';
import { store, useData, useToday } from '../../state/store';
import { toast } from '../../state/ui';
import { GoalMeter, useGoalData, useGoalScope } from '../../ui/Goals';
import { IconEdit, IconPlus, IconTrash } from '../../ui/icons';
import { Avatar, Button, Field, IconButton, Modal, NumberCommit, Segmented, Select, Toggle, cx } from '../../ui/primitives';
import { OrderButtons } from './parts';

/** Edit the yearly goals, add new ones, and choose which are also tracked for each person. */
export function GoalsSection() {
  const goals = useData((d) => d.settings.goals);
  const [editor, setEditor] = useState<{ goal: Goal | null } | null>(null);
  return (
    <section className="config-section">
      <div className="section-row">
        <h2>Goals</h2>
        <Button variant="primary" icon={<IconPlus size={16} />} onClick={() => setEditor({ goal: null })}>
          Add goal
        </Button>
      </div>
      <p className="muted">Yearly goals for the team. They show on the Overview and in Analytics. A new target carries on to later years until you change it.</p>
      <div className="stack-lg">
        {goals.map((g, i) => (
          <GoalCard key={g.id} goal={g} first={i === 0} last={i === goals.length - 1} onEdit={() => setEditor({ goal: g })} />
        ))}
      </div>
      <GoalEditor open={!!editor} goal={editor?.goal ?? null} onClose={() => setEditor(null)} />
    </section>
  );
}

function GoalCard({ goal, first, last, onEdit }: { goal: Goal; first: boolean; last: boolean; onEdit: () => void }) {
  const L = useLookups();
  const thisYear = Number(useToday().slice(0, 4));
  const data = useGoalData();
  const scopeOf = useGoalScope();
  const metric = GOAL_METRICS[goal.metric];
  const shownYear = goal.year ?? thisYear;
  const status = goalStatus(goal, shownYear, data, L.employees);
  const [extraYears, setExtraYears] = useState<number[]>([]);
  const years = goal.year != null ? [goal.year] : [...new Set([thisYear - 1, thisYear, thisYear + 1, ...goalYears(goal), ...extraYears])].sort((a, b) => a - b);
  const otherYears = goal.year != null ? [] : Array.from({ length: 11 }, (_, i) => thisYear - 5 + i).filter((y) => !years.includes(y));
  const unit = goal.metric === 'manual' ? goal.unit : metric.unit;
  const step = metric.kind === 'count' ? 1 : 0.1;
  const parse = (t: string) => parseTarget(goal.metric, t);
  const save = (g: Goal) => {
    if (store.saveGoal(g, goal) == null) toast(`${goal.name} was removed by someone else.`, { tone: 'error' });
  };
  const remove = () => {
    const gone = store.removeGoal(goal.id);
    if (gone) toast(`${goal.name} goal removed`, { action: { label: 'Undo', run: () => store.restoreGoal(gone.goal, gone.index) } });
  };
  return (
    <article className="goal-card panel" aria-label={`${goal.name} goal`}>
      <header className="goal-card-head">
        <div>
          <h3>{goal.name}</h3>
          {scopeOf(goal) !== goal.name && <span className="muted small">{scopeOf(goal)}</span>}
        </div>
        <span className="goal-card-tools">
          <OrderButtons name={goal.name} first={first} last={last} onMove={(d) => store.moveGoal(goal.id, d)} />
          <IconButton className="icon-btn-sm" label={`Edit ${goal.name}`} onClick={onEdit}>
            <IconEdit size={16} />
          </IconButton>
          {goal.id !== LTA_GOAL_ID && (
            <IconButton className="icon-btn-sm" label={`Remove ${goal.name}`} onClick={remove}>
              <IconTrash size={16} />
            </IconButton>
          )}
        </span>
      </header>
      <div className="goal-card-body">
        <div className="goal-years" role="group" aria-label="Goal by year">
          {years.map((y) => (
            <label key={y} className="goal-year">
              <span className="field-label">{y} goal</span>
              <NumberCommit
                value={goal.yearTargets[y] ?? (y > thisYear ? null : goalTarget(goal, y))}
                placeholder={String(goalTarget(goal, y))}
                step={step}
                parse={parse}
                label={`${goal.name} goal for ${y}`}
                onCommit={(n) => {
                  const next = withTarget(goal, y, n, thisYear);
                  save(next);
                  toast(`${goal.name}: ${y} goal set to ${describeTarget(goal, n)}`, { tone: 'success', action: { label: 'Undo', run: () => store.revertGoal(goal, next) } });
                }}
                onClear={y > thisYear ? () => save(withTarget(goal, y, null, thisYear)) : undefined}
              />
            </label>
          ))}
          {unit && <span className="muted goal-unit">{unit}</span>}
          {otherYears.length > 0 && <Select className="goal-more-years" label={`Add another year to ${goal.name}`} value="" placeholder="Another year" onChange={(y) => setExtraYears((l) => [...l, Number(y)])} options={otherYears.map((y) => ({ value: String(y), label: String(y) }))} />}
        </div>
        <div className="goal-card-progress">
          <span className="goal-tile-value">
            <b>{formatGoal(goal, status.value)}</b>
            <span className="muted">
              in {shownYear} · {status.summary}
            </span>
          </span>
          <GoalMeter goal={goal} status={status} label={`${goal.name}, ${shownYear}`} />
          {goal.metric === 'manual' && (
            <label className="goal-year goal-progress-input">
              <span className="field-label">Progress in {shownYear}</span>
              <NumberCommit
                value={goal.values?.[shownYear] ?? 0}
                parse={(t) => {
                  const n = Number(t);
                  return t.trim() !== '' && Number.isFinite(n) && n >= 0 && n <= metric.max ? n : null;
                }}
                label={`${goal.name}: progress in ${shownYear}`}
                onCommit={(n) => save({ ...goal, values: { ...goal.values, [shownYear]: n } })}
              />
            </label>
          )}
        </div>
      </div>
      {goal.metric !== 'manual' && (
        <div className="goal-card-people">
          <Toggle checked={goal.individual} onChange={(individual) => save({ ...goal, individual })} label={goal.individual ? 'Also an individual goal' : 'Team goal only. Turn on to track it for each person too.'} />
          {goal.individual && <PersonTargets goal={goal} year={appliesTo(goal, thisYear) ? thisYear : shownYear} onSave={save} />}
        </div>
      )}
    </article>
  );
}

/** Each person's own target. Empty means the default: an even share of a count, or the team's rate. */
function PersonTargets({ goal, year, onSave }: { goal: Goal; year: number; onSave: (g: Goal) => void }) {
  const L = useLookups();
  const standard = defaultPersonTarget(goal, year, L.employees);
  const counts = GOAL_METRICS[goal.metric].kind === 'count';
  const target = goalTarget(goal, year);
  const total = L.activeEmployees.reduce((n, e) => n + (goal.personTargets[e.id] ?? standard), 0);
  const set = (id: string, n: number | null) => {
    const personTargets = { ...goal.personTargets };
    if (n == null) delete personTargets[id];
    else personTargets[id] = n;
    onSave({ ...goal, personTargets });
  };
  return (
    <>
      <div className="person-goals">
        {L.activeEmployees.map((e) => (
          <label key={e.id} className="person-goal">
            <Avatar employee={e} size={26} />
            <span>{e.displayName}</span>
            <NumberCommit
              value={goal.personTargets[e.id] ?? null}
              placeholder={String(standard)}
              step={counts ? 1 : 0.1}
              parse={(t) => parseTarget(goal.metric, t)}
              label={`${e.displayName}: ${goal.name} goal`}
              onCommit={(n) => set(e.id, n)}
              onClear={() => set(e.id, null)}
            />
          </label>
        ))}
      </div>
      <span className="muted small">
        {counts
          ? `Empty means an even share. These add up to ${total}, ${total === target ? 'the same as' : total > target ? `${total - target} more than` : `${target - total} less than`} the team goal.`
          : 'Empty means the same target as the team.'}
      </span>
    </>
  );
}

/* ───────────── Add / edit ───────────── */

const blank = (): Omit<Goal, 'id'> => ({ name: '', metric: 'completed', target: 0, yearTargets: {}, year: null, categoryIds: [], individual: false, personTargets: {} });

function GoalEditor({ open, goal, onClose }: { open: boolean; goal: Goal | null; onClose: () => void }) {
  const L = useLookups();
  const thisYear = Number(useToday().slice(0, 4));
  const [draft, setDraft] = useState<Omit<Goal, 'id'>>(blank);
  const [target, setTarget] = useState('');
  const [tried, setTried] = useState(false);
  /** The goal as it was when the dialog opened, to keep what others change meanwhile. */
  const opened = useRef<Goal | null>(null);
  const year = draft.year ?? thisYear;
  useEffect(() => {
    if (!open) return;
    opened.current = goal;
    setDraft(goal ?? blank());
    setTarget(goal ? String(goalTarget(goal, goal.year ?? thisYear)) : '');
    setTried(false);
    // Reset only when the dialog opens or switches goal.
  }, [open, goal?.id]);

  const up = (patch: Partial<Goal>) => setDraft((d) => ({ ...d, ...patch }));
  const metric = GOAL_METRICS[draft.metric];
  const isLta = goal?.id === LTA_GOAL_ID;
  const manual = draft.metric === 'manual';
  // A changed metric renames the goal only while its name still matches the old one.
  const pickMetric = (m: GoalMetric) => m !== draft.metric && up({ metric: m, personTargets: {}, ...((!draft.name.trim() || draft.name === GOAL_METRICS[draft.metric].label) && { name: m === 'manual' ? '' : GOAL_METRICS[m].label }) });
  const name = draft.name.trim() || (manual ? '' : metric.label);
  const n = parseTarget(draft.metric, target);
  const save = () => {
    setTried(true);
    if (!name || n == null) return;
    const base: Omit<Goal, 'id'> = { ...draft, name, categoryIds: metric.byCategory ? draft.categoryIds.filter((id) => L.catById.has(id)) : [], individual: !manual && draft.individual };
    const was = opened.current;
    if (was) {
      const unchanged = draft.year === was.year && n === goalTarget(was, year) && draft.metric === was.metric;
      const next: Goal = { ...base, id: was.id };
      const saved = store.saveGoal(unchanged ? next : draft.year != null || draft.metric !== was.metric ? { ...next, target: n, yearTargets: {} } : withTarget(next, year, n, thisYear), was);
      if (saved == null) {
        toast(`${was.name} was removed by someone else, so it wasn’t saved.`, { tone: 'error' });
        return;
      }
    } else store.saveGoal({ ...base, target: n });
    toast(goal ? `${name} goal updated` : `${name} goal added`, { tone: 'success' });
    onClose();
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      width={620}
      title={goal ? 'Edit goal' : 'Add a goal'}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save}>
            {goal ? 'Save' : 'Add goal'}
          </Button>
        </>
      }
    >
      <div className="stack-lg">
        {!isLta && (
          <Field label="What to measure" group hint={metric.hint}>
            <div className="emp-choice">
              {NEW_GOAL_METRICS.map((m) => (
                <button key={m} type="button" className={cx('emp-option', draft.metric === m && 'is-on')} aria-pressed={draft.metric === m} onClick={() => pickMetric(m)}>
                  {GOAL_METRICS[m].label}
                </button>
              ))}
            </div>
          </Field>
        )}
        <div className="form-grid">
          <Field label="Name" required>
            <input className={cx('input', tried && !name && 'is-invalid')} value={draft.name} maxLength={60} placeholder={manual ? 'e.g. Supplier visits' : metric.label} onChange={(e) => up({ name: e.target.value })} />
          </Field>
          <Field label={`${year} target`} required hint={metric.kind === 'days' ? 'Average days. Lower is better.' : undefined}>
            <div className="goal-input">
              <input type="number" min={0} step={metric.kind === 'count' ? 1 : 0.1} className={cx('input', tried && n == null && 'is-invalid')} value={target} aria-label={`${year} target`} onChange={(e) => setTarget(e.target.value)} />
              {manual ? (
                <input className="input goal-unit-input" value={draft.unit ?? ''} maxLength={20} placeholder="e.g. visits" aria-label="What is counted" onChange={(e) => up({ unit: e.target.value })} />
              ) : (
                <span className="muted">{metric.unit}</span>
              )}
            </div>
          </Field>
        </div>
        {!isLta && (
          <Field label="Applies to" group>
            <div className="goal-input">
              <Segmented
                label="Applies to"
                value={draft.year == null ? 'all' : 'one'}
                onChange={(v) => up({ year: v === 'all' ? null : thisYear })}
                options={[
                  { value: 'all', label: 'Every year' },
                  { value: 'one', label: 'One year' },
                ]}
              />
              {draft.year != null && <Select label="Year" value={String(draft.year)} onChange={(v) => up({ year: Number(v) })} options={[...new Set([draft.year, thisYear - 1, thisYear, thisYear + 1, thisYear + 2])].sort((a, b) => a - b).map((y) => ({ value: String(y), label: String(y) }))} />}
            </div>
          </Field>
        )}
        {metric.byCategory && (
          <Field label="Proposal types" group hint={draft.categoryIds.length ? undefined : 'All types count. Pick some to limit the goal to them.'}>
            <div className="emp-choice">
              {L.categories
                .filter((c) => !c.archived || draft.categoryIds.includes(c.id))
                .map((c) => {
                  const on = draft.categoryIds.includes(c.id);
                  return (
                    <button key={c.id} type="button" className={cx('emp-option', on && 'is-on')} aria-pressed={on} style={{ ['--emp' as string]: c.color }} onClick={() => up({ categoryIds: on ? draft.categoryIds.filter((id) => id !== c.id) : [...draft.categoryIds, c.id] })}>
                      <span className="opt-swatch" style={{ background: c.color }} />
                      {c.name}
                    </button>
                  );
                })}
            </div>
          </Field>
        )}
        {!manual && <Toggle checked={draft.individual} onChange={(individual) => up({ individual })} label="Also track it for each person" />}
        {tried && (!name || n == null) && (
          <ul className="form-issues" role="alert">
            {!name && <li>Give the goal a name.</li>}
            {n == null && <li>{metric.kind === 'percent' ? 'Enter a target between 0.1 and 100.' : 'Enter a target above zero.'}</li>}
          </ul>
        )}
      </div>
    </Modal>
  );
}
