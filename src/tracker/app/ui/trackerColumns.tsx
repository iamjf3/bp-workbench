import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { EMPTY_LAYOUT, isStandardLayout, LTA_TRACKER, moveColumn, placeColumn, resolveColumns, setColumnLabel, setColumnVisible, trackerSpecs, type TrackerColumn } from '../domain/columns';
import type { ColumnLayout, CustomColumn } from '../domain/types';
import { useLookups } from '../state/hooks';
import { store, useData } from '../state/store';
import { toast } from '../state/ui';
import { CustomColumnModal, removeColumn, typeLabel } from './CustomColumns';
import { IconArrowLeft, IconArrowRight, IconCheck, IconChevronDown, IconColumns, IconEdit, IconEyeOff, IconPlus, IconTrash, IconUndo } from './icons';
import { Button, CommitInput, IconButton, Popover, Portal, cx, usePopover } from './primitives';

/**
 * Column editing shared by every tracker (each proposal type and the Price Agreements page): the heading row
 * with its menu, drag to reorder and resizing, the Columns menu, and the list in Configuration.
 * Names, order and visibility are shared with everyone; widths stay in this browser.
 */

/** A tracker's columns with the team's changes applied. */
export function useTrackerColumns(tracker: string) {
  const category = useLookups().catById.get(tracker);
  const custom = useData((d) => d.settings.customColumns);
  const ltaLayout = useData((d) => d.settings.ltaColumns);
  const layout = (tracker === LTA_TRACKER ? ltaLayout : category?.columns) ?? EMPTY_LAYOUT;
  return useMemo(() => {
    const columns = resolveColumns(trackerSpecs(tracker, category, custom), layout);
    return { columns, visible: columns.filter((c) => c.visible), layout };
  }, [tracker, category, custom, layout]);
}

function changeLayout(tracker: string, next: ColumnLayout, message?: string) {
  const before = store.columnLayout(tracker);
  if (next === before) return;
  store.setColumnLayout(tracker, next);
  if (message) toast(message, { action: { label: 'Undo', run: () => store.revertColumnLayout(tracker, before, next) } });
}

/** False when the name can't be used. */
function renameColumn(tracker: string, col: TrackerColumn, name: string): boolean {
  if (col.custom) {
    if (store.customColumns.some((c) => c.id !== col.custom!.id && c.name.toLowerCase() === name.toLowerCase())) {
      toast('Another custom column already uses that name.', { tone: 'error' });
      return false;
    }
    if (name) store.updateCustomColumn(col.custom.id, { name });
  } else changeLayout(tracker, setColumnLabel(store.columnLayout(tracker), col, name));
  return true;
}

const hideColumn = (tracker: string, col: TrackerColumn) => changeLayout(tracker, setColumnVisible(store.columnLayout(tracker), col, false), `“${col.label}” hidden`);

/* ───────────── Widths (this browser only) ───────────── */

const WIDTH_KEY = 'bp-tracker:table:';

function loadWidths(tracker: string): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(WIDTH_KEY + tracker) ?? 'null') as { widths?: Record<string, number> } | null;
    return raw?.widths ?? {};
  } catch {
    return {};
  }
}

export function useColumnWidths(tracker: string, standard: (col: TrackerColumn) => number) {
  const [widths, setWidths] = useState(() => loadWidths(tracker));
  const save = useCallback(
    (next: Record<string, number>) => {
      setWidths(next);
      try {
        localStorage.setItem(WIDTH_KEY + tracker, JSON.stringify({ widths: next }));
      } catch {
        /* storage unavailable: the width lasts until the page reloads */
      }
    },
    [tracker],
  );
  return {
    widthOf: (col: TrackerColumn) => widths[col.key] ?? standard(col),
    setWidth: (key: string, width: number | null) => {
      const next = { ...widths };
      if (width == null) delete next[key];
      else next[key] = width;
      save(next);
    },
    reset: () => save({}),
    changed: Object.keys(widths).length > 0,
  };
}

/* ───────────── Heading row ───────────── */

export interface HeadSort {
  key: string;
  dir: 1 | -1;
}

type Drop = { key: string; side: 'before' | 'after' };

