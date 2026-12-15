import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LTA_TRACKER, searchCustom, type TrackerColumn } from '../domain/columns';
import { downloadText, toCSV } from '../domain/csv';
import { fmtDate } from '../domain/dates';
import { goalTarget, goalYears } from '../domain/goals';
import { countsTowardGoal, goalProgress, involves, ltaStatus, personKey, personName, roleOf, type LtaStatus } from '../domain/lta';
import type { Agreement } from '../domain/types';
import { useLookups, useLtaGoal, useMediaQuery, type Lookups } from '../state/hooks';
import { store, useData, useToday } from '../state/store';
import { navigate, toast, useUI } from '../state/ui';
import { IconDownload, IconPlus, IconSearch, IconX } from '../ui/icons';
import { FileRef, GoalBar, LtaEditor, LtaStatusPill, PeopleStack, PersonName, endsIn } from '../ui/LtaParts';
import { Button, EmptyState, MultiSelect, Segmented, Select, cx } from '../ui/primitives';
import { ColumnsButton, TrackerHead, useColumnWidths, useTrackerColumns, type HeadSort } from '../ui/trackerColumns';
import { LtaCell, ltaColumnAlign, ltaColumnSort, ltaColumnWidth, ltaCsvValue, PartList } from './ltas/columns';
import { compareSort } from './tracker/columnView';
import { DeleteButton } from '../ui/DeleteDialog';

type StatusFilter = 'all' | LtaStatus;
type GoalFilter = 'all' | 'yes' | 'no';

