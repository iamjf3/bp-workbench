import { UNASSIGNED_ID } from '../../bridge/protocol';
import { useEffect, useMemo, useRef, useState } from 'react';
import { currentRows, type Row } from '../domain/analytics';
import { searchCustom } from '../domain/columns';
import { addDays, diffDays, fmtDate, startOfWeek } from '../domain/dates';
import type { ActionTask, CategoryId, Employee, TierCode } from '../domain/types';
import { useLookups } from '../state/hooks';
import { store, useData, useRows, useToday } from '../state/store';
import { EMPTY_BOARD_FILTERS, navigate, openProposal, setUI, toast, useUI, type BoardFilters, type BoardSort } from '../state/ui';
import { toggleComplete } from '../ui/actions';
import { IconAlert, IconCalendar, IconChecklist, IconChevronDown, IconEdit, IconGrip, IconNote, IconPlus, IconRefresh, IconSearch, IconSettings, IconSort, IconTask, IconX } from '../ui/icons';
import { Avatar, Button, CategoryChip, ColorPicker, CompleteCheck, MultiSelect, Popover, Segmented, SingleSelect, TagChip, TierBadge, cx, usePopover } from '../ui/primitives';
import { EMPLOYEE_SWATCHES } from '../ui/uiConstants';
import { CollaboratorStack } from '../ui/WorkItemParts';
import { DeleteButton } from '../ui/DeleteDialog';

function applyQuery(q: URLSearchParams): Partial<BoardFilters> | null {
  if (![...q.keys()].length) return null;
  const f: Partial<BoardFilters> = { ...EMPTY_BOARD_FILTERS };
  if (q.get('due')) f.due = q.get('due') as BoardFilters['due'];
  if (q.get('employee')) f.employeeIds = q.get('employee')!.split(',');
  if (q.get('category')) f.categoryIds = q.get('category')!.split(',') as CategoryId[];
  if (q.get('tier')) f.tiers = q.get('tier')!.split(',') as TierCode[];
  if (q.get('completed') === '1') f.showCompleted = 'expanded';
  return f;
}

/** A card on the board: a proposal (current round) or a miscellaneous action item. */
type Item = { kind: 'proposal'; id: string; row: Row } | { kind: 'task'; id: string; task: ActionTask };

const itemOrder = (i: Item) => (i.kind === 'proposal' ? i.row.p.order : i.task.order);
const itemDue = (i: Item) => (i.kind === 'proposal' ? i.row.p.dueDate : i.task.dueDate);
const itemStart = (i: Item) => (i.kind === 'proposal' ? i.row.p.kickoffDate : i.task.startDate);
const itemDone = (i: Item) => (i.kind === 'proposal' ? i.row.p.completedDate : i.task.completedDate);
const itemScore = (i: Item) => (i.kind === 'proposal' && i.row.complexity.complete ? i.row.complexity.final ?? null : null);

/** Sort with missing values always last, whichever direction is chosen. */
function sortItems(list: Item[], sort: BoardSort): Item[] {
  const by = <V,>(get: (i: Item) => V | null, dir: 1 | -1) =>
    [...list].sort((a, b) => {
      const va = get(a);
      const vb = get(b);
      if (va == null && vb == null) return itemOrder(a) - itemOrder(b);
      if (va == null) return 1;
      if (vb == null) return -1;
      return (va < vb ? -1 : va > vb ? 1 : 0) * dir || itemOrder(a) - itemOrder(b);
    });
  switch (sort) {
    case 'due-asc': return by(itemDue, 1);
    case 'due-desc': return by(itemDue, -1);
    case 'start-asc': return by(itemStart, 1);
    case 'start-desc': return by(itemStart, -1);
    case 'complexity-desc': return by(itemScore, -1);
    case 'complexity-asc': return by(itemScore, 1);
    default: return [...list].sort((a, b) => itemOrder(a) - itemOrder(b) || a.id.localeCompare(b.id));
  }
}

