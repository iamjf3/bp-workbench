import { useEffect, useMemo, useState } from 'react';
import { columnsFor, customKey, LTA_TRACKER, placeColumn, resolveColumns, trackerSpecs } from '../domain/columns';
import { fmtDate, isValidISO } from '../domain/dates';
import type { CustomColumn, CustomColumnType, CustomValue } from '../domain/types';
import { useLookups } from '../state/hooks';
import { store, useData } from '../state/store';
import { toast } from '../state/ui';
import { IconCheck, IconPlus, IconTrash, IconX } from './icons';
import { Button, Checkbox, Field, Modal, Segmented, Select, cx } from './primitives';

export const COLUMN_TYPES: { value: CustomColumnType; label: string; hint: string }[] = [
  { value: 'text', label: 'Text', hint: 'Free text' },
  { value: 'number', label: 'Number', hint: 'Whole or decimal numbers' },
  { value: 'date', label: 'Date', hint: 'A calendar date' },
  { value: 'select', label: 'Dropdown', hint: 'Pick one from a list' },
  { value: 'checkbox', label: 'Checkbox', hint: 'Yes or no' },
];

export const typeLabel = (t: CustomColumnType) => COLUMN_TYPES.find((x) => x.value === t)?.label ?? t;

export { columnsFor };

/** Value to sort a custom column by; null for blanks. */
export function customSortValue(c: CustomColumn, v: CustomValue | undefined): string | number | null {
  if (v == null || v === '') return null;
  if (c.type === 'checkbox') return v ? 1 : 0;
  if (c.type === 'number') return Number(v);
  if (c.type === 'select') return c.options.indexOf(String(v)) + 1 || 9999;
  return String(v).toLowerCase();
}

/** Plain value of a custom column for a CSV export: numbers and ISO dates stay as they are. */
export function customCsvValue(c: CustomColumn, v: CustomValue | undefined): string | number {
  if (c.type === 'number' && typeof v === 'number') return v;
  return c.type === 'date' ? String(v ?? '') : formatCustom(c, v ?? null);
}

/** How many records (proposals and LTAs) hold a value for each column. */
export function useColumnUsage() {
  const proposals = useData((d) => d.proposals);
  const agreements = useData((d) => d.agreements);
  return useMemo(() => {
    const m = new Map<string, number>();
    for (const list of [proposals, agreements]) for (const x of list) for (const [k, v] of Object.entries(x.custom ?? {})) if (v != null && v !== '') m.set(k, (m.get(k) ?? 0) + 1);
    return m;
  }, [proposals, agreements]);
}

export function formatCustom(col: CustomColumn, v: CustomValue | undefined): string {
  if (v == null || v === '') return '';
  if (col.type === 'checkbox') return v ? 'Yes' : 'No';
  if (col.type === 'date') return fmtDate(String(v), true);
  return String(v);
}

/** Remove a column for everyone, with Undo. */
export function removeColumn(col: CustomColumn) {
  const res = store.removeCustomColumn(col.id);
  if (!res) return;
  toast(`“${col.name}” column removed`, { action: { label: 'Undo', run: () => store.restoreCustomColumn(res.column, res.index) } });
}

/** Put a new column right after another one on a tracker. */
function placeAfter(tracker: string, columnId: string, after: string) {
  const d = store.data;
  const layout = store.columnLayout(tracker);
  const columns = resolveColumns(trackerSpecs(tracker, d.categories.find((c) => c.id === tracker), d.settings.customColumns), layout);
  store.setColumnLayout(tracker, placeColumn(layout, columns, customKey(columnId), after, 'after'));
}

