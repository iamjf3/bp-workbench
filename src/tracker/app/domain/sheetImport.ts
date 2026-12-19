import { parseDate } from './importer';
import { agreementIssues, fromEmployee, parsePartNumbers, parseYesNo, personKey } from './lta';
import { sourceIssues, sourceKey } from './sources';
import type { Agreement, AltSource, Employee, ISODate, LtaPerson } from './types';

/**
 * Spreadsheet import for price agreements and alternate sources. Columns are found by their
 * heading, whatever the order or capitals, and every row is checked with the same rules as the
 * editor before anything is added.
 */

export interface SheetField {
  key: string;
  label: string;
  aliases: string[];
  required?: boolean;
}

export interface ImportRow<T> {
  /** Row number in the sheet (1-based), as people see it in Excel. */
  row: number;
  /** What the row describes, for the preview. */
  label: string;
  values: T[];
  errors: string[];
}

export interface ImportPlan<T> {
  rows: ImportRow<T>[];
  /** Labels of the columns found and of required ones that are missing. */
  found: string[];
  missing: string[];
}

const norm = (v: string) => v.toLowerCase().replace(/[^a-z0-9#]+/g, ' ').trim();

/** Column index for each field, or -1. The first heading that matches wins. */
export function matchHeaders(headers: string[], fields: SheetField[]): Record<string, number> {
  const heads = headers.map(norm);
  const out: Record<string, number> = {};
  const used = new Set<number>();
  for (const f of fields) {
    const names = [f.label, ...f.aliases].map(norm);
    const i = heads.findIndex((h, j) => !used.has(j) && names.includes(h));
    out[f.key] = i;
    if (i >= 0) used.add(i);
  }
  return out;
}

/** The row holding the column headings: the one in the first 15 that matches the most fields. */
export function headerRow(rows: string[][], fields: SheetField[]): number {
  let best = 0;
  let score = 0;
  rows.slice(0, 15).forEach((r, i) => {
    const n = Object.values(matchHeaders(r, fields)).filter((x) => x >= 0).length;
    if (n > score) {
      best = i;
      score = n;
    }
  });
  return best;
}

/** The data rows under the headings, with their sheet row numbers. Blank rows are skipped. */
function body(rows: string[][], fields: SheetField[]) {
  const h = headerRow(rows, fields);
  const cols = matchHeaders(rows[h] ?? [], fields);
  const data = rows
    .map((r, i) => ({ r, row: i + 1 }))
    .slice(h + 1)
    .filter(({ r }) => r.some((c) => String(c ?? '').trim()));
  const cell = (r: string[], key: string) => (cols[key] >= 0 ? String(r[cols[key]] ?? '').trim() : '');
  return {
    data,
    cell,
    found: fields.filter((f) => cols[f.key] >= 0).map((f) => f.label),
    missing: fields.filter((f) => f.required && cols[f.key] < 0).map((f) => f.label),
  };
}

function dateCell(raw: string, label: string, errors: string[]): ISODate | null {
  const d = parseDate(raw);
  if (d === 'invalid') {
    errors.push(`${label} “${raw}” isn’t a date.`);
    return null;
  }
  return d;
}

/* ───────── Price Agreements ───────── */

export const AGREEMENT_FIELDS: SheetField[] = [
  { key: 'supplier', label: 'Supplier', aliases: ['supplier name', 'vendor', 'vendor name'], required: true },
  { key: 'parts', label: 'Part numbers', aliases: ['part number', 'part numbers', 'parts', 'part', 'pn', 'p n', 'part no', 'part #'], required: true },
  { key: 'received', label: 'Received', aliases: ['received date', 'date received', 'signed', 'signed date', 'date signed', 'start', 'start date', 'date made', 'effective date'], required: true },
  { key: 'expires', label: 'Expires', aliases: ['expiration', 'expiration date', 'expiry', 'expiry date', 'end', 'end date', 'valid through', 'valid until'] },
  { key: 'program', label: 'Program', aliases: ['programs', 'program name'] },
  { key: 'owner', label: 'Owner', aliases: ['owned by'] },
  { key: 'file', label: 'File', aliases: ['where saved', 'link', 'folder', 'file location', 'location', 'path'] },
  { key: 'notes', label: 'Notes', aliases: ['note', 'comments', 'comment'] },
  { key: 'lta', label: 'LTA', aliases: ['is lta', 'long term', 'long term agreement'] },
];

/** A price agreement ready for the store (see store.saveAgreement). */
export type AgreementInput = Omit<Agreement, 'id' | 'createdAt' | 'updatedAt' | 'createdBy' | 'source'>;

export function planAgreements(
  rows: string[][],
  ctx: { employees: Employee[]; agreements: Agreement[]; me: LtaPerson | null },
): ImportPlan<AgreementInput> {
  const { data, cell, found, missing } = body(rows, AGREEMENT_FIELDS);
  const known = new Map<string, LtaPerson>();
  for (const a of ctx.agreements) for (const p of [a.owner, ...a.collaborators]) if (!p.employeeId) known.set(personKey(p), p);
  const person = (name: string): LtaPerson | null => {
    const n = name.replace(/\s+/g, ' ').trim();
    if (!n) return ctx.me;
    const lower = n.toLowerCase();
    const emp = ctx.employees.find((e) => e.displayName.toLowerCase() === lower || e.fullName.toLowerCase() === lower);
    if (emp) return fromEmployee(emp);
    return known.get(`name:${lower}`) ?? { employeeId: null, name: n, role: 'scpm' };
  };
  return {
    found,
    missing,
    rows: missing.length
      ? []
      : data.map(({ r, row }) => {
          const errors: string[] = [];
          const supplier = cell(r, 'supplier');
          const partNumbers = parsePartNumbers(cell(r, 'parts'));
          const signedDate = dateCell(cell(r, 'received'), 'Received', errors);
          const expiresDate = dateCell(cell(r, 'expires'), 'Expires', errors);
          const lta = parseYesNo(cell(r, 'lta'));
          if (lta === null) errors.push(`LTA should be yes or no, not “${cell(r, 'lta')}”.`);
          const owner = person(cell(r, 'owner'));
          // A received date that isn't a date was already reported.
          const badDate = !signedDate && !!cell(r, 'received');
          errors.push(...agreementIssues({ supplier, partNumbers, owner, signedDate, expiresDate }).filter((e) => !(badDate && e.includes('received'))));
          const program = cell(r, 'program');
          const value: AgreementInput = {
            supplier,
            partNumbers,
            owner: owner ?? { employeeId: null, name: '' },
            collaborators: [],
            signedDate: signedDate ?? '',
            expiresDate,
            ...(lta && { lta: true }),
            ...(program && { program }),
            fileRef: cell(r, 'file'),
            notes: cell(r, 'notes'),
          };
          return { row, label: [supplier || 'No supplier', partNumbers.join(', ')].filter(Boolean).join(' · '), values: errors.length ? [] : [value], errors };
        }),
  };
}

/* ───────── Alternate Sources ───────── */

export const SOURCE_FIELDS: SheetField[] = [
  { key: 'part', label: 'Part number', aliases: ['part numbers', 'part', 'parts', 'pn', 'p n', 'part no', 'part #'], required: true },
  { key: 'supplier', label: 'Supplier', aliases: ['suppliers', 'supplier name', 'source', 'sources', 'vendor', 'alternate source', 'approved source'], required: true },
  { key: 'date', label: 'Date added', aliases: ['date', 'added', 'added on', 'approved', 'approved date', 'date approved'] },
  { key: 'notes', label: 'Notes', aliases: ['note', 'comments', 'comment'] },
];

export type SourceInput = Pick<AltSource, 'partNumber' | 'supplier' | 'addedDate' | 'notes'>;

/** One row can list several parts (comma, semicolon or line) and several suppliers (semicolon or line). */
export function planSources(rows: string[][], ctx: { sources: AltSource[]; today: ISODate }): ImportPlan<SourceInput> {
  const { data, cell, found, missing } = body(rows, SOURCE_FIELDS);
  const taken = new Set(ctx.sources.map(sourceKey));
  return {
    found,
    missing,
    rows: missing.length
      ? []
      : data.map(({ r, row }) => {
          const errors: string[] = [];
          const parts = parsePartNumbers(cell(r, 'part'));
          const suppliers = [...new Set(cell(r, 'supplier').split(/[;\n]+/).map((s) => s.trim()).filter(Boolean))];
          const addedDate = dateCell(cell(r, 'date'), 'Date', errors) ?? ctx.today;
          const notes = cell(r, 'notes');
          const values: SourceInput[] = [];
          if (!parts.length) errors.push('Add the part number.');
          if (!suppliers.length) errors.push('Add the supplier.');
          for (const partNumber of parts)
            for (const supplier of suppliers) {
              const v = { partNumber, supplier, addedDate, notes };
              const issues = sourceIssues(v, []);
              if (issues.length) errors.push(...issues);
              else if (taken.has(sourceKey(v))) errors.push(`${supplier} is already listed for ${partNumber}.`);
              else {
                taken.add(sourceKey(v));
                values.push(v);
              }
            }
          return { row, label: [parts.join(', ') || 'No part number', suppliers.join(', ')].filter(Boolean).join(' · '), values: errors.length ? [] : values, errors };
        }),
  };
}
