import { columnsFor } from './columns';
import { isValidISO } from './dates';
import { computeComplexity, emptyComplexity, snapshotFrom } from './scoring';
import type { Category, CategoryId, ComplexityConfig, CustomColumn, CustomColumnType, CustomValue, Employee, FirstPass, Proposal, ProposalRound, Score, Tag, UntrackedField } from './types';

/**
 * Spreadsheet import: column mapping, validation, duplicate detection and refresh hints.
 * Nothing is committed until the user confirms the preview.
 */

export type ImportField =
  | 'bpNumber'
  | 'category'
  | 'assignee'
  | 'kickoff'
  | 'planningStart'
  | 'due'
  | 'completed'
  | 'part'
  | 'lineItems'
  | 'commodity'
  | 'supplier'
  | 'obsolescence'
  | 'otherEng'
  | 'rangeBoms'
  | 'notes'
  | 'tags'
  | 'refresh'
  | 'firstPass'
  | 'corrections'
  | 'correctionReason'
  | 'exception'
  | 'completedBy'
  | 'collaborators'
  | 'record'
  | 'ignore';

/** What a file column maps to: a standard field, an existing custom column, or a new custom column. */
export type MapTarget = ImportField | `custom:${string}` | 'new';

export const SCORE_FIELDS = ['lineItems', 'commodity', 'supplier', 'obsolescence', 'otherEng'] as const;

export const IMPORT_FIELDS: { key: ImportField; label: string; aliases: string[] }[] = [
  { key: 'bpNumber', label: 'B&P Number', aliases: ['b p', 'b p number', 'b p #', 'b p no', 'bp', 'bp number', 'bp #', 'bp no', 'bnp', 'bnp number', 'bnp #', 'bnp no', 'b and p', 'b and p number', 'proposal', 'proposal number', 'proposal #', 'proposal no', 'quote', 'quote number', 'quote #', 'rfq', 'rfq number', 'rfq #'] },
  { key: 'category', label: 'Proposal Category', aliases: ['category', 'proposal category', 'type'] },
  { key: 'assignee', label: 'Assigned To', aliases: ['assigned to', 'assignee', 'owner', 'analyst', 'assigned', 'assigned analyst', 'estimator', 'buyer', 'pricer', 'responsible', 'name', 'who', 'employee', 'person'] },
  { key: 'kickoff', label: 'Kickoff Date', aliases: ['kickoff', 'kickoff date', 'kick off', 'kick off date', 'start date', 'start', 'received', 'date received', 'received date', 'request date', 'requested', 'date requested', 'rfq received', 'rfq date', 'open date', 'date opened', 'assigned date', 'date assigned'] },
  { key: 'planningStart', label: 'Planning Start Date', aliases: ['planning start', 'planning start date', 'planning date'] },
  { key: 'due', label: 'Due Date', aliases: ['due', 'due date', 'date due', 'response due', 'proposal due', 'due to customer', 'deadline', 'need date'] },
  { key: 'completed', label: 'Date Completed', aliases: ['date completed', 'completed', 'completion date', 'completed date', 'date complete', 'complete date', 'completed on', 'date submitted', 'submitted', 'submitted date', 'submittal date', 'date sent', 'sent', 'finished', 'finish date', 'closed', 'date closed', 'close date'] },
  { key: 'part', label: 'Part Number', aliases: ['part number', 'part', 'pn', 'p n', 'part #', 'part no', 'part numbers', 'top level part', 'top level pn', 'nsn'] },
  { key: 'lineItems', label: 'Line Item Score', aliases: ['line item score', 'line items score', 'line items'] },
  { key: 'commodity', label: 'Commodity Group Score', aliases: ['commodity group score', 'commodity score', 'commodity'] },
  { key: 'supplier', label: 'New Supplier Score', aliases: ['new supplier score', 'supplier score', 'supplier'] },
  { key: 'obsolescence', label: 'Obsolescence Score', aliases: ['obsolescence score', 'obsolescence'] },
  { key: 'otherEng', label: 'Other Engineering Support Score', aliases: ['other engineering support score', 'other eng support score', 'other eng support', 'other eng score', 'other eng', 'other engineering score', 'other engineering'] },
  { key: 'rangeBoms', label: 'Range BOMs', aliases: ['range boms', 'range bom', 'ranges', 'range', 'range bom count', '# range boms', 'number of range boms'] },
  { key: 'notes', label: 'Notes', aliases: ['notes', 'note', 'comments', 'comment', 'status', 'remarks'] },
  { key: 'tags', label: 'Tags', aliases: ['tags', 'tag', 'labels'] },
  { key: 'refresh', label: 'Refresh', aliases: ['refresh', 'is refresh', 'refresh y n'] },
  { key: 'firstPass', label: 'First-Pass Accuracy', aliases: ['first pass', 'first pass accuracy', 'first pass accurate', 'fpa', 'accurate', 'accuracy'] },
  // The same answer asked the other way around: here Yes means it was not accurate.
  { key: 'corrections', label: 'Corrections Required', aliases: ['corrections', 'corrections required', 'corrections needed', 'correction required', 'needed corrections', 'required corrections', 'rework', 'rework required'] },
  { key: 'correctionReason', label: 'Correction Reason', aliases: ['correction reason', 'corrections reason', 'reason for correction', 'reason for corrections'] },
  { key: 'exception', label: 'Delivery Exception', aliases: ['delivery exception', 'on time exception', 'otd exception'] },
  { key: 'completedBy', label: 'Completed By', aliases: ['completed by', 'finished by', 'closed by'] },
  { key: 'collaborators', label: 'Collaborators', aliases: ['collaborators', 'collaborator', 'shared with'] },
  { key: 'record', label: 'Internal ID', aliases: ['internal id'] },
];

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9#]+/g, ' ').trim();