/** Add or edit a custom column. `tracker` is where it was opened from; `after` places a new one there. */
export function CustomColumnModal({ open, onClose, column, tracker, after }: { open: boolean; onClose: () => void; column?: CustomColumn | null; tracker?: string; after?: string }) {
  const L = useLookups();
  const all = useData((d) => d.settings.customColumns);
  const types = L.categories.map((c) => c.id);
  const usage = useColumnUsage();
  const editing = !!column;
  const [name, setName] = useState('');
  const [type, setType] = useState<CustomColumnType>('text');
  const [options, setOptions] = useState<string[]>([]);
  const [newOpt, setNewOpt] = useState('');
  const [cats, setCats] = useState<string[]>([]);
  const [tried, setTried] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(column?.name ?? '');
    setType(column?.type ?? 'text');
    setOptions(column?.options ?? []);
    setNewOpt('');
    setCats(column ? (column.categories.length ? column.categories.filter((id) => id === LTA_TRACKER || types.includes(id)) : types) : tracker ? [tracker] : types);
    setTried(false);
    // Only reset when the dialog opens or switches column (not on every data change).
  }, [open, column?.id]);

  const used = column ? usage.get(column.id) ?? 0 : 0;
  const typeLocked = editing && used > 0;
  // Someone filled it in while this was open: the type can't change anymore.
  useEffect(() => {
    if (typeLocked && column) setType(column.type);
  }, [typeLocked, column]);
  const trimmed = name.trim();
  const dup = all.some((c) => c.id !== column?.id && c.name.trim().toLowerCase() === trimmed.toLowerCase());
  const pendingOpts = newOpt.trim() ? [...options, newOpt.trim()] : options;
  const issues = [
    !trimmed && 'Give the column a name.',
    dup && 'Another custom column already uses that name.',
    !cats.length && 'Pick at least one tracker.',
    type === 'select' && !pendingOpts.some((o) => o.trim()) && 'Add at least one dropdown choice.',
  ].filter(Boolean) as string[];

  const addOpt = () => {
    const v = newOpt.trim();
    if (!v) return;
    if (!options.some((o) => o.toLowerCase() === v.toLowerCase())) setOptions([...options, v]);
    setNewOpt('');
  };

  const save = () => {
    setTried(true);
    if (issues.length) return;
    // Empty means every proposal type, including ones added later.
    const categories = !cats.includes(LTA_TRACKER) && types.every((id) => cats.includes(id)) ? [] : cats;
    if (column) {
      if (!store.updateCustomColumn(column.id, { name: trimmed, type, options: pendingOpts, categories })) {
        toast(`“${column.name}” was just changed by someone else, so it wasn’t saved. Open it again to continue.`, { tone: 'error' });
        onClose();
        return;
      }
      toast(`“${trimmed}” column updated`, { tone: 'success' });
    } else {
      const id = store.addCustomColumn({ name: trimmed, type, options: pendingOpts, categories });
      if (after && tracker && cats.includes(tracker)) placeAfter(tracker, id, after);
      toast(`“${trimmed}” column added`, { tone: 'success' });
    }
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      width={560}
      title={editing ? `Edit column` : 'Add a column'}
      footer={
        <>
          {editing && (
            <Button variant="ghost" className="btn-danger-text foot-left" icon={<IconTrash size={16} />} onClick={() => { onClose(); removeColumn(column!); }}>
              Remove column
            </Button>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={editing ? <IconCheck size={16} /> : <IconPlus size={16} />} onClick={save}>
            {editing ? 'Save' : 'Add column'}
          </Button>
        </>
      }
    >
      <div className="stack-lg col-modal">
        <Field label="Column name" required>
          <input className={cx('input', tried && (!trimmed || dup) && 'is-invalid')} data-autofocus value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="e.g. Customer, Contract value, RFQ received" onKeyDown={(e) => e.key === 'Enter' && type !== 'select' && save()} />
        </Field>
        <Field label="Type" group hint={typeLocked ? `Locked: ${used} record${used === 1 ? ' already has' : 's already have'} a value. Clear them or make a new column to change type.` : COLUMN_TYPES.find((t) => t.value === type)?.hint}>
          {typeLocked ? (
            <div className="input is-static">{typeLabel(type)}</div>
          ) : (
            <Segmented label="Column type" value={type} onChange={setType} options={COLUMN_TYPES.map((t) => ({ value: t.value, label: t.label }))} />
          )}
        </Field>
        {type === 'select' && (
          <Field label="Dropdown choices" required group>
            <div className="opt-editor">
              {options.map((o, i) => (
                <div key={i} className="opt-editor-row">
                  <input className="input input-sm" value={o} aria-label={`Choice ${i + 1}`} onChange={(e) => setOptions(options.map((x, j) => (j === i ? e.target.value : x)))} />
                  <button type="button" className="icon-btn icon-btn-sm" aria-label={`Remove ${o || 'choice'}`} onClick={() => setOptions(options.filter((_, j) => j !== i))}>
                    <IconX size={14} />
                  </button>
                </div>
              ))}
              <div className="opt-editor-row">
                <input
                  className={cx('input input-sm', tried && type === 'select' && !pendingOpts.length && 'is-invalid')}
                  value={newOpt}
                  placeholder={options.length ? 'Add another choice' : 'First choice'}
                  aria-label="New choice"
                  onChange={(e) => setNewOpt(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addOpt();
                    }
                  }}
                />
                <Button size="sm" icon={<IconPlus size={15} />} onClick={addOpt} disabled={!newOpt.trim()}>
                  Add
                </Button>
              </div>
            </div>
          </Field>
        )}
        <Field label="Show on" hint="Which trackers get this column." group>
          <div className="cat-checks">
            {[...L.categories, { id: LTA_TRACKER, name: 'Price Agreements', color: '#1F3F66' }].map((c) => {
              const on = cats.includes(c.id);
              return (
                <button key={c.id} type="button" className={cx('cat-check', on && 'is-on')} aria-pressed={on} onClick={() => setCats(on ? cats.filter((x) => x !== c.id) : [...cats, c.id])} style={{ ['--cat' as string]: c.color }}>
                  <span className="check-box">{on && <IconCheck size={13} />}</span>
                  <span className="cat-swatch" />
                  {c.name}
                </button>
              );
            })}
          </div>
        </Field>
        {tried && issues.length > 0 && (
          <ul className="form-issues" role="alert">
            {issues.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
        )}
        <p className="muted small">Columns are shared: everyone sees the change.</p>
      </div>
    </Modal>
  );
}

/** Field-style editor for a custom value (proposal drawer, LTA form). */
export function CustomFieldInput({ col, value, onChange: set }: { col: CustomColumn; value: CustomValue | undefined; onChange: (v: CustomValue) => void }) {
  const v = value ?? null;
  const [text, setText] = useState(v == null ? '' : String(v));
  useEffect(() => setText(v == null ? '' : String(v)), [v]);
  switch (col.type) {
    case 'checkbox':
      return (
        <label className="custom-check">
          <Checkbox checked={v === true} onChange={(c) => set(c)} label={col.name} />
          <span>{v === true ? 'Yes' : 'No'}</span>
        </label>
      );
    case 'select':
      return <Select label={col.name} value={v == null ? '' : String(v)} onChange={(nv) => set(nv || null)} placeholder="Not set" options={[{ value: '', label: 'Not set' }, ...col.options.map((o) => ({ value: o, label: o })), ...(v != null && !col.options.includes(String(v)) ? [{ value: String(v), label: String(v), hint: 'Old choice' }] : [])]} />;
    case 'date':
      return <input type="date" className="input" value={text} aria-label={col.name} onChange={(e) => { setText(e.target.value); if (!e.target.value || isValidISO(e.target.value)) set(e.target.value || null); }} />;
    case 'number':
      return (
        <input
          type="number"
          className="input"
          value={text}
          aria-label={col.name}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            const n = text.trim() === '' ? null : Number(text);
            set(n == null || !Number.isFinite(n) ? null : n);
          }}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
      );
    default:
      return <input className="input" value={text} aria-label={col.name} placeholder="Add a value" onChange={(e) => setText(e.target.value)} onBlur={() => text.trim() !== (v ?? '') && set(text.trim() || null)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />;
  }
}