const SORT_OPTIONS: { value: BoardSort; label: string; hint?: string }[] = [
  { value: 'manual', label: 'My order', hint: 'drag to arrange' },
  { value: 'due-asc', label: 'Due, oldest first' },
  { value: 'due-desc', label: 'Due, newest first' },
  { value: 'start-asc', label: 'Kickoff, oldest first' },
  { value: 'start-desc', label: 'Kickoff, newest first' },
  { value: 'complexity-desc', label: 'Complexity, high to low' },
  { value: 'complexity-asc', label: 'Complexity, low to high' },
];

export function Board() {
  const L = useLookups();
  const allRows = useRows();
  const rows = useMemo(() => currentRows(allRows), [allRows]);
  const tasks = useData((d) => d.tasks);
  const route = useUI((s) => s.route);
  const filters = useUI((s) => s.board);
  const today = useToday();
  const setF = (patch: Partial<BoardFilters>) => setUI((s) => ({ board: { ...s.board, ...patch } }));

  // Deep links from Overview (e.g. #/board?due=overdue) set the filters once.
  useEffect(() => {
    const f = applyQuery(route.query);
    if (f) {
      setUI((s) => ({ board: { ...s.board, ...f } }));
      history.replaceState(null, '', '#/board');
    }
  }, [route.query]);

  const customCols = useData((d) => d.settings.customColumns);
  const weekEnd = addDays(startOfWeek(today), 6);
  const matches = useMemo(() => {
    const s = filters.search.trim().toLowerCase();
    const dueOk = (due: string | null, active: boolean, overdue: boolean) => {
      if (filters.due === 'any' || !active) return true;
      if (filters.due === 'overdue') return overdue;
      if (filters.due === 'week') return !!due && due >= today && due <= weekEnd;
      if (filters.due === 'next14') return !!due && due >= today && diffDays(today, due) <= 14;
      return !due; // 'none'
    };
    return (i: Item) => {
      if (i.kind === 'task') {
        const t = i.task;
        if (filters.refresh !== 'all' && filters.refresh !== 'misc') return false;
        if (filters.categoryIds.length || filters.tiers.length) return false;
        if (s && !(t.title.toLowerCase().includes(s) || t.details.toLowerCase().includes(s) || t.notes.some((n) => n.text.toLowerCase().includes(s)) || t.checklist.some((c) => c.text.toLowerCase().includes(s)))) return false;
        if (filters.tagIds.length && !filters.tagIds.some((x) => t.tagIds.includes(x))) return false;
        return dueOk(t.dueDate, t.status === 'active', t.status === 'active' && !!t.dueDate && t.dueDate < today);
      }
      const r = i.row;
      const p = r.p;
      if (filters.refresh === 'misc') return false;
      if (s && !(p.bpNumber.toLowerCase().includes(s) || p.partNumber.toLowerCase().includes(s) || p.notes.some((n) => n.text.toLowerCase().includes(s)) || searchCustom(p.custom, customCols, s))) return false;
      if (filters.categoryIds.length && !filters.categoryIds.includes(p.category)) return false;
      if (filters.tagIds.length && !filters.tagIds.some((t) => p.tagIds.includes(t))) return false;
      if (filters.tiers.length && !filters.tiers.includes(r.complexity.notTracked ? 'na' : r.complexity.tier ?? 'none')) return false;
      if (filters.refresh === 'original' && p.isRefresh) return false;
      if (filters.refresh === 'refresh' && !p.isRefresh) return false;
      return dueOk(p.dueDate, p.status === 'active', r.overdue);
    };
  }, [filters, today, weekEnd, customCols]);

  const items: Item[] = useMemo(
    () => [...rows.map((row) => ({ kind: 'proposal' as const, id: row.p.id, row })), ...tasks.map((task) => ({ kind: 'task' as const, id: task.id, task }))],
    [rows, tasks],
  );
  const columns = L.employees.filter((e) => e.active || items.some((i) => (i.kind === 'proposal' ? i.row.p : i.task).assigneeId === e.id && (i.kind === 'proposal' ? i.row.p : i.task).status === 'active'));
  const visibleCols = filters.employeeIds.length ? columns.filter((e) => filters.employeeIds.includes(e.id)) : columns;
  const neutral = (f: BoardFilters) => JSON.stringify({ ...f, showCompleted: 'x', sort: 'x' });
  const filtering = neutral(filters) !== neutral(EMPTY_BOARD_FILTERS);

  // Column drag (reorder buckets)
  const [dragCol, setDragCol] = useState<string | null>(null);
  const [colOver, setColOver] = useState<string | null>(null);

  return (
    <div className="page page-board">
      <div className="page-head">
        <h1>Action Item Board</h1>
        <div className="page-actions">
          <div className="search-box">
            <IconSearch size={17} />
            <input value={filters.search} onChange={(e) => setF({ search: e.target.value })} placeholder="Search B&P, part number, titles, notes" aria-label="Search the board" />
            {filters.search && (
              <button type="button" className="icon-btn icon-btn-sm" onClick={() => setF({ search: '' })} aria-label="Clear search">
                <IconX size={14} />
              </button>
            )}
          </div>
        </div>
      </div>
      <div className="filter-bar">
        <MultiSelect label="Employee" options={columns.map((e) => ({ value: e.id, label: e.displayName, color: e.color }))} value={filters.employeeIds} onChange={(v) => setF({ employeeIds: v })} />
        <MultiSelect label="Category" options={L.categories.map((c) => ({ value: c.id, label: c.name, color: c.color }))} value={filters.categoryIds} onChange={(v) => setF({ categoryIds: v })} />
        <MultiSelect label="Tag" searchable options={L.activeTags.map((t) => ({ value: t.id, label: t.name, color: t.color }))} value={filters.tagIds} onChange={(v) => setF({ tagIds: v })} />
        <MultiSelect
          label="Complexity"
          options={[...L.config.tiers.map((t) => ({ value: t.code as TierCode | 'none' | 'na', label: `${t.code} ${t.label}`, color: t.color })), { value: 'none' as const, label: 'Unscored' }, { value: 'na' as const, label: 'N/A (not tracked)' }]}
          value={filters.tiers}
          onChange={(v) => setF({ tiers: v })}
        />
        <SingleSelect
          label="Due"
          icon={<IconCalendar size={15} />}
          defaultValue="any"
          value={filters.due}
          onChange={(v) => setF({ due: v })}
          options={[
            { value: 'any', label: 'Any time' },
            { value: 'overdue', label: 'Overdue' },
            { value: 'week', label: 'Due this week' },
            { value: 'next14', label: 'Next 14 days' },
            { value: 'none', label: 'No due date' },
          ]}
        />
        <SingleSelect label="Sort" icon={<IconSort size={15} />} defaultValue="manual" value={filters.sort} onChange={(v) => setF({ sort: v })} options={SORT_OPTIONS} width={270} />
        <Segmented
          size="sm"
          label="Type of work"
          value={filters.refresh}
          onChange={(v) => setF({ refresh: v })}
          options={[
            { value: 'all', label: 'All' },
            { value: 'original', label: 'Originals' },
            { value: 'refresh', label: 'Refreshes' },
            { value: 'misc', label: 'Miscellaneous' },
          ]}
        />
        <Segmented
          size="sm"
          label="Completed tasks"
          value={filters.showCompleted}
          onChange={(v) => setF({ showCompleted: v })}
          options={[
            { value: 'collapsed', label: 'Active' },
            { value: 'expanded', label: 'With completed' },
          ]}
        />
        {filtering && (
          <button type="button" className="link-btn" onClick={() => setUI({ board: { ...EMPTY_BOARD_FILTERS, showCompleted: filters.showCompleted, sort: filters.sort } })}>
            Clear filters
          </button>
        )}
      </div>
      {filters.sort !== 'manual' && (
        <div className="board-note">
          Sorted: {SORT_OPTIONS.find((o) => o.value === filters.sort)?.label.toLowerCase()}. Drag a card to another person to reassign it; switch Sort back to “My order” to rearrange within a bucket.
        </div>
      )}
      <div className="board" role="list" aria-label="Employee buckets">
        {visibleCols.map((e) => (
          <Bucket
            key={e.id}
            employee={e}
            items={items.filter((i) => {
              const x = i.kind === 'proposal' ? i.row.p : i.task;
              if (x.status === 'active') return x.assigneeId === e.id;
              return i.kind === 'proposal' ? i.row.ownerId === e.id : (i.task.completedBy ?? i.task.assigneeId) === e.id;
            })}
            matches={matches}
            sort={filters.sort}
            kind={filters.refresh}
            filtering={filtering}
            expandCompleted={filters.showCompleted === 'expanded'}
            today={today}
            colDrag={{
              dragging: dragCol === e.id,
              over: colOver === e.id && dragCol !== e.id,
              onStart: () => setDragCol(e.id),
              onEnd: () => {
                setDragCol(null);
                setColOver(null);
              },
              onOver: () => dragCol && setColOver(e.id),
              onDrop: () => {
                if (!dragCol || dragCol === e.id) return;
                const ids = columns.map((c) => c.id).filter((id) => id !== dragCol);
                ids.splice(ids.indexOf(e.id) + (columns.findIndex((c) => c.id === dragCol) < columns.findIndex((c) => c.id === e.id) ? 1 : 0), 0, dragCol);
                store.reorderEmployees([...ids, ...L.employees.filter((x) => !ids.includes(x.id)).map((x) => x.id)]);
                toast('Bucket order saved');
              },
              active: !!dragCol,
            }}
          />
        ))}
        <button type="button" className="add-bucket" onClick={() => navigate('config', { section: 'team' })}>
          <IconPlus size={18} />
          Add team member
        </button>
      </div>
    </div>
  );
}

