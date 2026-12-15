import { useMemo, useState } from 'react';
import { resolveColumns, trackerSpecs } from '../domain/columns';
import { downloadText, parseCSV, toCSV } from '../domain/csv';
import { EMPLOYEE_SWATCHES } from '../domain/defaults';
import {
  autoMap,
  buildCandidates,
  dataRowNumbers,
  dataRows,
  detectHeaderRow,
  distinctValues,
  guessCategory,
  IMPORT_FIELDS,
  inferColumnType,
  isAmbiguousName,
  SCORE_FIELDS,
  templateHeaders,
  unknownNames,
  type ImportCandidate,
  type ImportField,
  type MapTarget,
} from '../domain/importer';
import type { CategoryId, CustomColumn, Employee } from '../domain/types';
import { useLookups } from '../state/hooks';
import { store, uid, useData } from '../state/store';
import { toast } from '../state/ui';
import { typeLabel } from './CustomColumns';
import { IconDownload, IconUpload } from './icons';
import { Button, Checkbox, Modal, Select, cx, type Option } from './primitives';

/** Blank CSV with a proposal type's columns, as they are named on its tracker. */
export function downloadTemplate(cat: CategoryId, name: string) {
  const { categories, settings } = store.data;
  const columns = resolveColumns(trackerSpecs(cat, categories.find((c) => c.id === cat), settings.customColumns), store.columnLayout(cat));
  // Hidden columns stay in, except the optional extras nobody turned on.
  downloadText(`bp-tracker-template-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.csv`, toCSV([templateHeaders(columns.filter((c) => c.visible || !c.optional))]));
}

type Sheet = { name: string; rows: string[][] };

/** Excel cells → text the importer understands. Dates become YYYY-MM-DD. */
function cellText(v: unknown): string {
  if (v == null) return '';
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return String(v);
}

async function readWorkbook(f: File): Promise<Sheet[]> {
  const { default: readExcelFile } = await import('read-excel-file/browser');
  const sheets = await readExcelFile(f);
  return sheets.map((s) => ({ name: s.sheet, rows: s.data.map((r) => r.map(cellText)) })).filter((s) => s.rows.some((r) => r.some((c) => c.trim())));
}

/** What happens to data a file doesn't have. */
const MISSING_NOTES: { fields: ImportField[]; label: string; effect: string }[] = [
  { fields: [...SCORE_FIELDS], label: 'Complexity scores', effect: 'Completed rows show complexity as N/A and are left out of complexity analytics.' },
  { fields: ['rangeBoms'], label: 'Range BOMs', effect: 'Completed rows show Range BOMs as N/A.' },
  { fields: ['firstPass'], label: 'First-pass accuracy', effect: 'Completed rows show N/A and are left out of first-pass accuracy.' },
  { fields: ['kickoff'], label: 'Kickoff date', effect: 'Rows are left out of demand trends and lead time.' },
  { fields: ['due'], label: 'Due date', effect: 'Rows are left out of on-time delivery.' },
  { fields: ['completed'], label: 'Date completed', effect: 'Every row is imported as active work.' },
  { fields: ['part'], label: 'Part number', effect: 'Left blank.' },
];

/** Rows with errors, and rows set to skip (they have no owner), can't be imported. */
const importable = (c: ImportCandidate) => c.errors.length === 0 && !!c.proposal.assigneeId;