/** Column headings: click to sort, drag to reorder, drag the edge to resize, and a menu for the rest. */
export function TrackerHead({
  tracker,
  columns,
  table,
  sort,
  onSort,
  canSort,
  align,
  widthOf,
  onWidth,
  lead,
  trail,
}: {
  tracker: string;
  /** Visible columns, in order. */
  columns: TrackerColumn[];
  table: RefObject<HTMLTableElement | null>;
  sort: HeadSort | null;
  onSort: (s: HeadSort | null) => void;
  canSort: (key: string) => boolean;
  align?: (key: string) => 'right' | 'center' | undefined;
  widthOf: (col: TrackerColumn) => number;
  onWidth: (key: string, width: number | null) => void;
  /** Heading cell before the first column (row selection). */
  lead?: ReactNode;
  /** A last header cell after the columns, such as the row actions. */
  trail?: ReactNode;
}) {
  const row = useRef<HTMLTableRowElement>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ col: TrackerColumn; drop: Drop | null } | null>(null);
  const [menu, setMenu] = useState<{ key: string; anchor: HTMLElement } | null>(null);
  const [modal, setModal] = useState<{ column: CustomColumn | null; after?: string } | null>(null);
  const justDragged = useRef(false);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const closeMenu = useCallback(() => setMenu(null), []);
  const menuCol = menu ? columns.find((c) => c.key === menu.key) : undefined;

  const startDrag = (e: React.PointerEvent, col: TrackerColumn) => {
    // Touch keeps scrolling the table sideways; the menu has Move left and Move right.
    if (col.fixed || e.button !== 0 || e.pointerType !== 'mouse') return;
    const x0 = e.clientX;
    const sheet = table.current?.parentElement;
    let active = false;
    let drop: Drop | null = null;
    let at = { clientX: x0, clientY: e.clientY };
    let frame = 0;
    // Keeps scrolling while the pointer rests near an edge, at the same speed on any mouse.
    const scroll = () => {
      frame = requestAnimationFrame(scroll);
      if (!sheet) return;
      const box = sheet.getBoundingClientRect();
      const step = at.clientX > box.right - 48 ? 14 : at.clientX < box.left + 48 ? -14 : 0;
      if (!step) return;
      const was = sheet.scrollLeft;
      sheet.scrollLeft += step;
      if (sheet.scrollLeft !== was) aim(at);
    };
    const move = (ev: PointerEvent) => {
      at = { clientX: ev.clientX, clientY: ev.clientY };
      if (!active) {
        if (Math.abs(ev.clientX - x0) < 6) return;
        active = true;
        document.body.classList.add('is-col-moving');
        setDrag({ col, drop: null });
        frame = requestAnimationFrame(scroll);
      }
      if (ghost.current) ghost.current.style.transform = `translate(${ev.clientX + 12}px, ${ev.clientY + 14}px)`;
      aim(at);
    };
    const aim = (ev: { clientX: number }) => {
      const cells = [...(row.current?.querySelectorAll<HTMLElement>('th[data-col]') ?? [])];
      const boxes = cells.map((el) => ({ key: el.dataset.col!, fixed: el.dataset.fixed === 'true', box: el.getBoundingClientRect() }));
      const pinned = boxes.filter((b) => b.fixed).at(-1);
      const over = pinned && ev.clientX < pinned.box.right ? pinned : (boxes.find((b) => !b.fixed && ev.clientX < b.box.right) ?? boxes.at(-1));
      const next: Drop | null = over ? { key: over.key, side: over.fixed || ev.clientX > over.box.left + over.box.width / 2 ? 'after' : 'before' } : null;
      const here = next && next.key === col.key ? null : next;
      if (here?.key !== drop?.key || here?.side !== drop?.side) {
        drop = here;
        setDrag({ col, drop });
      }
    };
    const end = (apply: boolean) => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key, true);
      document.body.classList.remove('is-col-moving');
      stop.current = null;
      if (!active) return;
      setDrag(null);
      // The click that follows a drag must not sort the column.
      justDragged.current = true;
      setTimeout(() => (justDragged.current = false), 0);
      if (apply && drop) {
        const layout = store.columnLayout(tracker);
        changeLayout(tracker, placeColumn(layout, currentColumns(tracker), col.key, drop.key, drop.side));
      }
    };
    const up = () => end(true);
    const cancel = () => end(false);
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.stopPropagation();
      end(false);
    };
    stop.current = cancel;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key, true);
  };

  /** Resizes the column directly while dragging, and saves once at the end, so rows never re-render. */
  const startResize = (e: React.PointerEvent, col: TrackerColumn) => {
    e.preventDefault();
    e.stopPropagation();
    const el = table.current;
    const colEl = el?.querySelector<HTMLElement>(`col[data-col="${CSS.escape(col.key)}"]`);
    if (!el || !colEl) return;
    const x0 = e.clientX;
    const start = widthOf(col);
    const tableWidth = parseFloat(el.style.width) || el.offsetWidth;
    let width = start;
    const move = (ev: PointerEvent) => {
      width = Math.max(72, Math.round(start + ev.clientX - x0));
      // A column without a width of its own fills the table, so only the table changes.
      if (colEl.style.width) colEl.style.width = `${width}px`;
      el.style.width = `${tableWidth + width - start}px`;
    };
    const end = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      document.body.classList.remove('is-resizing');
      stop.current = null;
      if (width !== start) onWidth(col.key, width);
    };
    stop.current = end;
    document.body.classList.add('is-resizing');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };

  return (
    <thead>
      <tr ref={row}>
        {lead}
        {columns.map((c) => {
          const dir = sort?.key === c.key ? sort.dir : 0;
          const sortable = canSort(c.key);
          const a = align?.(c.key);
          const drop = drag?.drop?.key === c.key ? drag.drop.side : null;
          return (
            <th
              key={c.key}
              data-col={c.key}
              data-fixed={c.fixed || undefined}
              className={cx(c.fixed && 'sticky-col bp-col', a && `al-${a}`, drag?.col.key === c.key && 'is-moving', drop && `drop-${drop}`, menu?.key === c.key && 'has-menu')}
              aria-sort={dir === 1 ? 'ascending' : dir === -1 ? 'descending' : 'none'}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu({ key: c.key, anchor: e.currentTarget });
              }}
            >
              <button
                type="button"
                className={cx('th-btn', !sortable && 'is-plain')}
                onPointerDown={(e) => startDrag(e, c)}
                onClick={() => {
                  if (justDragged.current || !sortable) return;
                  onSort(!dir ? { key: c.key, dir: 1 } : dir === 1 ? { key: c.key, dir: -1 } : null);
                }}
              >
                <span>{c.label}</span>
                {sortable && <span className={cx('sort-ind', dir !== 0 && 'is-on')}>{dir === -1 ? '↓' : '↑'}</span>}
              </button>
              <button
                type="button"
                className="th-menu"
                aria-label={`${c.label} column options`}
                aria-haspopup="dialog"
                aria-expanded={menu?.key === c.key}
                onClick={(e) => setMenu(menu?.key === c.key ? null : { key: c.key, anchor: e.currentTarget.closest('th')! })}
              >
                <IconChevronDown size={15} />
              </button>
              <span className="col-resize" onPointerDown={(e) => startResize(e, c)} onDoubleClick={() => onWidth(c.key, null)} role="separator" aria-orientation="vertical" aria-label={`Resize ${c.label}`} />
            </th>
          );
        })}
        {trail}
      </tr>
      {drag && (
        <Portal>
          <div ref={ghost} className="col-ghost" aria-hidden="true">
            {drag.col.label}
          </div>
        </Portal>
      )}
      <Popover anchor={menu?.anchor ?? null} open={!!menuCol} onClose={closeMenu} width={268}>
        {menuCol && (
          <ColumnMenu
            tracker={tracker}
            col={menuCol}
            sortable={canSort(menuCol.key)}
            onSort={onSort}
            onClose={closeMenu}
            onEdit={(column) => setModal({ column })}
            onInsert={() => setModal({ column: null, after: menuCol.key })}
          />
        )}
      </Popover>
      <CustomColumnModal open={!!modal} column={modal?.column} after={modal?.after} tracker={tracker} onClose={() => setModal(null)} />
    </thead>
  );
}