const DRAG_MIME = 'application/x-bp-proposal';
/** Id of the card currently being dragged (drop indices are computed without it). */
let draggingId: string | null = null;

function Bucket({
  employee,
  items,
  matches,
  sort,
  kind,
  filtering,
  expandCompleted,
  today,
  colDrag,
}: {
  employee: Employee;
  items: Item[];
  matches: (i: Item) => boolean;
  sort: BoardSort;
  kind: BoardFilters['refresh'];
  filtering: boolean;
  expandCompleted: boolean;
  today: string;
  colDrag: { dragging: boolean; over: boolean; active: boolean; onStart: () => void; onEnd: () => void; onOver: () => void; onDrop: () => void };
}) {
  const isActive = (i: Item) => (i.kind === 'proposal' ? i.row.p.status : i.task.status) === 'active';
  const active = sortItems(items.filter(isActive), 'manual');
  const completed = items.filter((i) => !isActive(i)).sort((a, b) => (itemDone(b) ?? '').localeCompare(itemDone(a) ?? ''));
  const shown = sortItems(active.filter(matches), sort);
  const shownDone = completed.filter(matches);
  const overdue = active.filter((i) => (i.kind === 'proposal' ? i.row.overdue : !!i.task.dueDate && i.task.dueDate < today)).length;
  const [openDone, setOpenDone] = useState(false);
  const [doneLimit, setDoneLimit] = useState(12);
  useEffect(() => setOpenDone(expandCompleted), [expandCompleted]);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const pop = usePopover();
  const manual = sort === 'manual';

  const indexFromY = (y: number) => {
    // Exclude the card being dragged so indices match the list without it.
    const cards = [...(listRef.current?.querySelectorAll<HTMLElement>('[data-card]:not(.is-dragging)') ?? [])];
    for (let i = 0; i < cards.length; i++) {
      const r = cards[i].getBoundingClientRect();
      if (y < r.top + r.height / 2) return i;
    }
    return cards.length;
  };

  const onDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes(DRAG_MIME)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    // While sorted, a drop only reassigns (the card lands where the sort puts it).
    setDropIndex(manual ? indexFromY(e.clientY) : -1);
  };

  const onDrop = (e: React.DragEvent) => {
    const id = e.dataTransfer.getData(DRAG_MIME);
    setDropIndex(null);
    if (!id) return;
    e.preventDefault();
    const allIds = active.map((i) => i.id).filter((x) => x !== id);
    let target = allIds.length;
    if (manual) {
      // Translate an index among *visible* cards into an index among all active cards.
      const visibleIds = shown.map((i) => i.id).filter((x) => x !== id);
      const beforeId = visibleIds[indexFromY(e.clientY)];
      target = beforeId ? allIds.indexOf(beforeId) : allIds.length;
    }
    const prevAssignee = (store.get(id) ?? store.getTask(id))?.assigneeId;
    const label = store.get(id)?.bpNumber ?? `“${store.getTask(id)?.title ?? ''}”`;
    if (!manual && prevAssignee === employee.id) return;
    store.moveItem(id, employee.id, target);
    if (prevAssignee && prevAssignee !== employee.id) {
      toast(`${label} reassigned to ${employee.displayName}`, { action: { label: 'Undo', run: store.undoLatest() } });
    }
  };

  return (
    <section
      className={cx('bucket', colDrag.dragging && 'is-col-dragging', colDrag.over && 'is-col-over')}
      style={{ ['--emp' as string]: employee.color }}
      role="listitem"
      aria-label={`${employee.displayName}: ${active.length} active`}
      onDragOver={(e) => {
        if (colDrag.active) {
          e.preventDefault();
          colDrag.onOver();
        }
      }}
      onDrop={(e) => {
        if (colDrag.active) {
          e.preventDefault();
          colDrag.onDrop();
        }
      }}
    >
      <header className="bucket-head">
        <span
          className="col-grip"
          draggable
          onDragStart={(e) => {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', employee.id);
            colDrag.onStart();
          }}
          onDragEnd={colDrag.onEnd}
          data-tip="Drag to reorder buckets"
          aria-label="Drag to reorder buckets"
          role="button"
          tabIndex={0}
        >
          <IconGrip size={16} />
        </span>
        <button type="button" className="bucket-identity" onClick={pop.toggle} aria-haspopup="dialog" aria-label={`${employee.displayName} — edit name and color`}>
          <Avatar employee={employee} size={34} />
          <span className="bucket-name">{employee.displayName}</span>
          {!employee.active && employee.id !== UNASSIGNED_ID && <span className="mini-flag">Archived</span>}
        </button>
        <div className="bucket-counts">
          <span className="count-pill" data-tip="Active items">
            {active.length}
          </span>
          {overdue > 0 && (
            <span className="count-pill is-overdue" data-tip="Overdue">
              <IconAlert size={13} /> {overdue}
            </span>
          )}
        </div>
        <EmployeePopover employee={employee} anchor={pop.anchor} open={pop.open} onClose={pop.close} />
      </header>
      <Button variant="quiet" className="add-task" icon={<IconPlus size={16} />} onClick={() => setUI({ newProposal: { assigneeId: employee.id, kind: kind === 'misc' ? 'misc' : 'proposal' } })}>
        Add task
      </Button>
      <div ref={listRef} className={cx('card-list', dropIndex != null && 'is-drop-target')} onDragOver={onDragOver} onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDropIndex(null)} onDrop={onDrop}>
        {(() => {
          let slot = 0;
          return shown.map((i) => {
            const isDragged = i.id === draggingId;
            const lineHere = !isDragged && dropIndex === slot;
            if (!isDragged) slot++;
            return (
              <div key={i.id} className="card-slot">
                {lineHere && <div className="drop-line" />}
                {i.kind === 'proposal' ? <ProposalCard row={i.row} today={today} /> : <TaskCard task={i.task} today={today} />}
              </div>
            );
          });
        })()}
        {dropIndex != null && dropIndex >= 0 && dropIndex === shown.filter((i) => i.id !== draggingId).length && <div className="drop-line" />}
        {!shown.length && <div className="bucket-empty">{filtering && active.length ? 'Nothing matches the filters' : 'Nothing active'}</div>}
      </div>
      <div className="completed-section">
        <button type="button" className="completed-head" aria-expanded={openDone} onClick={() => setOpenDone((o) => !o)}>
          <IconChevronDown size={17} className={cx('chev', openDone && 'is-open')} />
          Completed tasks
          <span className="count-pill subtle">{filtering ? `${shownDone.length} / ${completed.length}` : completed.length}</span>
        </button>
        {openDone && (
          <div className="completed-list">
            {shownDone.slice(0, doneLimit).map((i) => (i.kind === 'proposal' ? <ProposalCard key={i.id} row={i.row} today={today} done /> : <TaskCard key={i.id} task={i.task} today={today} done />))}
            {shownDone.length > doneLimit && (
              <button type="button" className="link-btn more-done" onClick={() => setDoneLimit((n) => n + 20)}>
                Show more ({shownDone.length - doneLimit} remaining)
              </button>
            )}
            {!shownDone.length && <div className="bucket-empty">None</div>}
          </div>
        )}
      </div>
    </section>
  );
}

