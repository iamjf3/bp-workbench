import { useEffect, useState } from 'react';
import { downloadText, parseCSV, toCSV } from '../domain/csv';
import type { ImportPlan, SheetField } from '../domain/sheetImport';
import { toast } from '../state/ui';
import { IconDownload, IconUpload } from './icons';
import { Button, Modal, cx } from './primitives';
import { isWorkbook, readWorkbook, type Sheet } from './readSheet';

/**
 * Add records from an Excel or CSV file. Columns are found by their headings; every row is checked
 * before anything is added and only rows without problems are added. The file is read in the
 * browser and never uploaded.
 */
export function SheetImport<T>({
  open,
  onClose,
  title,
  noun,
  fields,
  template,
  plan,
  onImport,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  /** Singular and plural, e.g. ['agreement', 'agreements']. */
  noun: [string, string];
  fields: SheetField[];
  /** File name for the blank template. */
  template: string;
  plan: (rows: string[][]) => ImportPlan<T>;
  /** Adds the values; returns what to call on Undo. */
  onImport: (values: T[]) => (() => void) | void;
}) {
  const [file, setFile] = useState('');
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const [rows, setRows] = useState<string[][] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setFile('');
    setSheets([]);
    setRows(null);
    setError('');
  }, [open]);

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setError('');
    setRows(null);
    setSheets([]);
    setFile(f.name);
    if (/\.xls$/i.test(f.name)) return setError('Old .xls files can’t be read. Save it as .xlsx or CSV, then try again.');
    try {
      setBusy(true);
      if (isWorkbook(f)) {
        const list = await readWorkbook(f);
        if (!list.length) setError('That workbook has no data.');
        else if (list.length === 1) setRows(list[0].rows);
        else setSheets(list);
      } else setRows(parseCSV(await f.text()));
    } catch {
      setError('That file couldn’t be read. Save it again as .xlsx or CSV UTF-8.');
    } finally {
      setBusy(false);
    }
  };

  const result = rows ? plan(rows) : null;
  const ready = result?.rows.filter((r) => !r.errors.length) ?? [];
  const problems = result?.rows.filter((r) => r.errors.length) ?? [];
  const values = ready.flatMap((r) => r.values);
  const [one, many] = noun;

  const add = () => {
    if (!values.length) return;
    const undo = onImport(values);
    toast(`Added ${values.length} ${values.length === 1 ? one : many}${problems.length ? ` · ${problems.length} row${problems.length === 1 ? '' : 's'} skipped` : ''}`, {
      tone: 'success',
      ...(undo && { action: { label: 'Undo', run: undo } }),
    });
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      width={760}
      title={title}
      footer={
        <>
          <Button variant="ghost" className="foot-left" icon={<IconDownload size={15} />} onClick={() => downloadText(template, toCSV([fields.map((f) => f.label)]))}>
            Template
          </Button>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={add} disabled={!values.length}>
            {values.length ? `Add ${values.length} ${values.length === 1 ? one : many}` : 'Add'}
          </Button>
        </>
      }
    >
      <div className="stack-lg sheet-import">
        <label className={cx('dropzone', busy && 'is-busy')} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void onFile(e.dataTransfer.files[0]); }}>
          <IconUpload size={24} />
          <b>{busy ? 'Reading…' : file || 'Choose an Excel or CSV file'}</b>
          <span className="muted small">Columns: {fields.map((f) => f.label + (f.required ? '*' : '')).join(', ')}</span>
          <input type="file" accept=".xlsx,.xlsm,.csv,.txt,.xls" aria-label={title} onChange={(e) => void onFile(e.target.files?.[0])} />
        </label>
        {sheets.length > 0 && !rows && (
          <div className="sheet-list">
            {sheets.map((s) => (
              <button key={s.name} type="button" className="sheet-pick" onClick={() => setRows(s.rows)}>
                <b>{s.name}</b>
                <span className="muted small">{s.rows.length} rows</span>
              </button>
            ))}
          </div>
        )}
        {error && <div className="inline-warn">{error}</div>}
        {result && result.missing.length > 0 && <div className="inline-warn">Missing column{result.missing.length === 1 ? '' : 's'}: {result.missing.join(', ')}.</div>}
        {result && !result.missing.length && (
          <>
            <div className="import-summary">
              <span>
                <b>{ready.length}</b> ready
              </span>
              <span className={cx(problems.length > 0 && 'is-bad')}>
                <b>{problems.length}</b> with problems
              </span>
            </div>
            {result.rows.length > 0 ? (
              <div className="map-table-wrap">
                <table className="map-table sheet-import-table">
                  <thead>
                    <tr>
                      <th>Row</th>
                      <th>Record</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...problems, ...ready].slice(0, 300).map((r) => (
                      <tr key={r.row} className={cx(r.errors.length > 0 && 'is-bad')}>
                        <td className="muted">{r.row}</td>
                        <td>{r.label}</td>
                        <td>{r.errors.length ? r.errors.join(' ') : <span className="muted">Ready</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="inline-warn">No rows under the headings.</div>
            )}
          </>
        )}
        <span className="muted small">The file is read in this browser and isn’t uploaded.</span>
      </div>
    </Modal>
  );
}
