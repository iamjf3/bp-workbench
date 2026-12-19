import { useEffect, useMemo, useRef, useState } from 'react';
import { downloadText, toCSV } from '../domain/csv';
import { fmtDate, todayISO } from '../domain/dates';
import { planSources, SOURCE_FIELDS } from '../domain/sheetImport';
import { byPart, sourceIssues, sourceKey } from '../domain/sources';
import type { AltSource } from '../domain/types';
import { store, useData, useToday } from '../state/store';
import { toast } from '../state/ui';
import { askDelete, DeleteButton } from '../ui/DeleteDialog';
import { IconDownload, IconPlus, IconSearch, IconUpload, IconX } from '../ui/icons';
import { Button, EmptyState, Field, Modal, Segmented, cx } from '../ui/primitives';
import { DateInput } from '../ui/ProposalDrawer';
import { SheetImport } from '../ui/SheetImport';

type Sort = 'part' | 'recent';

/** Every supplier known to be able to supply a part, listed together by part. */
export function Sources() {
  const sources = useData((d) => d.sources);
  const agreements = useData((d) => d.agreements);
  const today = useToday();
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<Sort>('part');
  const [editor, setEditor] = useState<{ source: AltSource | null; part?: string } | null>(null);
  const [importing, setImporting] = useState(false);

  // Part and supplier pairs already on a price agreement.
  const onAgreement = useMemo(() => new Set(agreements.flatMap((a) => a.partNumbers.map((partNumber) => sourceKey({ partNumber, supplier: a.supplier })))), [agreements]);
  const q = search.trim().toLowerCase();
  const list = sources.filter((s) => !q || s.partNumber.toLowerCase().includes(q) || s.supplier.toLowerCase().includes(q) || s.notes.toLowerCase().includes(q) || s.addedBy.toLowerCase().includes(q));
  const groups = useMemo(() => byPart(list), [list]);
  const recent = useMemo(() => [...list].sort((a, b) => b.addedDate.localeCompare(a.addedDate) || b.createdAt.localeCompare(a.createdAt)), [list]);
  const parts = useMemo(() => byPart(sources).length, [sources]);
  const samples = sources.filter((s) => s.source === 'seed');

  const exportCSV = () => {
    const rows = groups.flatMap((g) => g.sources).map((s) => [s.partNumber, s.supplier, s.addedDate, s.addedBy, s.notes]);
    downloadText(`bp-tracker-alternate-sources-${today}.csv`, toCSV([['Part number', 'Supplier', 'Date added', 'Added by', 'Notes'], ...rows]));
    toast(`Exported ${rows.length} source${rows.length === 1 ? '' : 's'}`);
  };

  const row = (s: AltSource, showPart: boolean) => (
    <li key={s.id} className="source-row">
      <button type="button" className="source-main" onClick={() => setEditor({ source: s })} aria-label={`${s.supplier} for ${s.partNumber}, open to edit`}>
        {showPart && <span className="part-chip mono">{s.partNumber}</span>}
        <b className="source-supplier">{s.supplier}</b>
        {onAgreement.has(sourceKey(s)) && <span className="sample-chip">On agreement</span>}
        {s.source === 'seed' && <span className="sample-chip">Sample</span>}
        <span className="muted small source-meta">
          {fmtDate(s.addedDate, true)}
          {s.addedBy && ` · ${s.addedBy}`}
        </span>
        {s.notes && <span className="muted small source-notes" title={s.notes}>{s.notes}</span>}
      </button>
      <DeleteButton kind="sources" id={s.id} name={`${s.supplier} for ${s.partNumber}`} />
    </li>
  );

  return (
    <div className="page page-sources">
      <div className="page-head">
        <h1>Alternate Sources</h1>
        <span className="page-meta">
          {parts} part{parts === 1 ? '' : 's'}
        </span>
        <div className="page-actions">
          <Button icon={<IconDownload size={17} />} onClick={exportCSV} disabled={!list.length}>
            Export CSV
          </Button>
          <Button icon={<IconUpload size={17} />} onClick={() => setImporting(true)}>
            Import
          </Button>
          <Button variant="primary" icon={<IconPlus size={17} />} onClick={() => setEditor({ source: null })}>
            New source
          </Button>
        </div>
      </div>

      <div className="filter-bar">
        <div className="search-box">
          <IconSearch size={17} />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search part number or supplier" aria-label="Search alternate sources" />
          {search && (
            <button type="button" className="icon-btn icon-btn-sm" onClick={() => setSearch('')} aria-label="Clear search">
              <IconX size={14} />
            </button>
          )}
        </div>
        <Segmented
          size="sm"
          label="Sort"
          value={sort}
          onChange={setSort}
          options={[
            { value: 'part', label: 'By part' },
            { value: 'recent', label: 'Newest' },
          ]}
        />
      </div>

      {!sources.length ? (
        <div className="panel">
          <EmptyState title="No alternate sources yet" action={<Button variant="primary" icon={<IconPlus size={16} />} onClick={() => setEditor({ source: null })}>New source</Button>}>
            Add a supplier that can supply a part, or import a spreadsheet.
          </EmptyState>
        </div>
      ) : !list.length ? (
        <div className="panel sheet-empty">
          Nothing matches.{' '}
          <button type="button" className="link-btn" onClick={() => setSearch('')}>
            Clear search
          </button>
        </div>
      ) : sort === 'part' ? (
        <div className="source-groups">
          {groups.map((g) => (
            <section key={g.partNumber.toLowerCase()} className="panel source-group" aria-label={`Sources for ${g.partNumber}`}>
              <header className="source-group-head">
                <span className="part-chip mono">{g.partNumber}</span>
                <span className={cx('muted small', g.sources.length === 1 && 'is-single')}>
                  {g.sources.length} source{g.sources.length === 1 ? '' : 's'}
                </span>
                <button type="button" className="link-btn small" onClick={() => setEditor({ source: null, part: g.partNumber })}>
                  Add source
                </button>
              </header>
              <ul className="source-list">{g.sources.map((s) => row(s, false))}</ul>
            </section>
          ))}
        </div>
      ) : (
        <div className="panel source-group">
          <ul className="source-list">{recent.map((s) => row(s, true))}</ul>
        </div>
      )}

      {sources.length > 0 && (
        <div className="sheet-foot">
          <span>
            {list.length} of {sources.length} sources
          </span>
          {samples.length > 0 && (
            <span className="muted">
              {samples.length} are sample records.{' '}
              <button type="button" className="link-btn" onClick={() => askDelete('sources', samples.map((s) => s.id))}>
                Remove samples
              </button>
            </span>
          )}
        </div>
      )}

      <SourceEditor open={!!editor} source={editor?.source ?? null} part={editor?.part} onClose={() => setEditor(null)} />
      <SheetImport
        open={importing}
        onClose={() => setImporting(false)}
        title="Import alternate sources"
        noun={['source', 'sources']}
        fields={SOURCE_FIELDS}
        template="alternate-sources-template.csv"
        plan={(rows) => planSources(rows, { sources, today })}
        onImport={(values) => {
          const ids = store.importSources(values);
          return () => store.removeSources(ids);
        }}
      />
    </div>
  );
}