/** Drag props shared by proposal and action item cards. */
function useCardDrag(id: string, enabled: boolean) {
  const [dragging, setDragging] = useState(false);
  return {
    dragging,
    props: {
      draggable: enabled,
      onDragStart: (e: React.DragEvent) => {
        e.dataTransfer.setData(DRAG_MIME, id);
        e.dataTransfer.effectAllowed = 'move';
        draggingId = id;
        setTimeout(() => setDragging(true), 0);
      },
      onDragEnd: () => {
        draggingId = null;
        setDragging(false);
      },
    },
  };
}

function ChecklistChip({ items }: { items: { done: boolean }[] }) {
  if (!items?.length) return null;
  const done = items.filter((i) => i.done).length;
  return (
    <span className={cx('card-check', done === items.length && 'is-complete')} data-tip="Checklist">
      <IconChecklist size={14} /> {done}/{items.length}
    </span>
  );
}

function ProposalCard({ row, today, done }: { row: Row; today: string; done?: boolean }) {
  const L = useLookups();
  const p = row.p;
  const [completing, setCompleting] = useState(false);
  const [editingPart, setEditingPart] = useState(false);
  const drag = useCardDrag(p.id, !done && !editingPart);
  const cat = L.catById.get(p.category);
  const tags = p.tagIds.map((t) => L.tagById.get(t)).filter((t) => t && t.system !== 'refresh' && !t.archived).slice(0, 3);
  const extraTags = p.tagIds.filter((t) => L.tagById.get(t)?.system !== 'refresh').length - tags.length;
  const latest = [...p.notes].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.at.localeCompare(a.at))[0];
  const dueIn = p.dueDate ? diffDays(today, p.dueDate) : null;
  const roundNo = p.rounds?.length ?? 0;
  const onCheck = () => {
    if (done) {
      toggleComplete(p.id);
      return;
    }
    setCompleting(true);
    setTimeout(() => toggleComplete(p.id), 260);
  };
  return (
    <article
      data-card
      className={cx('card', done && 'is-done', completing && 'is-completing', drag.dragging && 'is-dragging', row.overdue && 'is-overdue')}
      {...drag.props}
      onClick={() => openProposal(p.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openProposal(p.id);
        }
      }}
      tabIndex={0}
      aria-label={`${p.bpNumber}, ${cat?.name}, ${p.status === 'completed' ? `completed ${fmtDate(p.completedDate)}` : `due ${fmtDate(p.dueDate)}`}`}
    >
      <div className="card-top">
        <CompleteCheck checked={done || completing} onChange={onCheck} label={done ? `Reopen ${p.bpNumber}` : `Complete ${p.bpNumber}`} />
        <span className="card-bp mono">{p.bpNumber}</span>
        {p.isRefresh && (
          <span className="card-icon refresh" data-tip={roundNo > 1 ? `Refresh #${roundNo}` : 'Refresh'}>
            <IconRefresh size={15} />
            {roundNo > 1 && <span className="card-round">{roundNo}</span>}
          </span>
        )}
        <span className="card-spacer" />
        <TierBadge na={row.complexity.notTracked} tier={row.complexity.tier} tiers={L.config.tiers} incomplete={!done} />
        <DeleteButton kind="items" id={p.id} name={p.bpNumber} className="card-delete" />
      </div>
      <CardPartNumber p={p} done={!!done} editing={editingPart} setEditing={setEditingPart} />
      <div className="card-mid">
        <CategoryChip category={cat} compact />
        {done ? (
          <span className="card-due">Done {fmtDate(p.completedDate)}</span>
        ) : p.dueDate ? (
          <span className={cx('card-due', row.overdue && 'is-overdue', dueIn != null && dueIn >= 0 && dueIn <= 2 && 'is-soon')}>
            {row.overdue && <IconAlert size={13} />}
            {row.overdue ? `${-dueIn!}d overdue` : dueIn === 0 ? 'Due today' : `Due ${fmtDate(p.dueDate)}`}
          </span>
        ) : (
          <span className="card-due muted">No due date</span>
        )}
      </div>
      {(tags.length > 0 || extraTags > 0) && (
        <div className="card-tags">
          {tags.map((t) => t && <TagChip key={t.id} tag={t} />)}
          {extraTags > 0 && <span className="tag tag-more">+{extraTags}</span>}
        </div>
      )}
      {(p.collaboratorIds?.length > 0 || p.checklist?.length > 0) && (
        <div className="card-foot">
          <ChecklistChip items={p.checklist} />
          <span className="card-spacer" />
          <CollaboratorStack employees={p.collaboratorIds.map((id) => L.empById.get(id))} />
        </div>
      )}
      {latest && !done && (
        <div className="card-note">
          <IconNote size={14} />
          <span>{latest.text}</span>
          {p.notes.length > 1 && <span className="note-count">{p.notes.length}</span>}
        </div>
      )}
    </article>
  );
}