// Derived columns are recalculated from the scores, so they're never imported.
const DERIVED = ['weighted', 'weighted complexity', 'complexity', 'complexity score', 'complexity tier', 'tier', 'total', 'total score', 'lead time', 'on time', 'otd'];

/**
 * Match file headers to fields. Column titles don't have to match exactly: the tracker's own
 * headings win, then its custom columns by name, then exact aliases, then a header that contains an
 * alias (longest first). `renamed` holds headings changed on the tracker, by column key, so an
 * exported file imports again. With `tracker`, custom columns of other trackers come after aliases.
 */
export function autoMap(headers: string[], custom: CustomColumn[] = [], renamed: Record<string, string> = {}, tracker?: CategoryId): MapTarget[] {
  const used = new Set<string>();
  const out: MapTarget[] = headers.map(() => 'ignore');
  const ns = headers.map(norm);
  const own = new Map(Object.entries(renamed).map(([key, label]) => [norm(label), key]));
  // The tracker's own headings come first, so "Status" never takes the place of "Notes".
  ns.forEach((n, i) => {
    const key = own.get(n);
    const field = n ? IMPORT_FIELDS.find((f) => !used.has(f.key) && (key ? f.key === key : norm(f.label) === n)) : undefined;
    if (!field) return;
    used.add(field.key);
    out[i] = field.key;
  });
  // A column the team renamed that isn't imported (a calculated one) is left out, whatever its new name looks like.
  const skip = (n: string) => !n || DERIVED.includes(n) || own.has(n);
  // Pass 1: exact matches. A column the team made is meant by its name, even one like "Type".
  const take = (find: (n: string) => MapTarget | undefined) =>
    ns.forEach((n, i) => {
      const t = out[i] === 'ignore' && n ? find(n) : undefined;
      if (!t) return;
      used.add(t);
      out[i] = t;
    });
  const customNamed = (cols: CustomColumn[]) => (n: string) => {
    const c = own.has(n) ? undefined : cols.find((x) => !used.has(`custom:${x.id}`) && norm(x.name) === n);
    return c && (`custom:${c.id}` as const);
  };
  take(customNamed(tracker ? columnsFor(custom, tracker) : custom));
  take((n) => (skip(n) ? undefined : IMPORT_FIELDS.find((f) => !used.has(f.key) && f.aliases.includes(n))?.key));
  take(customNamed(custom));
  // Pass 2: the header contains a longer alias (e.g. "Date Completed (MM/DD)").
  ns.forEach((n, i) => {
    if (out[i] !== 'ignore' || skip(n) || DERIVED.some((d) => n === d || n.startsWith(`${d} `))) return;
    let best: { key: ImportField; len: number } | null = null;
    for (const f of IMPORT_FIELDS) {
      if (used.has(f.key)) continue;
      for (const a of f.aliases) if (a.length >= 4 && (` ${n} `).includes(` ${a} `) && (!best || a.length > best.len)) best = { key: f.key, len: a.length };
    }
    if (best) {
      used.add(best.key);
      out[i] = best.key;
    }
  });
  return out;
}