/** Add (source = null) or edit an alternate source. Who added it is filled in. */
function SourceEditor({ open, source, part, onClose }: { open: boolean; source: AltSource | null; part?: string; onClose: () => void }) {
  const sources = useData((d) => d.sources);
  const agreements = useData((d) => d.agreements);
  const [partNumber, setPartNumber] = useState('');
  const [supplier, setSupplier] = useState('');
  const [addedDate, setAddedDate] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [tried, setTried] = useState(false);
  const opened = useRef<AltSource | null>(null);
  const partList = useMemo(() => [...new Set([...sources.map((s) => s.partNumber), ...agreements.flatMap((a) => a.partNumbers)])].sort(), [sources, agreements]);
  const supplierList = useMemo(() => [...new Set([...sources.map((s) => s.supplier), ...agreements.map((a) => a.supplier)])].sort(), [sources, agreements]);

  useEffect(() => {
    if (!open) return;
    opened.current = source;
    setPartNumber(source?.partNumber ?? part ?? '');
    setSupplier(source?.supplier ?? '');
    setAddedDate(source?.addedDate ?? todayISO());
    setNotes(source?.notes ?? '');
    setTried(false);
    // Reset only when the dialog opens or switches record.
  }, [open, source?.id]);

  const issues = sourceIssues({ id: source?.id, partNumber, supplier, addedDate: addedDate ?? '' }, sources);
  const known = partNumber.trim() ? sources.filter((s) => s.id !== source?.id && s.partNumber.trim().toLowerCase() === partNumber.trim().toLowerCase()) : [];

  const save = () => {
    setTried(true);
    if (issues.length) return;
    const id = store.saveSource({ id: source?.id, partNumber, supplier, addedDate: addedDate!, notes }, opened.current);
    if (!id) {
      toast('This source was removed by someone else, so it wasn’t saved.', { tone: 'error' });
      return;
    }
    toast(source ? 'Source updated' : `${supplier.trim()} added for ${partNumber.trim()}`, { tone: 'success' });
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      width={560}
      title={source ? 'Edit alternate source' : 'New alternate source'}
      footer={
        <>
          {source && (
            <Button variant="ghost" className="btn-danger-text foot-left" onClick={() => { onClose(); askDelete('sources', [source.id]); }}>
              Delete
            </Button>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save}>
            {source ? 'Save' : 'Add source'}
          </Button>
        </>
      }
    >
      <div className="stack-lg">
        <div className="form-grid">
          <Field label="Part number" required hint={known.length ? `Also from ${known.map((s) => s.supplier).join(', ')}` : undefined}>
            <input className={cx('input mono', tried && !partNumber.trim() && 'is-invalid')} data-autofocus={!part || undefined} value={partNumber} maxLength={120} list="source-parts" placeholder="e.g. SYN-12345-01" onChange={(e) => setPartNumber(e.target.value)} />
            <datalist id="source-parts">
              {partList.map((p) => (
                <option key={p} value={p} />
              ))}
            </datalist>
          </Field>
          <Field label="Supplier" required>
            <input className={cx('input', tried && !supplier.trim() && 'is-invalid')} data-autofocus={part ? true : undefined} value={supplier} maxLength={120} list="source-suppliers" placeholder="Supplier name" onChange={(e) => setSupplier(e.target.value)} />
            <datalist id="source-suppliers">
              {supplierList.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </Field>
          <Field label="Date added" required hint={source?.addedBy ? `Added by ${source.addedBy}` : undefined}>
            <DateInput value={addedDate} label="Date added" onChange={setAddedDate} />
          </Field>
        </div>
        <Field label="Notes">
          <textarea className="input" rows={3} value={notes} maxLength={3000} placeholder="Approval, quote or first article details" onChange={(e) => setNotes(e.target.value)} />
        </Field>
        {tried && issues.length > 0 && (
          <ul className="form-issues" role="alert">
            {issues.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}