/** Miscellaneous action item card (not a proposal). */
function TaskCard({ task: t, today, done }: { task: ActionTask; today: string; done?: boolean }) {
  const L = useLookups();
  const [completing, setCompleting] = useState(false);
  const drag = useCardDrag(t.id, !done);
  const overdue = !done && !!t.dueDate && t.dueDate < today;
  const dueIn = t.dueDate ? diffDays(today, t.dueDate) : null;
  const tags = t.tagIds.map((x) => L.tagById.get(x)).filter((x) => x && !x.archived).slice(0, 3);
  const latest = [...t.notes].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.at.localeCompare(a.at))[0];
  const onCheck = () => {
    if (done) {
      toggleComplete(t.id);
      return;
    }
    setCompleting(true);
    setTimeout(() => toggleComplete(t.id), 260);
  };
  return (
    <article
      data-card
      className={cx('card card-task', done && 'is-done', completing && 'is-completing', drag.dragging && 'is-dragging', overdue && 'is-overdue')}
      {...drag.props}
      onClick={() => openProposal(t.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openProposal(t.id);
        }
      }}
      tabIndex={0}
      aria-label={`${t.title}, miscellaneous${t.dueDate ? `, due ${fmtDate(t.dueDate)}` : ''}`}
    >
      <div className="card-top">
        <CompleteCheck checked={done || completing} onChange={onCheck} label={done ? `Reopen ${t.title}` : `Complete ${t.title}`} />
        <span className="card-title">{t.title}</span>
        <DeleteButton kind="items" id={t.id} name={t.title} className="card-delete" />
      </div>
      {t.details && !done && <p className="card-details">{t.details}</p>}
      <div className="card-mid">
        <span className="misc-chip">
          <IconTask size={13} /> Miscellaneous
        </span>
        {done ? (
          <span className="card-due">Done {fmtDate(t.completedDate)}</span>
        ) : t.dueDate ? (
          <span className={cx('card-due', overdue && 'is-overdue', dueIn != null && dueIn >= 0 && dueIn <= 2 && 'is-soon')}>
            {overdue && <IconAlert size={13} />}
            {overdue ? `${-dueIn!}d overdue` : dueIn === 0 ? 'Due today' : `Due ${fmtDate(t.dueDate)}`}
          </span>
        ) : (
          <span className="card-due muted">No due date</span>
        )}
      </div>
      {tags.length > 0 && <div className="card-tags">{tags.map((x) => x && <TagChip key={x.id} tag={x} />)}</div>}
      {(t.collaboratorIds.length > 0 || t.checklist.length > 0) && (
        <div className="card-foot">
          <ChecklistChip items={t.checklist} />
          <span className="card-spacer" />
          <CollaboratorStack employees={t.collaboratorIds.map((id) => L.empById.get(id))} />
        </div>
      )}
      {latest && !done && (
        <div className="card-note">
          <IconNote size={14} />
          <span>{latest.text}</span>
          {t.notes.length > 1 && <span className="note-count">{t.notes.length}</span>}
        </div>
      )}
    </article>
  );
}