/** Latest columns straight from the store, for actions that finish after a drag. */
function currentColumns(tracker: string): TrackerColumn[] {
  const d = store.data;
  return resolveColumns(trackerSpecs(tracker, d.categories.find((c) => c.id === tracker), d.settings.customColumns), store.columnLayout(tracker));
}

function ColumnMenu({ tracker, col, sortable, onSort, onClose, onEdit, onInsert }: { tracker: string; col: TrackerColumn; sortable: boolean; onSort: (s: HeadSort) => void; onClose: () => void; onEdit: (c: CustomColumn) => void; onInsert: () => void }) {
  const { columns, layout } = useTrackerColumns(tracker);
  const movable = columns.filter((c) => c.visible && !c.fixed);
  const at = movable.findIndex((c) => c.key === col.key);
  const run = (fn: () => void) => () => {
    onClose();
    fn();
  };
  return (
    <div className="col-menu">
      <label className="col-menu-name">
        <span className="field-label">Column name</span>
        <CommitInput value={col.label} label="Column name" maxLength={60} allowEmpty={!col.custom} placeholder={col.standardLabel} onCommit={(v) => renameColumn(tracker, col, v)} onEnter={onClose} />
      </label>
      <SameNameElsewhere tracker={tracker} col={col} />
      <div className="menu">
        {sortable && (
          <>
            <button type="button" className="menu-item" onClick={run(() => onSort({ key: col.key, dir: 1 }))}>
              <span className="menu-glyph">↑</span> Sort ascending
            </button>
            <button type="button" className="menu-item" onClick={run(() => onSort({ key: col.key, dir: -1 }))}>
              <span className="menu-glyph">↓</span> Sort descending
            </button>
            <hr className="menu-sep" />
          </>
        )}
        {!col.fixed && (
          <>
            <button type="button" className="menu-item" disabled={at <= 0} onClick={run(() => changeLayout(tracker, moveColumn(layout, columns, col.key, -1)))}>
              <IconArrowLeft size={16} /> Move left
            </button>
            <button type="button" className="menu-item" disabled={at < 0 || at >= movable.length - 1} onClick={run(() => changeLayout(tracker, moveColumn(layout, columns, col.key, 1)))}>
              <IconArrowRight size={16} /> Move right
            </button>
          </>
        )}
        <button type="button" className="menu-item" onClick={run(onInsert)}>
          <IconPlus size={16} /> Add column after this
        </button>
        {col.custom && (
          <button type="button" className="menu-item" onClick={run(() => onEdit(col.custom!))}>
            <IconEdit size={16} /> Edit type and trackers
          </button>
        )}
        {!col.fixed && (
          <button type="button" className="menu-item" onClick={run(() => hideColumn(tracker, col))}>
            <IconEyeOff size={16} /> Hide column
          </button>
        )}
        {col.custom && (
          <button type="button" className="menu-item danger" onClick={run(() => removeColumn(col.custom!))}>
            <IconTrash size={16} /> Remove column
          </button>
        )}
      </div>
      <p className="col-menu-note">Column changes show for everyone.</p>
    </div>
  );
}

