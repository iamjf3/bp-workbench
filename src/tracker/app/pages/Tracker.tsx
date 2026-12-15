import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Row } from '../domain/analytics';
import { searchCustom, type TrackerColumn } from '../domain/columns';
import { downloadText, toCSV } from '../domain/csv';
import { todayISO } from '../domain/dates';
import type { CategoryId, RefreshMode, TierCode } from '../domain/types';
import { useLookups, type Lookups } from '../state/hooks';
import { store, useCurrentRows, useData } from '../state/store';
import { setUI, toast, useUI } from '../state/ui';
import { undoable } from '../ui/actions';
import { askDelete, DeleteButton } from '../ui/DeleteDialog';
import { IconDownload, IconPlus, IconSearch, IconTrash, IconUpload, IconX } from '../ui/icons';

/** The last column, with each row's delete button. */
const ACTIONS_WIDTH = 44;
import { ImportWizard } from '../ui/ImportWizard';
import { SlideIndicator, useSlideIndicator } from '../ui/slide';
import { Avatar, Button, Checkbox, MultiSelect, Popover, Segmented, cx, usePopover } from '../ui/primitives';
import { ColumnsButton, TrackerHead, useColumnWidths, useTrackerColumns, type HeadSort } from '../ui/trackerColumns';
import { columnAlign, columnSort, columnWidth, compareSort } from './tracker/columnView';
import { Cell, csvValue } from './tracker/cells';

export function Tracker() {
  const L = useLookups();
  const route = useUI((s) => s.route);
  const rows = useCurrentRows();
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of rows) if (r.p.status === 'active') m.set(r.p.category, (m.get(r.p.category) ?? 0) + 1);
    return m;
  }, [rows]);
  const routed = L.catById.get(route.path[1] ?? '');
  // Archived types keep a tab while they still have active work, or while one is open from a link.
  const tabs = L.categories.filter((c) => !c.archived || counts.has(c.id) || c.id === routed?.id);
  const cat = routed ?? tabs[0] ?? L.categories[0];
  const tabSlide = useSlideIndicator<HTMLElement>(cat.id);
  const [importOpen, setImportOpen] = useState(false);
  const exportRef = useRef<(() => void) | null>(null);
  return (
    <div className="page page-tracker">
      <div className="page-head">
        <h1>Proposal Tracker</h1>
      </div>
      <div className="tabs-row">
        <nav ref={tabSlide.ref} className="subtabs" aria-label="Proposal categories">
          <SlideIndicator box={tabSlide.box} animate={tabSlide.animate} variant="underline" className="tab-underline" style={{ background: cat.color }} />
          {tabs.map((c) => (
            <a key={c.id} href={`#/tracker/${c.id}`} className={cx('subtab', c.id === cat.id && 'is-active')} data-active={c.id === cat.id} style={{ ['--cat' as string]: c.color }} aria-current={c.id === cat.id ? 'page' : undefined}>
              <span className="cat-swatch" />
              {c.name}
              <span className="subtab-count">{counts.get(c.id) ?? 0} active</span>
            </a>
          ))}
        </nav>
        <div className="tabs-row-actions">
          <Button size="sm" icon={<IconUpload size={16} />} onClick={() => setImportOpen(true)}>
            Import
          </Button>
          <Button size="sm" icon={<IconDownload size={16} />} onClick={() => exportRef.current?.()}>
            Export CSV
          </Button>
          {cat.archived ? (
            <span className="muted small">
              This type is archived. <a className="link-btn" href="#/config?section=categories">Manage types</a>
            </span>
          ) : (
            <Button size="sm" variant="primary" icon={<IconPlus size={16} />} onClick={() => setUI({ newProposal: { category: cat.id } })}>
              Add {cat.name}
            </Button>
          )}
        </div>
      </div>
      <div className="tracker-body" key={cat.id}>
        <TrackerTable category={cat.id} exportRef={exportRef} />
      </div>
      <ImportWizard open={importOpen} onClose={() => setImportOpen(false)} defaultCategory={cat.id} />
    </div>
  );
}