/** Part number shown on the card and editable in place, without opening the tracker. */
function CardPartNumber({ p, done, editing, setEditing }: { p: Row['p']; done: boolean; editing: boolean; setEditing: (v: boolean) => void }) {
  const [value, setValue] = useState(p.partNumber);
  useEffect(() => {
    if (!editing) setValue(p.partNumber);
  }, [p.partNumber, editing]);
  const commit = () => {
    const v = value.trim();
    if (v !== p.partNumber) {
      store.updateProposal(p.id, { partNumber: v }, { undo: `Part number ${p.bpNumber}` });
      toast(v ? `Part number saved for ${p.bpNumber}` : `Part number cleared for ${p.bpNumber}`, { action: { label: 'Undo', run: store.undoLatest() } });
    }
    setEditing(false);
  };
  if (editing) {
    return (
      <div className="card-part-row" onClick={(e) => e.stopPropagation()}>
        <input
          className="card-part-input mono"
          autoFocus
          value={value}
          placeholder="Part number"
          aria-label={`Part number for ${p.bpNumber}`}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setValue(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') {
              setValue(p.partNumber);
              setEditing(false);
            }
          }}
          onMouseDown={(e) => e.stopPropagation()}
        />
      </div>
    );
  }
  if (!p.partNumber && done) return null;
  return (
    <div className="card-part-row">
      <button
        type="button"
        className={cx('card-part', !p.partNumber && 'is-empty')}
        onClick={(e) => {
          e.stopPropagation();
          setEditing(true);
        }}
        onKeyDown={(e) => e.stopPropagation()}
        aria-label={p.partNumber ? `Edit part number ${p.partNumber}` : `Add part number to ${p.bpNumber}`}
      >
        {p.partNumber ? (
          <>
            <span className="card-part-label">PN</span>
            <span className="mono">{p.partNumber}</span>
            <IconEdit size={13} className="card-part-edit" />
          </>
        ) : (
          <>
            <IconPlus size={13} /> Part number
          </>
        )}
      </button>
    </div>
  );
}