export function Ltas() {
  const L = useLookups();
  const today = useToday();
  const agreements = useData((d) => d.agreements);
  const ltaGoal = useLtaGoal();
  const windowDays = useData((d) => d.settings.ltaExpiringDays);
  const route = useUI((s) => s.route);
  const initialStatus = (route.query.get('status') as StatusFilter | null) ?? 'all';
  const [status, setStatus] = useState<StatusFilter>(['all', 'active', 'expiring', 'expired'].includes(initialStatus) ? initialStatus : 'all');
  const [search, setSearch] = useState('');
  const [who, setWho] = useState<string[]>(route.query.get('person') ? [route.query.get('person')!] : []);
  const [year, setYear] = useState<string>(route.query.get('year') ?? 'all');
  const [inGoal, setInGoal] = useState<GoalFilter>((['yes', 'no'] as const).find((v) => v === route.query.get('goal')) ?? 'all');
  const [sort, setSort] = useState<HeadSort | null>({ key: 'signed', dir: -1 });
  const [editor, setEditor] = useState<{ agreement: Agreement | null } | null>(null);
  const openLta = useCallback((agreement: Agreement) => setEditor({ agreement }), []);
  const { columns, visible } = useTrackerColumns(LTA_TRACKER);
  const widths = useColumnWidths(LTA_TRACKER, ltaColumnWidth);
  const table = useRef<HTMLTableElement>(null);

  // Links from Analytics (#/ltas?status=expiring) update the filter while already on the page.
  useEffect(() => {
    const s = route.query.get('status') as StatusFilter | null;
    if (s && ['all', 'active', 'expiring', 'expired'].includes(s)) setStatus(s);
  }, [route.query]);

  const thisYear = Number(today.slice(0, 4));
  const bandYear = year === 'all' ? thisYear : Number(year);
  const goal = goalTarget(ltaGoal, bandYear);
  const progress = goalProgress(agreements, bandYear, goal, today);
  const statusOf = (a: Agreement) => ltaStatus(a, today, windowDays);
  const context = { L, statusOf };
  const sortCol = visible.find((c) => c.key === sort?.key);
  const sortValue = sortCol && ltaColumnSort(sortCol, context);
  const counts = useMemo(() => {
    const c = { active: 0, expiring: 0, expired: 0 };
    for (const a of agreements) c[ltaStatus(a, today, windowDays)]++;
    return c;
  }, [agreements, today, windowDays]);
  const years = useMemo(() => [...new Set([thisYear, ...goalYears(ltaGoal), ...agreements.map((a) => Number(a.signedDate.slice(0, 4)))])].sort((a, b) => b - a), [agreements, ltaGoal, thisYear]);
  const peopleOptions = useMemo(() => {
    const m = new Map<string, { value: string; label: string; color?: string }>();
    for (const e of L.employees) m.set(`emp:${e.id}`, { value: `emp:${e.id}`, label: e.displayName, color: e.color });
    for (const a of agreements) for (const p of [a.owner, ...a.collaborators]) if (!m.has(personKey(p))) m.set(personKey(p), { value: personKey(p), label: roleOf(p) ? `${p.name} (${roleOf(p)!.short})` : p.name, color: '#7B8490' });
    return [...m.values()];
  }, [agreements, L.employees]);

  const customCols = useData((d) => d.settings.customColumns);
  const narrow = useMediaQuery('(max-width: 820px)');
  const q = search.trim().toLowerCase();
  const list = agreements
    .filter((a) => status === 'all' || statusOf(a) === status)
    .filter((a) => year === 'all' || a.signedDate.startsWith(year))
    .filter((a) => inGoal === 'all' || countsTowardGoal(a) === (inGoal === 'yes'))
    .filter((a) => !who.length || who.some((k) => involves(a, k)))
    .filter(
      (a) =>
        !q ||
        a.supplier.toLowerCase().includes(q) ||
        a.partNumbers.some((p) => p.toLowerCase().includes(q)) ||
        [a.owner, ...a.collaborators].some((p) => personName(p, L.empById).toLowerCase().includes(q)) ||
        a.notes.toLowerCase().includes(q) ||
        a.fileRef.toLowerCase().includes(q) ||
        searchCustom(a.custom, customCols, q),
    )
    .sort((a, b) => (sort && sortValue ? compareSort(sortValue(a), sortValue(b), sort.dir) : 0) || b.signedDate.localeCompare(a.signedDate));
  const samples = agreements.filter((a) => a.source === 'seed').length;
  const filtered = status !== 'all' || year !== 'all' || inGoal !== 'all' || who.length > 0 || !!q;
  const clear = () => {
    setStatus('all');
    setYear('all');
    setInGoal('all');
    setWho([]);
    setSearch('');
  };

  const exportCSV = () => {
    // Everything on screen in the same order, plus the optional details that are off by default.
    const out = columns.filter((c) => c.visible || c.optional);
    const rows = list.map((a) => out.map((c) => ltaCsvValue(c, a, context)));
    downloadText(`bp-tracker-ltas-${today}.csv`, toCSV([out.map((c) => c.label), ...rows]));
    toast(`Exported ${rows.length} LTA${rows.length === 1 ? '' : 's'}`);
  };

  const removeSamples = () => {
    const gone = store.removeSampleAgreements();
    if (gone.length) toast(`Removed ${gone.length} sample LTAs`, { action: { label: 'Undo', run: () => store.restoreAgreements(gone) } });
  };

  const paceText =
    bandYear > thisYear
      ? 'This year hasn’t started yet.'
      : progress.signed >= goal
        ? `Goal reached${progress.signed > goal ? `, ${progress.signed - goal} over` : ''}.`
        : progress.complete
          ? `Finished ${progress.remaining} short of the goal.`
          : progress.ahead >= 0.5
            ? `Ahead of pace. An even pace would be ${Math.round(progress.pace)} by now.`
            : progress.ahead <= -0.5
              ? `Behind pace. An even pace would be ${Math.round(progress.pace)} by now.`
              : 'On pace for the year.';

  return (
    <div className="page page-ltas">
      <div className="page-head">
        <h1>Long-term agreements</h1>
        <span className="page-meta">LTAs</span>
        <div className="page-actions">
          <Button icon={<IconDownload size={17} />} onClick={exportCSV} disabled={!list.length}>
            Export CSV
          </Button>
          <Button variant="primary" icon={<IconPlus size={17} />} onClick={() => setEditor({ agreement: null })}>
            New LTA
          </Button>
        </div>
      </div>

      <section className="lta-summary" aria-label="LTA summary">
        <div className="lta-goal">
          <div className="lta-goal-head">
            <span className="kpi-label">{bandYear} goal</span>
            <a className="link-btn" href="#/config?section=goals">
              Change goal
            </a>
          </div>
          <div className="lta-goal-value">
            <span className="kpi-value">{progress.signed}</span>
            <span className="lta-goal-of">of {goal} signed</span>
          </div>
          <GoalBar signed={progress.signed} goal={goal} label={`LTAs counted toward the ${bandYear} goal`} />
          <span className="kpi-sub">
            {progress.remaining > 0 && bandYear >= thisYear ? `${progress.remaining} to go. ` : ''}
            {paceText}
            {progress.offGoal > 0 && (
              <>
                {' '}
                <button type="button" className="link-btn" onClick={() => { setYear(String(bandYear)); setInGoal('no'); }}>
                  {progress.offGoal} more not in the goal
                </button>
              </>
            )}
          </span>
        </div>
        {(['active', 'expiring', 'expired'] as const).map((s) => (
          <button key={s} type="button" className={cx('kpi lta-count', `is-${s}`, status === s && 'is-on')} aria-pressed={status === s} onClick={() => setStatus(status === s ? 'all' : s)}>
            <span className="kpi-label">
              <span className="lta-dot" aria-hidden="true" />
              {s === 'active' ? 'Active' : s === 'expiring' ? 'Expiring soon' : 'Expired'}
            </span>
            <span className="kpi-value">{counts[s]}</span>
            <span className="kpi-sub">{s === 'active' ? 'Including LTAs with no end date' : s === 'expiring' ? `Ending within ${windowDays} days` : 'Past their expiration date'}</span>
          </button>
        ))}
      </section>

      <div className="filter-bar">
        <div className="search-box">
          <IconSearch size={17} />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search supplier, part number, person" aria-label="Search LTAs" />
          {search && (
            <button type="button" className="icon-btn icon-btn-sm" onClick={() => setSearch('')} aria-label="Clear search">
              <IconX size={14} />
            </button>
          )}
        </div>
        <Segmented
          size="sm"
          label="Status"
          value={status}
          onChange={setStatus}
          options={[
            { value: 'all', label: 'All' },
            { value: 'active', label: 'Active' },
            { value: 'expiring', label: 'Expiring' },
            { value: 'expired', label: 'Expired' },
          ]}
        />
        <MultiSelect label="Person" options={peopleOptions} value={who} onChange={setWho} searchable />
        <Select size="sm" className="lta-year" label="Year made" minWidth={150} value={year} onChange={setYear} options={[{ value: 'all', label: 'All years' }, ...years.map((y) => ({ value: String(y), label: `Made in ${y}` }))]} />
        <Select
          size="sm"
          className="lta-year"
          label="Goal"
          minWidth={180}
          value={inGoal}
          onChange={setInGoal}
          options={[
            { value: 'all', label: 'All LTAs' },
            { value: 'yes', label: 'Counts toward goal' },
            { value: 'no', label: 'Not in goal' },
          ]}
        />
        {filtered && (
          <button type="button" className="link-btn" onClick={clear}>
            Clear filters
          </button>
        )}
        <span className="filter-spacer" />
        <span className="lta-columns-btn">
          <ColumnsButton tracker={LTA_TRACKER} name="LTA" onResetWidths={widths.reset} />
        </span>
      </div>

      {!agreements.length ? (
        <div className="panel">
          <EmptyState title="No LTAs yet" action={<Button variant="primary" icon={<IconPlus size={16} />} onClick={() => setEditor({ agreement: null })}>New LTA</Button>}>
            Track each long-term agreement here: the supplier, part numbers, who owns it and where the signed agreement is saved.
          </EmptyState>
        </div>
      ) : (
        <>
          {!narrow && <div className="sheet lta-sheet">
            <table ref={table} className="sheet-table lta-table" style={{ width: 44 + visible.reduce((n, c) => n + widths.widthOf(c), 0) }}>
              <colgroup>
                {/* The last column takes any spare room. */}
                {visible.map((c, i) => (
                  <col key={c.key} data-col={c.key} style={i < visible.length - 1 ? { width: widths.widthOf(c) } : undefined} />
                ))}
                <col style={{ width: 44 }} />
              </colgroup>
              <TrackerHead
                tracker={LTA_TRACKER}
                columns={visible}
                table={table}
                sort={sort}
                onSort={setSort}
                canSort={(key) => {
                  const c = visible.find((x) => x.key === key);
                  return !!c && !!ltaColumnSort(c, context);
                }}
                align={(key) => ltaColumnAlign(visible.find((c) => c.key === key)!)}
                widthOf={widths.widthOf}
                onWidth={widths.setWidth}
                trail={<th className="row-actions-col" aria-label="Row actions" />}
              />
              <tbody>
                {list.map((a) => (
                  <LtaRow key={a.id} a={a} columns={visible} L={L} status={statusOf(a)} onOpen={openLta} />
                ))}
              </tbody>
            </table>
            {!list.length && (
              <div className="sheet-empty">
                No LTAs match.{' '}
                <button type="button" className="link-btn" onClick={clear}>
                  Clear filters
                </button>
              </div>
            )}
          </div>}

          {narrow && <ul className="lta-cards" aria-label="LTAs">
            {list.map((a) => (
              <li key={a.id}>
                <button type="button" className={cx('lta-card', `is-${statusOf(a)}`)} onClick={() => setEditor({ agreement: a })}>
                  <span className="lta-card-top">
                    <b>{a.supplier}</b>
                    <LtaStatusPill a={a} size="sm" />
                  </span>
                  <PartList parts={a.partNumbers} />
                  <span className="lta-card-people">
                    <PersonName person={a.owner} size={20} />
                    {a.collaborators.length > 0 && <PeopleStack people={a.collaborators} size={20} />}
                  </span>
                  <span className="muted small">
                    Made {fmtDate(a.signedDate, true)} · {a.expiresDate ? (statusOf(a) === 'expired' ? `Expired ${fmtDate(a.expiresDate, true)}` : statusOf(a) === 'expiring' ? endsIn(a.expiresDate, today) : `Ends ${fmtDate(a.expiresDate, true)}`) : 'No end date'}
                    {!countsTowardGoal(a) && ' · Not in goal'}
                    {a.source === 'seed' && ' · Sample'}
                  </span>
                </button>
                <DeleteButton kind="agreements" id={a.id} name={`${a.supplier} LTA`} className="lta-card-delete" />
                {a.fileRef && (
                  <span className="lta-card-file">
                    <FileRef value={a.fileRef} compact />
                  </span>
                )}
              </li>
            ))}
            {!list.length && (
              <li className="sheet-empty">
                No LTAs match.{' '}
                <button type="button" className="link-btn" onClick={clear}>
                  Clear filters
                </button>
              </li>
            )}
          </ul>}

          <div className="sheet-foot">
            <span>
              {list.length} of {agreements.length} LTAs
            </span>
            <span className="muted lta-foot-right">
              {samples > 0 && (
                <>
                  {samples} are sample records.{' '}
                  <button type="button" className="link-btn" onClick={removeSamples}>
                    Remove samples
                  </button>
                  {' · '}
                </>
              )}
              <a className="link-btn" href="#/analytics?focus=lta" onClick={(e) => { e.preventDefault(); navigate('analytics', { focus: 'lta' }); }}>
                See LTA analytics
              </a>
            </span>
          </div>
        </>
      )}
      <LtaEditor open={!!editor} agreement={editor?.agreement ?? null} onClose={() => setEditor(null)} />
    </div>
  );
}

/** Re-renders only when its own LTA, the columns or its status change. */
const LtaRow = memo(function LtaRow({ a, columns, L, status, onOpen }: { a: Agreement; columns: TrackerColumn[]; L: Lookups; status: LtaStatus; onOpen: (a: Agreement) => void }) {
  return (
    <tr
      className={cx('lta-row', `is-${status}`)}
      tabIndex={0}
      onClick={() => onOpen(a)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(a);
      }}
      aria-label={`${a.supplier} LTA, open to edit`}
    >
      {columns.map((c) => (
        <LtaCell key={c.key} column={c} a={a} L={L} status={status} />
      ))}
      <td className="row-actions-col">
        <DeleteButton kind="agreements" id={a.id} name={`${a.supplier} LTA`} />
      </td>
    </tr>
  );
});