/** The proposal type a file or sheet name points to: its full name, or a word only that type uses. */
export function guessCategory(name: string, categories: Category[]): Category | undefined {
  const n = ` ${norm(name.replace(/\.[a-z]+$/i, ''))} `;
  const full = categories.filter((c) => n.includes(` ${norm(c.name)} `)).sort((a, b) => b.name.length - a.name.length)[0];
  if (full) return full;
  const hits = categories.filter((c) => norm(c.name).split(' ').some((w) => w.length > 3 && n.includes(` ${w} `)));
  return hits.length === 1 ? hits[0] : undefined;
}

/** Column titles of the blank template for a proposal type, using its own column names. */
export function templateHeaders(columns: { key: string; label: string; custom?: CustomColumn }[]): string[] {
  const importable = columns.filter((c) => c.custom || IMPORT_FIELDS.some((f) => f.key === c.key));
  const names = importable.map((c) => c.label);
  if (!importable.some((c) => c.key === 'firstPass')) names.push('First-Pass Accuracy');
  return names;
}

/** How many cells in a row look like known column titles. */
function headerScore(row: string[]): number {
  return row.filter((c) => {
    const n = norm(c);
    return n && IMPORT_FIELDS.some((f) => f.aliases.includes(n) || f.aliases.some((a) => a.length >= 4 && (` ${n} `).includes(` ${a} `)));
  }).length;
}

/** Older sheets often have a title or notes above the table: find the row that holds the column titles. */
export function detectHeaderRow(rows: string[][]): number {
  let best = -1;
  let bestScore = 0;
  rows.slice(0, 15).forEach((r, i) => {
    const sc = headerScore(r);
    if (sc > bestScore) {
      best = i;
      bestScore = sc;
    }
  });
  if (best >= 0) return best;
  const firstFilled = rows.findIndex((r) => r.filter((c) => c.trim()).length >= 2);
  return Math.max(0, firstFilled);
}

/** Drop blank rows and repeats of the header row (common when tables were pasted together). */
export function dataRows(rows: string[][], headerIndex: number): string[][] {
  return dataRowNumbers(rows, headerIndex).map((n) => rows[n - 1]);
}

/** Sheet row numbers (1-based) of the data rows, so the review matches what people see in Excel. */
export function dataRowNumbers(rows: string[][], headerIndex: number): number[] {
  const header = (rows[headerIndex] ?? []).map(norm).join('|');
  const out: number[] = [];
  rows.forEach((r, i) => {
    if (i > headerIndex && r.some((c) => c.trim()) && r.map(norm).join('|') !== header) out.push(i + 1);
  });
  return out;
}

/** Pick a type for a new custom column from its values. */
export function inferColumnType(values: string[]): CustomColumnType {
  const v = values.map((x) => x.trim()).filter(Boolean);
  if (!v.length) return 'text';
  if (v.every((x) => /^(y|n|yes|no|true|false|x)$/i.test(x))) return 'checkbox';
  if (v.every((x) => parseDate(x) !== 'invalid' && /\d/.test(x) && !/^\d{1,4}$/.test(x))) return 'date';
  if (v.every((x) => Number.isFinite(Number(x.replace(/[$,%\s]/g, ''))))) return 'number';
  const distinct = new Set(v.map((x) => x.toLowerCase()));
  if (distinct.size <= 8 && v.length >= distinct.size * 2) return 'select';
  return 'text';
}