function EmployeePopover({ employee, anchor, open, onClose }: { employee: Employee; anchor: HTMLElement | null; open: boolean; onClose: () => void }) {
  const [name, setName] = useState(employee.displayName);
  const [initials, setInitials] = useState(employee.initials);
  useEffect(() => {
    if (open) {
      setName(employee.displayName);
      setInitials(employee.initials);
    }
  }, [open, employee]);
  const save = () => {
    const patch: Partial<Employee> = {};
    if (name.trim() && name.trim() !== employee.displayName) patch.displayName = name.trim();
    if (initials.trim() && initials.trim().toUpperCase() !== employee.initials) patch.initials = initials.trim().toUpperCase().slice(0, 3);
    if (Object.keys(patch).length) store.updateEmployee(employee.id, patch);
  };
  return (
    <Popover anchor={anchor} open={open} onClose={() => { save(); onClose(); }} width={300}>
      <div className="emp-pop">
        <div className="emp-pop-head">
          <Avatar employee={{ ...employee, initials: initials || employee.initials }} size={40} />
          <div className="muted small">{employee.fullName}</div>
        </div>
        <div className="form-grid form-grid-tight">
          <label className="field">
            <span className="field-label">Display name</span>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && save()} />
          </label>
          <label className="field">
            <span className="field-label">Initials</span>
            <input className="input" value={initials} maxLength={3} onChange={(e) => setInitials(e.target.value.toUpperCase())} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && save()} />
          </label>
        </div>
        <div className="field-label">Color — used in every chart and avatar</div>
        <ColorPicker value={employee.color} swatches={EMPLOYEE_SWATCHES} onChange={(c) => store.updateEmployee(employee.id, { color: c })} />
        <button type="button" className="menu-item" onClick={() => { onClose(); navigate('config', { section: 'team' }); }}>
          <IconSettings size={16} /> Employee settings
        </button>
      </div>
    </Popover>
  );
}