export function ImportWizard({ open, onClose, defaultCategory }: { open: boolean; onClose: () => void; defaultCategory?: CategoryId }) {
  const L = useLookups();
  const existing = useData((d) => d.proposals);
  const customCols = useData((d) => d.settings.customColumns);
  const defaultFirstPass = useData((d) => d.settings.defaultFirstPass);
  const actor = store.actor();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [fileName, setFileName] = useState('');
  const [chosen, setCategory] = useState<CategoryId | null>(null);
  // Follows the open tracker tab until a type is picked or recognized from the file.
  const category = chosen ?? defaultCategory ?? L.activeCategories[0]?.id ?? '';
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const [sheetName, setSheetName] = useState('');
  const [raw, setRaw] = useState<string[][]>([]);
  const [headerIndex, setHeaderIndex] = useState(0);
  const [mapping, setMapping] = useState<MapTarget[]>([]);
  const [built, setCandidates] = useState<ImportCandidate[]>([]);
  /** What was checked or unchecked by hand, by sheet row, so matching a name doesn't undo it. */
  const [choices, setChoices] = useState<Record<number, { include?: boolean; isRefresh?: boolean }>>({});
  const candidates = useMemo(
    () =>
      built.map((c) => {
        const { include = c.include, isRefresh = c.proposal.isRefresh } = choices[c.rowNumber] ?? {};
        return { ...c, include: include && importable(c), proposal: isRefresh === c.proposal.isRefresh ? c.proposal : { ...c.proposal, isRefresh } };
      }),
    [built, choices],
  );
  const [nameMap, setNameMap] = useState<Record<string, string>>({});
  const [newEmps, setNewEmps] = useState<Employee[]>([]);
  /** Unknown names: lowercase key → { label as written, id of the pending former-member record }. */
  const [people, setPeople] = useState<Record<string, { label: string; addId: string }>>({});
  const [newCols, setNewCols] = useState<CustomColumn[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const headers = raw[headerIndex] ?? [];
  const body = useMemo(() => dataRows(raw, headerIndex), [raw, headerIndex]);
  const rowNumbers = useMemo(() => dataRowNumbers(raw, headerIndex), [raw, headerIndex]);

  const reset = () => {
    setStep(1);
    setCategory(null);
    setFileName('');
    setSheets([]);
    setSheetName('');
    setRaw([]);
    setHeaderIndex(0);
    setMapping([]);
    setCandidates([]);
    setChoices({});
    setNameMap({});
    setNewEmps([]);
    setPeople({});
    setNewCols([]);
    setError('');
  };
  const close = () => {
    reset();
    onClose();
  };

  const loadRows = (rows: string[][], name: string, cat = category) => {
    const h = detectHeaderRow(rows);
    const data = dataRows(rows, h);
    if (!data.length) {
      setError(`${name ? `“${name}” has` : 'The file has'} a header row but no records under it.`);
      return;
    }
    setError('');
    setRaw(rows);
    setHeaderIndex(h);
    setMapping(autoMap(rows[h] ?? [], customCols, store.columnLayout(cat).labels, cat));
    setStep(2);
  };

  const pickSheet = (s: Sheet) => {
    setSheetName(s.name);
    const guess = guessCategory(s.name, L.activeCategories);
    if (guess) setCategory(guess.id);
    loadRows(s.rows, s.name, guess?.id);
  };

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setError('');
    setFileName(f.name);
    const guess = guessCategory(f.name, L.activeCategories);
    if (guess) setCategory(guess.id);
    if (/\.xls$/i.test(f.name)) {
      setError('Old .xls files can’t be read. In Excel, use File → Save As → Excel Workbook (.xlsx) or CSV UTF-8, then import that.');
      return;
    }
    if (/\.(xlsx|xlsm)$/i.test(f.name)) {
      setBusy(true);
      try {
        const list = await readWorkbook(f);
        if (!list.length) setError('That workbook has no data.');
        else if (list.length === 1) pickSheet(list[0]);
        else setSheets(list);
      } catch {
        setError('That workbook couldn’t be read. Try saving it again as .xlsx or CSV UTF-8.');
      } finally {
        setBusy(false);
      }
      return;
    }
    const rows = parseCSV(await f.text());
    if (rows.length < 2) {
      setError('The file needs a header row and at least one record.');
      return;
    }
    loadRows(rows, '', guess?.id);
  };

  const changeHeaderRow = (i: number) => {
    setHeaderIndex(i);
    setMapping(autoMap(raw[i] ?? [], customCols, store.columnLayout(category).labels, category));
  };

  /** Build (or rebuild) the review list with the current name resolutions. */
  const build = (names: Record<string, string>, cols: CustomColumn[], emps: Employee[]) => {
    const now = new Date().toISOString();
    setCandidates(
      buildCandidates({
        rows: body,
        rowNumbers,
        mapping: mapping.map((m, i) => (m === 'new' ? (`custom:${cols.find((c) => c.name === newColName(i))?.id}` as MapTarget) : m)),
        customColumns: [...customCols, ...cols],
        nameMap: names,
        defaultFirstPass,
        defaultCategory: category,
        // New people count only once their name is set to be added, so an unclear name stays open.
        employees: [...L.employees, ...emps.filter((e) => Object.values(names).includes(e.id))],
        categories: L.categories,
        tags: L.tags,
        existing,
        config: L.config,
        actor,
        makeId: () => uid('p'),
        now,
      }),
    );
  };

  const newColName = (i: number) => headers[i]?.trim() || `Column ${i + 1}`;

  const validate = () => {
    // New custom columns from unmatched file columns (typed from their values).
    const cols: CustomColumn[] = [];
    mapping.forEach((m, i) => {
      if (m !== 'new') return;
      const values = body.map((r) => r[i] ?? '');
      const type = inferColumnType(values);
      cols.push({ id: uid('col'), name: newColName(i), type, options: type === 'select' ? distinctValues(values) : [], categories: [category], createdAt: new Date().toISOString() });
    });
    // People who aren't on the team default to "add as a former team member".
    const unknown = unknownNames(body, mapping, L.employees);
    const names: Record<string, string> = {};
    const ppl: Record<string, { label: string; addId: string }> = {};
    const emps: Employee[] = unknown.map((n, i) => {
      const id = uid('emp');
      // Two people could be meant: leave it open for someone to choose.
      if (!isAmbiguousName(n, L.employees)) names[n.toLowerCase()] = id;
      ppl[n.toLowerCase()] = { label: n, addId: id };
      const parts = n.includes(',') ? n.split(',').map((x) => x.trim()).reverse() : n.split(/\s+/);
      const full = parts.join(' ');
      const initials = parts.map((w) => w[0] ?? '').join('').slice(0, 2).toUpperCase() || full.slice(0, 2).toUpperCase();
      return { id, fullName: full, displayName: parts[0] || full, initials, color: EMPLOYEE_SWATCHES[(L.employees.length + i) % EMPLOYEE_SWATCHES.length], active: false, order: 0 };
    });
    setNewCols(cols);
    setNewEmps(emps);
    setPeople(ppl);
    setNameMap(names);
    setChoices({});
    build(names, cols, emps);
    setStep(3);
  };

  const resolveName = (name: string, value: string) => {
    const next = { ...nameMap, [name.toLowerCase()]: value };
    setNameMap(next);
    build(next, newCols, newEmps);
  };

  const counts = useMemo(() => {
    const included = candidates.filter((c) => c.include);
    const na = (f: 'complexity' | 'rangeBoms' | 'firstPass') => included.filter((c) => c.proposal.untracked?.includes(f)).length;
    return {
      total: candidates.length,
      included: included.length,
      invalid: candidates.filter((c) => c.errors.length).length,
      duplicates: candidates.filter((c) => c.duplicateOf).length,
      hints: candidates.filter((c) => c.refreshHint).length,
      warnings: candidates.filter((c) => c.warnings.length && !c.errors.length).length,
      naComplexity: na('complexity'),
      naRange: na('rangeBoms'),
      naFirstPass: na('firstPass'),
    };
  }, [candidates]);

  const commit = () => {
    const list = candidates.filter((c) => c.include).map((c) => c.proposal);
    if (!list.length) return;
    const types = new Set(store.data.categories.map((c) => c.id));
    if (list.some((p) => !types.has(p.category))) {
      toast('A proposal type in this file was just removed by someone else. Go back and choose another.', { tone: 'error' });
      return;
    }
    const usedEmp = new Set(list.flatMap((p) => [p, ...p.rounds].flatMap((x) => [x.completedBy, ...x.collaboratorIds])).concat(list.map((p) => p.assigneeId)));
    const emps = newEmps.filter((e) => usedEmp.has(e.id));
    store.importEmployees(emps);
    for (const c of newCols) store.addCustomColumn({ id: c.id, name: c.name, type: c.type, options: c.options, categories: c.categories });
    store.importProposals(list);
    const extras = [emps.length && `${emps.length} former team member${emps.length === 1 ? '' : 's'}`, newCols.length && `${newCols.length} new column${newCols.length === 1 ? '' : 's'}`].filter(Boolean);
    toast(`Imported ${list.length} proposal${list.length === 1 ? '' : 's'}${extras.length ? ` · added ${extras.join(' and ')}` : ''}`, { tone: 'success', action: { label: 'Undo', run: store.undoLatest() } });
    close();
  };

  const choose = (row: number, patch: { include?: boolean; isRefresh?: boolean }) => setChoices((all) => ({ ...all, [row]: { ...all[row], ...patch } }));

  const mappedBpNumber = mapping.includes('bpNumber');
  const mappedAssignee = mapping.includes('assignee');
  const missing = MISSING_NOTES.filter((m) => !m.fields.some((f) => mapping.includes(f)) && !(m.fields[0] === 'rangeBoms' && !L.catById.get(category)?.rangeBomsApply));
  const unknown = step === 3 ? Object.keys(people) : [];

  const targetOptions = (i: number): Option<MapTarget>[] => {
    const usedBy = (t: MapTarget) => mapping.some((m, j) => j !== i && m === t);
    return [
      { value: 'ignore', label: 'Don’t import' },
      { value: 'new', label: `New column “${newColName(i)}”`, hint: 'Custom' },
      ...IMPORT_FIELDS.map((f) => ({ value: f.key as MapTarget, label: f.label, disabled: usedBy(f.key), hint: usedBy(f.key) ? 'Used' : undefined })),
      ...customCols.map((c) => ({ value: `custom:${c.id}` as MapTarget, label: c.name, disabled: usedBy(`custom:${c.id}`), hint: usedBy(`custom:${c.id}`) ? 'Used' : `Custom · ${typeLabel(c.type)}` })),
    ];
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title={step === 1 ? (sheets.length ? `Choose a sheet — ${fileName}` : 'Import proposals') : step === 2 ? `Match columns — ${sheetName || fileName}` : 'Review import'}
      width={step === 1 ? 620 : 980}
      footer={
        step === 1 ? (
          <>
            {sheets.length > 0 && <Button onClick={reset}>Choose another file</Button>}
            <Button onClick={close}>Cancel</Button>
          </>
        ) : step === 2 ? (
          <>
            {(!mappedBpNumber || !mappedAssignee) && <span className="err small foot-hint">Match B&P Number and Assigned To to continue.</span>}
            <Button onClick={() => (sheets.length > 1 ? setStep(1) : reset())}>Back</Button>
            <Button variant="primary" disabled={!mappedBpNumber || !mappedAssignee} onClick={validate}>
              Check {body.length} rows
            </Button>
          </>
        ) : (
          <>
            <span className="muted small foot-hint">Nothing is saved until you confirm.</span>
            <Button onClick={() => setStep(2)}>Back</Button>
            <Button variant="primary" disabled={!counts.included} onClick={commit}>
              Import {counts.included} record{counts.included === 1 ? '' : 's'}
            </Button>
          </>
        )
      }
    >
      {step === 1 && !sheets.length && (
        <div className="stack-lg">
          <div className="field">
            <span className="field-label">Which tracker tab is this for?</span>
            <div className="cat-choice">
              {L.activeCategories.map((c) => (
                <button key={c.id} type="button" className={cx('cat-option', category === c.id && 'is-on')} style={{ ['--cat' as string]: c.color }} onClick={() => setCategory(c.id)} aria-pressed={category === c.id}>
                  <span className="cat-swatch" />
                  {c.name}
                </button>
              ))}
            </div>
            <span className="field-hint">Used when the file has no Category column.</span>
          </div>
          <label className={cx('dropzone', busy && 'is-busy')} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void onFile(e.dataTransfer.files[0]); }}>
            <IconUpload size={26} />
            <b>{busy ? 'Reading workbook…' : 'Choose an Excel or CSV file'}</b>
            <span className="muted">or drop it here · .xlsx, .csv or .tsv</span>
            <input type="file" accept=".xlsx,.xlsm,.csv,.tsv,.txt,.xls" onChange={(e) => void onFile(e.target.files?.[0])} />
          </label>
          {error && <div className="inline-warn">{error}</div>}
          <div className="import-tips">
            <b>Older sheets are fine.</b> Your column titles don’t need to match ours, and missing columns are OK: you’ll match each column on the next step, and anything a
            sheet never tracked (like complexity or Range BOMs) shows as <span className="na-pill">N/A</span> instead of counting as blank.
          </div>
          <div className="row-between">
            <span className="muted small">Use approved data only. The file is read in this browser and is not uploaded; the rows you import are saved.</span>
            <Button size="sm" variant="ghost" icon={<IconDownload size={15} />} onClick={() => downloadTemplate(category, L.catById.get(category)!.name)}>
              {L.catById.get(category)?.name} template
            </Button>
          </div>
        </div>
      )}
      {step === 1 && sheets.length > 0 && (
        <div className="stack-lg">
          <p className="muted">This workbook has {sheets.length} sheets. Pick one to import; you can come back for the others.</p>
          <div className="sheet-list">
            {sheets.map((s) => {
              const h = detectHeaderRow(s.rows);
              return (
                <button key={s.name} type="button" className="sheet-pick" onClick={() => pickSheet(s)}>
                  <b>{s.name}</b>
                  <span className="muted small">{dataRows(s.rows, h).length} rows · {(s.rows[h] ?? []).filter(Boolean).slice(0, 5).join(', ')}{(s.rows[h] ?? []).filter(Boolean).length > 5 ? '…' : ''}</span>
                </button>
              );
            })}
          </div>
          {error && <div className="inline-warn">{error}</div>}
        </div>
      )}
      {step === 2 && (
        <div className="stack-lg">
          <div className="map-toolbar">
            <span className="muted">Pick what each of your columns is. Titles don’t have to match.</span>
            <span className="map-toolbar-right">
              <span className="field-label">Titles are on</span>
              <Select
                size="sm"
                label="Header row"
                value={String(headerIndex)}
                onChange={(v) => changeHeaderRow(Number(v))}
                minWidth={320}
                options={raw.slice(0, 12).map((r, i) => ({ value: String(i), label: `Row ${i + 1}`, hint: r.filter(Boolean).slice(0, 3).join(', ').slice(0, 40) || '(blank)' }))}
              />
            </span>
          </div>
          <div className="map-table-wrap">
            <table className="map-table">
              <thead>
                <tr>
                  <th>Your column</th>
                  <th>Import as</th>
                  <th>Sample values</th>
                </tr>
              </thead>
              <tbody>
                {headers.map((h, i) => (
                  <tr key={i}>
                    <td className="strong">{h || <span className="muted">(blank)</span>}</td>
                    <td>
                      <Select size="sm" label={`Import column ${h || i + 1} as`} className={cx(mapping[i] === 'ignore' && 'is-muted')} value={mapping[i] ?? 'ignore'} onChange={(v) => setMapping((m) => headers.map((_, j) => (j === i ? v : m[j] ?? 'ignore')))} options={targetOptions(i)} minWidth={280} />
                    </td>
                    <td className="muted sample">
                      {body
                        .slice(0, 3)
                        .map((r) => r[i])
                        .filter(Boolean)
                        .join(' · ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {missing.length > 0 && (
            <div className="missing-panel">
              <b>Not in this file</b>
              <ul>
                {missing.map((m) => (
                  <li key={m.label}>
                    <span className="strong">{m.label}:</span> {m.effect}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="muted small">Weighted score and tier columns are skipped: they’re recalculated from the scores. “New column” adds a custom tracker column for {L.catById.get(category)?.name} with the type guessed from its values.</p>
        </div>
      )}
      {step === 3 && (
        <div className="stack-lg">
          {unknown.length > 0 && (
            <div className="people-panel">
              <div>
                <b>{unknown.length} name{unknown.length === 1 ? ' needs' : 's need'} a match on the team</b>
                <p className="muted small">Add them as former team members (archived: they appear in history and analytics but not on the board), match them to someone, or skip their rows.</p>
              </div>
              <div className="people-list">
                {unknown.map((key) => {
                  const { label, addId } = people[key];
                  return (
                    <div key={key} className="people-row">
                      <span className="strong">{label}</span>
                      <Select
                        size="sm"
                        label={`Who is ${label}?`}
                        value={nameMap[key] ?? ''}
                        placeholder="Choose who this is"
                        onChange={(v) => resolveName(key, v)}
                        minWidth={260}
                        options={[
                          { value: addId, label: 'Add as former team member', hint: 'Archived' },
                          ...L.employees.map((e) => ({ value: e.id, label: L.exportName(e.id), color: e.color, hint: e.active ? undefined : 'Archived' })),
                          { value: 'skip', label: 'Skip their rows' },
                        ]}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          <div className="import-summary">
            <div>
              <b>{counts.total}</b> rows
            </div>
            <div className="good">
              <b>{counts.included}</b> selected
            </div>
            <div className="bad">
              <b>{counts.invalid}</b> invalid
            </div>
            <div>
              <b>{counts.duplicates}</b> duplicates
            </div>
            <div>
              <b>{counts.hints}</b> possible refreshes
            </div>
            <div>
              <b>{counts.warnings}</b> with warnings
            </div>
          </div>
          {(counts.naComplexity > 0 || counts.naRange > 0 || counts.naFirstPass > 0) && (
            <p className="na-summary">
              <span className="na-pill">N/A</span>
              {[counts.naComplexity && `complexity on ${counts.naComplexity}`, counts.naRange && `Range BOMs on ${counts.naRange}`, counts.naFirstPass && `first-pass on ${counts.naFirstPass}`].filter(Boolean).join(' · ')}{' '}
              selected row{counts.included === 1 ? '' : 's'} (not in the sheet, left out of those stats)
            </p>
          )}
          <div className="map-table-wrap tall">
            <table className="map-table review-table">
              <thead>
                <tr>
                  <th>Import</th>
                  <th>Row</th>
                  <th>B&P</th>
                  <th>Owner</th>
                  <th>Status</th>
                  <th>Refresh</th>
                  <th>Issues</th>
                </tr>
              </thead>
              <tbody>
                {candidates.map((c) => (
                  <tr key={c.rowNumber} className={cx(c.errors.length > 0 && 'is-invalid')}>
                    <td>
                      <Checkbox checked={c.include} disabled={!importable(c)} onChange={(include) => choose(c.rowNumber, { include })} label={`Import row ${c.rowNumber}`} />
                    </td>
                    <td className="muted">{c.rowNumber}</td>
                    <td className="mono strong">{c.proposal.bpNumber || '—'}</td>
                    <td>{[...L.employees, ...newEmps].find((e) => e.id === c.proposal.assigneeId)?.displayName ?? '—'}</td>
                    <td>{c.proposal.status === 'completed' ? 'Completed' : 'Active'}</td>
                    <td>
                      <Checkbox checked={c.proposal.isRefresh} onChange={(isRefresh) => choose(c.rowNumber, { isRefresh })} label={`Row ${c.rowNumber} is a refresh`} />
                    </td>
                    <td className="issues">
                      {c.errors.map((e) => (
                        <div key={e} className="err">
                          {e}
                        </div>
                      ))}
                      {c.warnings.map((w) => (
                        <div key={w} className="warn">
                          {w}
                        </div>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small">Invalid rows can’t be imported. Rows whose notes mention “refresh” are flagged but not classified until you check Refresh.</p>
        </div>
      )}
    </Modal>
  );
}