/** Distinct choices for a new dropdown column, in first-seen order. */
export function distinctValues(values: string[]): string[] {
  const seen = new Map<string, string>();
  for (const x of values) {
    const t = x.trim();
    if (t && !seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
  }
  return [...seen.values()];
}

function parseCustom(col: CustomColumn, raw: string): CustomValue {
  const s = raw.trim();
  if (!s) return null;
  switch (col.type) {
    case 'checkbox':
      return /^(y|yes|true|x|1)$/i.test(s);
    case 'number': {
      const n = Number(s.replace(/[$,%\s]/g, ''));
      return Number.isFinite(n) ? n : null;
    }
    case 'date': {
      const d = parseDate(s);
      return d === 'invalid' ? null : d;
    }
    case 'select':
      return col.options.find((o) => o.toLowerCase() === s.toLowerCase()) ?? s;
    default:
      return s;
  }
}

function parseFirstPass(raw: string): FirstPass['status'] | null {
  const s = raw.trim().toLowerCase();
  if (!s || s === 'n/a' || s === 'na' || s === '-') return null;
  if (/^(y|yes|true|1|accurate|first.pass accurate|pass|ok)$/.test(s)) return 'accurate';
  if (/^(n|no|false|0|corrections?( required)?|fail|revised|rework)/.test(s)) return 'corrections';
  return null;
}

/** "N/A" in a file: the value was never tracked. */
const isNA = (s: string) => /^(n\/?a|-)$/i.test(s.trim());

/** A yes or no to "corrections required", or how many there were. */
function parseCorrections(raw: string): FirstPass['status'] | null {
  const s = raw.trim().toLowerCase();
  if (/^(y|yes|true|x|[1-9]\d*)$/.test(s)) return 'corrections';
  if (/^(n|no|none|false|0)$/.test(s)) return 'accurate';
  return parseFirstPass(raw);
}

/** The people named in a cell that can hold several. */
const splitNames = (raw: string) => raw.split(/[;|\n]/).map((x) => x.trim()).filter(Boolean);

/** Names in the people columns that don't match anyone on the team. */
export function unknownNames(rows: string[][], mapping: MapTarget[], employees: Employee[]): string[] {
  const cols = mapping.flatMap((m, i) => (m === 'assignee' || m === 'completedBy' || m === 'collaborators' ? [i] : []));
  const out = new Map<string, string>();
  for (const r of rows) {
    for (const i of cols) {
      const cell = (r[i] ?? '').trim();
      for (const v of mapping[i] === 'collaborators' ? splitNames(cell) : [cell]) if (v && !matchEmployee(v, employees) && !out.has(v.toLowerCase())) out.set(v.toLowerCase(), v);
    }
  }
  return [...out.values()];
}

function matchEmployee(v: string, employees: Employee[]): Employee | undefined {
  const n = v.trim().toLowerCase();
  if (!n) return undefined;
  // "Last, First" → "First Last"
  const flipped = n.includes(',') ? n.split(',').map((x) => x.trim()).reverse().join(' ') : n;
  const is = (x: string) => x.toLowerCase() === n || x.toLowerCase() === flipped;
  // The most exact kind of match that finds anyone decides. Two people there means it has to be asked.
  for (const test of [(e: Employee) => is(e.fullName), (e: Employee) => is(e.displayName), (e: Employee) => is(e.initials), (e: Employee) => e.fullName.toLowerCase().startsWith(flipped)]) {
    const hits = employees.filter(test);
    if (hits.length) return hits.length === 1 ? hits[0] : undefined;
  }
  return undefined;
}

/** Whether a name in a file could be more than one person on the team. */
export function isAmbiguousName(name: string, employees: Employee[]): boolean {
  const n = name.trim().toLowerCase();
  return !matchEmployee(name, employees) && employees.some((e) => [e.fullName, e.displayName, e.initials].some((x) => x.toLowerCase() === n) || e.fullName.toLowerCase().startsWith(n));
}

/** Accepts YYYY-MM-DD, M/D/YYYY, M/D/YY and Excel serial day numbers. */
export function parseDate(raw: string): string | null | 'invalid' {
  const s = raw.trim();
  if (!s) return null;
  if ((isValidISO as (x: unknown) => boolean)(s)) return s;
  const us = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
  if (us) {
    const y = us[3].length === 2 ? 2000 + Number(us[3]) : Number(us[3]);
    const iso = `${y}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`;
    return isValidISO(iso) ? iso : 'invalid';
  }
  const ymd = s.match(/^(\d{4})[/.](\d{1,2})[/.](\d{1,2})$/);
  if (ymd) {
    const iso = `${ymd[1]}-${ymd[2].padStart(2, '0')}-${ymd[3].padStart(2, '0')}`;
    return isValidISO(iso) ? iso : 'invalid';
  }
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(s)) * 86400000);
    return d.toISOString().slice(0, 10);
  }
  // "Mar 5, 2024", "5-Mar-24", "March 5 2024"
  if (/[a-z]/i.test(s)) {
    const m = s.match(/^(\d{1,2})[\s-]([a-z]{3,9})[\s-](\d{2}|\d{4})$/i);
    const t = Date.parse(m ? `${m[2]} ${m[1]} ${m[3].length === 2 ? `20${m[3]}` : m[3]}` : s);
    if (Number.isFinite(t)) {
      const d = new Date(t);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      return isValidISO(iso) ? iso : 'invalid';
    }
  }
  return 'invalid';
}