function TrackerTable({ category, exportRef }: { category: CategoryId; exportRef: React.MutableRefObject<(() => void) | null> }) {
  const L = useLookups();
  const rows = useCurrentRows();
  const density = useData((d) => d.settings.density);
  const cat = L.catById.get(category)!;
  const { visible } = useTrackerColumns(category);
  const widths = useColumnWidths(category, columnWidth);
  const table = useRef<HTMLTableElement>(null);
  const [status, setStatus] = useState<'all' | 'active' | 'completed'>('all');
  const [search, setSearch] = useState('');
  const [emps, setEmps] = useState<string[]>([]);
  const [tiers, setTiers] = useState<(TierCode | 'none' | 'na')[]>([]);
  const [refresh, setRefresh] = useState<RefreshMode>('all');
  const [sort, setSort] = useState<HeadSort | null>({ key: 'kickoff', dir: -1 });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  /** Cell being edited, as [proposal id, column key]. */
  const [editing, setEditing] = useState<readonly [string, string] | null>(null);

  const sortCol = sort ? visible.find((c) => c.key === sort.key) : undefined;
  const sortable = useCallback((key: string) => {
    const c = visible.find((x) => x.key === key);
    return !!c && !!columnSort(c, L);
  }, [visible, L]);

  const customCols = useData((d) => d.settings.customColumns);
  const list = useMemo(() => {
    const s = search.trim().toLowerCase();
    let out = rows.filter((r) => r.p.category === category);
    if (status !== 'all') out = out.filter((r) => r.p.status === status);
    if (emps.length) out = out.filter((r) => emps.includes(r.p.assigneeId));
    if (tiers.length) out = out.filter((r) => tiers.includes(r.complexity.notTracked ? 'na' : r.complexity.tier ?? 'none'));
    if (refresh === 'original') out = out.filter((r) => !r.p.isRefresh);
    if (refresh === 'refresh') out = out.filter((r) => r.p.isRefresh);
    if (s) out = out.filter((r) => r.p.bpNumber.toLowerCase().includes(s) || r.p.partNumber.toLowerCase().includes(s) || r.p.notes.some((n) => n.text.toLowerCase().includes(s)) || searchCustom(r.p.custom, customCols, s));
    const value = sort && sortCol && columnSort(sortCol, L);
    if (value) {
      const keyed = out.map((r) => ({ r, v: value(r) }));
      out = keyed.sort((a, b) => compareSort(a.v, b.v, sort.dir)).map((x) => x.r);
    }
    return out;
  }, [rows, category, status, emps, tiers, refresh, search, sort, sortCol, L, customCols]);

  // Clear selection of rows no longer visible.
  useEffect(() => {
    setSelected((s) => {
      const ids = new Set(list.map((r) => r.p.id));
      const next = new Set([...s].filter((id) => ids.has(id)));
      return next.size === s.size ? s : next;
    });
  }, [list]);

  const exportCSV = (only?: Set<string>) => {
    const data = only ? list.filter((r) => only.has(r.p.id)) : list;
    const out = [visible.map((c) => c.label), ...data.map((r) => visible.map((c) => csvValue(c, r, L)))];
    downloadText(`bp-tracker-${cat.name.toLowerCase().replace(/\s+/g, '-')}-${todayISO()}.csv`, toCSV(out));
    toast(`Exported ${data.length} row${data.length === 1 ? '' : 's'}`);
  };

  exportRef.current = () => exportCSV();

  const select = useCallback((id: string, on: boolean) => {
    setSelected((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  }, []);

  const total = useMemo(() => rows.reduce((n, r) => n + Number(r.p.category === category), 0), [rows, category]);
  const allSel = list.length > 0 && list.every((r) => selected.has(r.p.id));
  const someSel = selected.size > 0;
  const totalWidth = 44 + ACTIONS_WIDTH + visible.reduce((s, c) => s + widths.widthOf(c), 0);

  return (
    <>
      <div className="filter-bar">
        <div className="search-box">
          <IconSearch size={17} />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={`Search ${cat.name}`} aria-label={`Search ${cat.name}`} />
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
            { value: 'completed', label: 'Completed' },
          ]}
        />
        <MultiSelect label="Assigned" options={L.employees.map((e) => ({ value: e.id, label: e.displayName, color: e.color }))} value={emps} onChange={setEmps} />
        <MultiSelect label="Tier" options={[...L.config.tiers.map((t) => ({ value: t.code as TierCode | 'none' | 'na', label: `${t.code} ${t.label}`, color: t.color })), { value: 'none' as const, label: 'Unscored' }, { value: 'na' as const, label: 'N/A (not tracked)' }]} value={tiers} onChange={setTiers} />
        <Segmented size="sm" label="Refresh filter" value={refresh} onChange={setRefresh} options={[{ value: 'all', label: 'All' }, { value: 'original', label: 'Originals' }, { value: 'refresh', label: 'Refreshes' }]} />
        <span className="filter-spacer" />
        <ColumnsButton tracker={category} name={cat.name} onResetWidths={widths.reset}>
          <div className="pop-section">
            <span className="field-label">Row density</span>
            <Segmented size="sm" label="Row density" value={density} onChange={(v) => store.updateSettings({ density: v })} options={[{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }]} />
          </div>
        </ColumnsButton>
      </div>

      {someSel && <BulkBar ids={[...selected]} onClear={() => setSelected(new Set())} onExport={() => exportCSV(selected)} />}

      <div className={cx('sheet', density === 'compact' && 'is-compact')}>
        <table ref={table} className="sheet-table" style={{ width: totalWidth }}>
          <colgroup>
            <col style={{ width: 44 }} />
            {visible.map((c) => (
              <col key={c.key} data-col={c.key} style={{ width: widths.widthOf(c) }} />
            ))}
            <col style={{ width: ACTIONS_WIDTH }} />
          </colgroup>
          <TrackerHead
            tracker={category}
            columns={visible}
            table={table}
            sort={sort}
            onSort={setSort}
            canSort={sortable}
            align={(key) => columnAlign(visible.find((c) => c.key === key)!)}
            widthOf={widths.widthOf}
            onWidth={widths.setWidth}
            lead={
              <th className="sticky-col sel-col">
                <Checkbox checked={allSel} indeterminate={someSel && !allSel} onChange={(v) => setSelected(v ? new Set(list.map((r) => r.p.id)) : new Set())} label="Select all rows" />
              </th>
            }
            trail={<th className="row-actions-col" aria-label="Row actions" />}
          />
          <tbody>
            {list.map((r) => (
              <TrackerRow key={r.p.id} row={r} columns={visible} L={L} selected={selected.has(r.p.id)} editing={editing?.[0] === r.p.id ? editing[1] : null} onSelect={select} onEdit={setEditing} />
            ))}
          </tbody>
        </table>
        {!list.length && (
          <div className="sheet-empty">
            {total ? `No ${cat.name} proposals match.` : `No ${cat.name} proposals yet.`}{' '}
            {total > 0 && (
              <button type="button" className="link-btn" onClick={() => { setSearch(''); setEmps([]); setTiers([]); setStatus('all'); setRefresh('all'); }}>
                Clear filters
              </button>
            )}
          </div>
        )}
      </div>
      <div className="sheet-foot">
        <span>
          {list.length} of {total} {cat.name} proposals
        </span>
        <span className="muted">Click a cell to edit · changes save automatically · ⌘Z to undo</span>
      </div>
    </>
  );
}