/** After renaming a standard column on one proposal tracker, offer the same name on the others. */
function SameNameElsewhere({ tracker, col }: { tracker: string; col: TrackerColumn }) {
  const L = useLookups();
  if (col.custom || tracker === LTA_TRACKER) return null;
  const others = L.activeCategories.filter((c) => {
    if (c.id === tracker) return false;
    const same = trackerSpecs(c.id, c, []).find((s) => s.key === col.key);
    return same && (c.columns?.labels[col.key] ?? same.label) !== col.label;
  });
  if (!others.length) return null;
  return (
    <button type="button" className="link-btn col-menu-same" onClick={() => others.forEach((c) => store.setColumnLayout(c.id, setColumnLabel(store.columnLayout(c.id), col, col.label)))}>
      Use this name on the other {others.length} tracker{others.length === 1 ? '' : 's'}
    </button>
  );
}

/* ───────────── Column list (Columns menu and Configuration) ───────────── */

export function ColumnList({ tracker, onEdit }: { tracker: string; onEdit: (c: CustomColumn) => void }) {
  const { columns, layout } = useTrackerColumns(tracker);
  const movable = columns.filter((c) => !c.fixed);
  return (
    <ul className="col-list">
      {columns.map((c) => {
        const i = movable.indexOf(c);
        const renamed = !c.custom && c.label !== c.standardLabel;
        return (
          <li key={c.key} className={cx('col-item', !c.visible && 'is-off')}>
            <button
              type="button"
              className="col-show"
              role="checkbox"
              aria-checked={c.visible}
              disabled={c.fixed}
              aria-label={`Show ${c.label}`}
              data-tip={c.fixed ? 'Always shown' : c.visible ? 'Hide column' : 'Show column'}
              onClick={() => changeLayout(tracker, setColumnVisible(layout, c, !c.visible))}
            >
              <span className="check-box">{c.visible && <IconCheck size={13} />}</span>
            </button>
            <CommitInput className="input-sm col-item-name" value={c.label} label={`Name of ${c.standardLabel}`} maxLength={60} allowEmpty={!c.custom} placeholder={c.standardLabel} onCommit={(v) => renameColumn(tracker, c, v)} />
            <span className="col-item-tools">
              {c.custom ? (
                <>
                  <span className="opt-type">{typeLabel(c.custom.type)}</span>
                  <IconButton className="icon-btn-sm" label={`Edit ${c.label}`} onClick={() => onEdit(c.custom!)}>
                    <IconEdit size={15} />
                  </IconButton>
                  <IconButton className="icon-btn-sm" label={`Remove ${c.label}`} onClick={() => removeColumn(c.custom!)}>
                    <IconTrash size={15} />
                  </IconButton>
                </>
              ) : (
                renamed && (
                  <IconButton className="icon-btn-sm" label={`Back to “${c.standardLabel}”`} onClick={() => renameColumn(tracker, c, '')}>
                    <IconUndo size={15} />
                  </IconButton>
                )
              )}
            </span>
            <span className="order-btns">
              <button type="button" className="icon-btn icon-btn-sm" disabled={i <= 0} aria-label={`Move ${c.label} earlier`} onClick={() => changeLayout(tracker, moveColumn(layout, columns, c.key, -1, false))}>
                ↑
              </button>
              <button type="button" className="icon-btn icon-btn-sm" disabled={i < 0 || i === movable.length - 1} aria-label={`Move ${c.label} later`} onClick={() => changeLayout(tracker, moveColumn(layout, columns, c.key, 1, false))}>
                ↓
              </button>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** "Columns" button above a tracker. */
export function ColumnsButton({ tracker, name, onResetWidths, children }: { tracker: string; name: string; onResetWidths: () => void; children?: ReactNode }) {
  const pop = usePopover();
  const { layout } = useTrackerColumns(tracker);
  const [modal, setModal] = useState<{ column: CustomColumn | null } | null>(null);
  const open = (column: CustomColumn | null) => {
    pop.close();
    setModal({ column });
  };
  return (
    <>
      <Button size="sm" icon={<IconColumns size={16} />} onClick={pop.toggle} aria-expanded={pop.open}>
        Columns
      </Button>
      <Popover anchor={pop.anchor} open={pop.open} onClose={pop.close} align="end" width={400}>
        {children}
        <div className="cols-section-label">
          <span>{name} columns</span>
          <span className="opt-hint">Shared with everyone</span>
        </div>
        <ColumnList tracker={tracker} onEdit={open} />
        <Button size="sm" className="cols-add" icon={<IconPlus size={15} />} onClick={() => open(null)}>
          Add column
        </Button>
        <div className="pop-foot pop-foot-split">
          <button type="button" className="link-btn" onClick={onResetWidths}>
            Reset my widths
          </button>
          <button type="button" className="link-btn" disabled={isStandardLayout(layout)} onClick={() => resetLayout(tracker, name)}>
            Reset to standard
          </button>
        </div>
      </Popover>
      <CustomColumnModal open={!!modal} column={modal?.column} tracker={tracker} onClose={() => setModal(null)} />
    </>
  );
}

export function resetLayout(tracker: string, name: string) {
  changeLayout(tracker, EMPTY_LAYOUT, `${name} columns are back to standard`);
}