function parseScore(raw: string): Score | null | 'invalid' {
  const s = raw.trim();
  if (!s || isNA(s)) return null;
  const n = Number(s);
  return Number.isInteger(n) && n >= 1 && n <= 5 ? (n as Score) : 'invalid';
}

export interface ImportCandidate {
  rowNumber: number;
  proposal: Proposal;
  errors: string[];
  warnings: string[];
  /** Existing record with the same B&P and kickoff date. */
  duplicateOf: string | null;
  /** Existing records with the same B&P (refresh signal). */
  sameBnp: number;
  refreshHint: boolean;
  include: boolean;
}

export function buildCandidates(opts: {
  rows: string[][];
  /** Sheet row number for each row (defaults to header on row 1). */
  rowNumbers?: number[];
  mapping: MapTarget[];
  /** Custom columns targeted by the mapping (existing ones and any being created). */
  customColumns?: CustomColumn[];
  /** Unknown names resolved by the user: lowercase name → employee id, or 'skip'. */
  nameMap?: Record<string, string>;
  defaultFirstPass?: FirstPass['status'];
  defaultCategory: CategoryId;
  employees: Employee[];
  categories: Category[];
  tags: Tag[];
  existing: Proposal[];
  config: ComplexityConfig;
  actor: string;
  makeId: () => string;
  now: string;
}): ImportCandidate[] {
  const { rows, mapping, employees, categories, tags, existing } = opts;
  const findEmp = (v: string) => {
    const mapped = opts.nameMap?.[v.trim().toLowerCase()];
    if (mapped && mapped !== 'skip') return employees.find((e) => e.id === mapped);
    return matchEmployee(v, employees);
  };
  const has = (f: ImportField) => mapping.includes(f);
  const fileHasRange = has('rangeBoms');
  const customTargets = mapping
    .map((t, i) => ({ i, col: t.startsWith('custom:') ? opts.customColumns?.find((c) => `custom:${c.id}` === t) : undefined }))
    .filter((x): x is { i: number; col: CustomColumn } => !!x.col);
  const findCat = (v: string) => {
    const n = norm(v);
    // Names before ids: a type keeps its id when it is renamed, so an id can read like another type's name.
    const exact = categories.find((c) => c.name.trim().toLowerCase() === v.trim().toLowerCase()) ?? categories.find((c) => norm(c.name) === n) ?? categories.find((c) => c.id === v.trim());
    if (exact) return exact;
    // "Nuclear" for "Commercial Nuclear", as long as only one type could be meant.
    const partial = categories.filter((c) => ` ${norm(c.name)} `.includes(` ${n} `));
    return partial.length === 1 ? partial[0] : undefined;
  };
  const out: ImportCandidate[] = [];
  /** The Internal ID in the file of each candidate that has one. */
  const records = new Map<string, string>();
  const seenInFile = new Map<string, number>();

  rows.forEach((cells, i) => {
    const get = (f: ImportField) => {
      const idx = (mapping as string[]).indexOf(f);
      return idx >= 0 ? (cells[idx] ?? '').trim() : '';
    };
    const errors: string[] = [];
    const warnings: string[] = [];
    const bpNumber = get('bpNumber');
    if (!bpNumber) errors.push('Missing B&P number');
    const catRaw = get('category');
    const cat = catRaw ? findCat(catRaw) : categories.find((c) => c.id === opts.defaultCategory);
    if (!cat) errors.push(`Unknown category “${catRaw}”`);
    const empRaw = get('assignee');
    const emp = findEmp(empRaw);
    const skipped = !!empRaw && opts.nameMap?.[empRaw.toLowerCase()] === 'skip';
    if (!empRaw) errors.push('Missing Assigned To');
    else if (skipped) warnings.push(`“${empRaw}” set to skip — not imported`);
    else if (!emp) errors.push(isAmbiguousName(empRaw, employees) ? `More than one person matches “${empRaw}”` : `Unknown employee “${empRaw}”`);

    const date = (f: ImportField, label: string) => {
      const v = parseDate(get(f));
      if (v === 'invalid') {
        errors.push(`Invalid ${label} “${get(f)}”`);
        return null;
      }
      return v;
    };
    const kickoff = date('kickoff', 'kickoff date');
    const planning = date('planningStart', 'planning start date');
    const due = date('due', 'due date');
    const completed = date('completed', 'completion date');
    if (!kickoff && has('kickoff')) warnings.push('No kickoff date — excluded from demand trends');
    if (!due && has('due')) warnings.push('No due date — excluded from on-time delivery');
    if (kickoff && completed && completed < kickoff) errors.push('Completion date is before kickoff');
    if (cat?.usesPlanningStart && !planning && has('planningStart')) warnings.push('No planning start date — lead time cannot be calculated');

    const complexity = emptyComplexity();
    for (const k of ['lineItems', 'commodity', 'supplier', 'obsolescence', 'otherEng'] as const) {
      const s = parseScore(get(k));
      if (s === 'invalid') warnings.push(`${IMPORT_FIELDS.find((f) => f.key === k)!.label} “${get(k)}” is not 1–5 — left unscored`);
      else complexity.scores[k] = s;
    }
    const rb = get('rangeBoms');
    if (rb && !isNA(rb)) {
      const n = Number(rb);
      if (Number.isFinite(n) && n >= 0) complexity.rangeBoms = Math.floor(n);
      else warnings.push(`Range BOMs “${rb}” is not a number`);
    }
    // Only the scores this proposal type uses.
    const criteria = cat?.criteria ?? SCORE_FIELDS;
    const missingScores = criteria.filter((k) => complexity.scores[k] == null).length;
    const isDone = !!completed;
    // Completed work with no scores at all never tracked complexity (older sheets): N/A, not "unscored".
    const untracked: UntrackedField[] = [];
    if (isDone && missingScores === criteria.length) untracked.push('complexity');
    if (isDone && complexity.rangeBoms == null && (!fileHasRange || isNA(rb) || untracked.includes('complexity'))) untracked.push('rangeBoms');
    const fpRaw = get('firstPass') || get('corrections');
    const fp = get('firstPass') ? parseFirstPass(fpRaw) : parseCorrections(fpRaw);
    if (fpRaw && !fp && !isNA(fpRaw)) warnings.push(`First-pass “${fpRaw}” not recognized — marked N/A`);
    if (isDone && !fp) untracked.push('firstPass');
    if (missingScores > 0 && missingScores < criteria.length) warnings.push(`${missingScores} complexity score${missingScores > 1 ? 's' : ''} missing — assessment incomplete`);
    const person = (name: string) => {
      const e = findEmp(name);
      if (!e && opts.nameMap?.[name.toLowerCase()] !== 'skip') warnings.push(`“${name}” is not on the team — left out`);
      return e?.id;
    };
    const byRaw = get('completedBy');
    const completedBy = (byRaw && person(byRaw)) || emp?.id || null;
    const collaboratorIds = [...new Set(splitNames(get('collaborators')).map(person))].filter((x): x is string => !!x && x !== (isDone ? completedBy : emp?.id));
    const exception = get('exception');
    const correctionReason = get('correctionReason');
    const record = get('record');
    const custom: Record<string, CustomValue> = {};
    for (const { i: ci, col } of customTargets) {
      const v = parseCustom(col, cells[ci] ?? '');
      if (v != null) custom[col.id] = v;
    }

    const notesText = get('notes');
    const tagNames = get('tags')
      .split(/[;|,]/)
      .map((t) => t.trim())
      .filter(Boolean);
    const tagIds = tagNames.map((n) => tags.find((t) => t.name.toLowerCase() === n.toLowerCase())?.id).filter((x): x is string => !!x);
    if (tagNames.length > tagIds.length) warnings.push(`${tagNames.length - tagIds.length} unknown tag(s) ignored`);
    const refreshCol = get('refresh').toLowerCase();
    const explicitRefresh = ['yes', 'y', 'true', '1', 'refresh'].includes(refreshCol) || tagIds.includes('tag-refresh');
    const refreshHint = !explicitRefresh && /refresh/i.test(notesText);

    const sameBnp = bpNumber ? existing.filter((p) => p.bpNumber.toLowerCase() === bpNumber.toLowerCase()) : [];
    // Same B&P *and* same kickoff date = duplicate. A repeated B&P alone may be a refresh.
    const dup = kickoff ? sameBnp.find((p) => p.kickoffDate === kickoff || p.rounds?.some((r) => r.kickoffDate === kickoff)) ?? null : null;
    if (dup) warnings.push('Matches an existing record (same B&P and kickoff) — skipped by default');
    else if (sameBnp.length) warnings.push(`B&P already exists (${sameBnp.length} record${sameBnp.length > 1 ? 's' : ''}) — imported as a separate record`);
    const fileKey = `${bpNumber.toLowerCase()}|${kickoff}`;
    let inFileDup = false;
    if (bpNumber && kickoff && seenInFile.has(fileKey)) {
      inFileDup = true;
      warnings.push(`Same B&P and kickoff as file row ${seenInFile.get(fileKey)} — skipped by default`);
    } else if (bpNumber && kickoff) seenInFile.set(fileKey, (opts.rowNumbers?.[i] ?? i + 2));
    if (refreshHint) warnings.push('Notes mention “refresh” — confirm whether this is a refresh');

    const isCompleted = !!completed;
    const id = opts.makeId();
    const proposal: Proposal = {
      id,
      bpNumber,
      category: cat?.id ?? opts.defaultCategory,
      assigneeId: emp?.id ?? '',
      order: 0,
      status: isCompleted ? 'completed' : 'active',
      kickoffDate: kickoff,
      planningStartDate: cat?.usesPlanningStart ? planning : null,
      dueDate: due,
      completedDate: completed,
      collaboratorIds,
      rounds: [],
      checklist: [],
      completedBy: isCompleted ? completedBy : null,
      partNumber: get('part'),
      tagIds,
      isRefresh: explicitRefresh,
      originalId: null,
      complexity,
      complexitySnapshot: null,
      firstPass: { status: fp ?? opts.defaultFirstPass ?? 'accurate', ...(correctionReason && fp === 'corrections' && { reason: correctionReason }) },
      deliveryException: exception && isCompleted && !isNA(exception) ? { reason: exception, recordedAt: opts.now, recordedBy: opts.actor } : null,
      untracked,
      ...(Object.keys(custom).length ? { custom } : {}),
      notes: notesText ? [{ id: `${id}-n1`, at: opts.now, author: opts.actor, text: notesText, pinned: false }] : [],
      activity: [{ id: `${id}-a1`, at: opts.now, actor: opts.actor, type: 'imported', summary: `Imported from spreadsheet (row ${(opts.rowNumbers?.[i] ?? i + 2)})` }],
      createdAt: opts.now,
      updatedAt: opts.now,
      source: 'import',
    };
    if (isCompleted && cat && !untracked.includes('complexity')) proposal.complexitySnapshot = snapshotFrom(computeComplexity(complexity, opts.config, cat), opts.now);
    if (explicitRefresh) {
      const orig = sameBnp.filter((p) => p.status === 'completed').sort((a, b) => (b.completedDate ?? '').localeCompare(a.completedDate ?? ''))[0];
      proposal.originalId = orig?.id ?? null;
    }
    if (record) records.set(id, record);
    out.push({ rowNumber: (opts.rowNumbers?.[i] ?? i + 2), proposal, errors, warnings, duplicateOf: dup?.id ?? null, sameBnp: sameBnp.length, refreshHint, include: errors.length === 0 && !dup && !inFileDup && !skipped });
  });
  return foldRounds(out, records, opts.now);
}