/** Re-renders only when its own proposal, selection or edited cell changes, so large tables stay quick. */
const TrackerRow = memo(function TrackerRow({
  row,
  columns,
  L,
  selected,
  editing,
  onSelect,
  onEdit,
}: {
  row: Row;
  columns: TrackerColumn[];
  L: Lookups;
  selected: boolean;
  /** Key of the column being edited in this row. */
  editing: string | null;
  onSelect: (id: string, on: boolean) => void;
  onEdit: (cell: readonly [string, string] | null) => void;
}) {
  const { p } = row;
  return (
    <tr className={cx(selected && 'is-selected', p.status === 'completed' && 'is-completed', row.overdue && 'is-overdue')}>
      <td className="sticky-col sel-col">
        <Checkbox checked={selected} onChange={(v) => onSelect(p.id, v)} label={`Select ${p.bpNumber}`} />
      </td>
      {columns.map((c) => (
        <Cell key={c.key} column={c} row={row} L={L} editing={editing === c.key} setEditing={(on) => onEdit(on ? [p.id, c.key] : null)} />
      ))}
      <td className="row-actions-col">
        <DeleteButton kind="items" id={p.id} name={p.bpNumber} />
      </td>
    </tr>
  );
});

function BulkBar({ ids, onClear, onExport }: { ids: string[]; onClear: () => void; onExport: () => void }) {
  const L = useLookups();
  const assign = usePopover();
  const tag = usePopover();
  const activeIds = ids.filter((id) => store.get(id)?.status === 'active');
  return (
    <div className="bulk-bar" role="toolbar" aria-label="Bulk actions">
      <b>{ids.length} selected</b>
      <Button size="sm" onClick={assign.toggle}>
        Reassign…
      </Button>
      <Popover anchor={assign.anchor} open={assign.open} onClose={assign.close} width={220}>
        <div className="menu">
          {L.activeEmployees.map((e) => (
            <button key={e.id} type="button" className="menu-item" onClick={() => { assign.close(); store.bulkUpdate(ids, () => ({ assigneeId: e.id }), `Reassign ${ids.length} proposals`); undoable(`${ids.length} proposals reassigned to ${e.displayName}`); }}>
              <Avatar employee={e} size={22} /> {e.displayName}
            </button>
          ))}
        </div>
      </Popover>
      <Button size="sm" onClick={tag.toggle}>
        Add tag…
      </Button>
      <Popover anchor={tag.anchor} open={tag.open} onClose={tag.close} width={240}>
        <div className="option-list">
          {L.activeTags.map((t) => (
            <button key={t.id} type="button" className="option" onClick={() => { tag.close(); store.bulkUpdate(ids, (p) => ({ tagIds: p.tagIds.includes(t.id) ? p.tagIds : [...p.tagIds, t.id] }), `Tag ${ids.length} proposals`); undoable(`Added ${t.name} to ${ids.length} proposals`); }}>
              <span className="opt-swatch" style={{ background: t.color }} />
              <span className="opt-label">{t.name}</span>
            </button>
          ))}
        </div>
      </Popover>
      <Button
        size="sm"
        disabled={!activeIds.length}
        onClick={() => {
          const n = store.completeProposals(activeIds);
          toast(`${n} proposal${n === 1 ? '' : 's'} completed`, { tone: 'success', action: { label: 'Undo', run: store.undoLatest() } });
        }}
      >
        Mark complete{activeIds.length ? ` (${activeIds.length})` : ''}
      </Button>
      <Button size="sm" icon={<IconDownload size={15} />} onClick={onExport}>
        Export selected
      </Button>
      <Button size="sm" variant="danger" icon={<IconTrash size={15} />} onClick={() => askDelete('items', ids)}>
        Delete…
      </Button>
      <button type="button" className="link-btn" onClick={onClear}>
        Clear selection
      </button>
    </div>
  );
}