/**
 * The full export has a row for each round of a proposal, oldest first, sharing an Internal ID. Put
 * them back together: the last row is the proposal and the finished ones before it its earlier rounds.
 */
function foldRounds(list: ImportCandidate[], records: Map<string, string>, now: string): ImportCandidate[] {
  const groups = new Map<string, ImportCandidate[]>();
  for (const c of list) {
    const id = records.get(c.proposal.id);
    if (id) groups.set(id, [...(groups.get(id) ?? []), c]);
  }
  const folded = new Set<ImportCandidate>();
  const replaced = new Map<ImportCandidate, ImportCandidate>();
  for (const group of groups.values()) {
    const last = group[group.length - 1];
    const earlier = group.slice(0, -1);
    if (!earlier.length || earlier.some((c) => c.proposal.status !== 'completed' || c.proposal.bpNumber !== last.proposal.bpNumber)) continue;
    const rounds = earlier.map(({ proposal: p }): ProposalRound => ({
      isRefresh: p.isRefresh,
      kickoffDate: p.kickoffDate,
      planningStartDate: p.planningStartDate,
      dueDate: p.dueDate,
      completedDate: p.completedDate,
      completedBy: p.completedBy,
      collaboratorIds: p.collaboratorIds,
      partNumber: p.partNumber,
      complexity: p.complexity,
      complexitySnapshot: p.complexitySnapshot,
      firstPass: p.firstPass,
      deliveryException: p.deliveryException,
      untracked: p.untracked ?? [],
      archivedAt: now,
    }));
    const note = (c: ImportCandidate) => (x: string) => `Earlier round (row ${c.rowNumber}): ${x}`;
    earlier.forEach((c) => folded.add(c));
    replaced.set(last, {
      ...last,
      proposal: { ...last.proposal, rounds },
      errors: [...last.errors, ...earlier.flatMap((c) => c.errors.map(note(c)))],
      warnings: [...last.warnings, ...earlier.flatMap((c) => c.warnings.map(note(c)))],
      duplicateOf: last.duplicateOf ?? earlier.find((c) => c.duplicateOf)?.duplicateOf ?? null,
      include: group.every((c) => c.include),
    });
  }
  return list.filter((c) => !folded.has(c)).map((c) => replaced.get(c) ?? c);
}
