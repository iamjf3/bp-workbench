import type { ReactNode } from 'react';
import type { TrackerColumn } from '../../domain/columns';
import { fmtDate } from '../../domain/dates';
import { countsTowardGoal, goalChecked, isLongTerm, isLta, personName, roleOf, termLabel, termMonths, underMinimum, type LtaStatus } from '../../domain/lta';
import type { Agreement } from '../../domain/types';
import type { Lookups } from '../../state/hooks';
import { customCsvValue, customSortValue, formatCustom } from '../../ui/CustomColumns';
import { FileRef, LtaBadge, LtaStatusPill, OffGoalChip, PeopleStack, PersonName, ShortTermChip } from '../../ui/LtaParts';
import { CUSTOM_WIDTH, customAlign } from '../tracker/columnView';

/**
 * How each price agreement column looks, sorts and exports. Names, order and visibility come from
 * domain/columns; a new standard column needs an entry there and one here.
 */

type SortValue = string | number | null;

interface LtaContext {
  L: Lookups;
  statusOf: (a: Agreement) => LtaStatus;
}

interface View {
  width: number;
  cell: (a: Agreement, status: LtaStatus) => ReactNode;
  /** Full text shown on hover when the cell may be cut off. */
  title?: (a: Agreement, L: Lookups) => string;
  className?: string;
  sort?: (a: Agreement, x: LtaContext) => SortValue;
  csv: (a: Agreement, x: LtaContext) => string;
}

const STATUS_TEXT: Record<LtaStatus, string> = { active: 'Active', expiring: 'Expiring soon', expired: 'Expired' };
const STATUS_RANK: Record<LtaStatus, number> = { expired: 0, expiring: 1, active: 2 };
const ownerRole = (a: Agreement) => roleOf(a.owner)?.label ?? 'Team';

const VIEWS: Record<string, View> = {
  supplier: {
    width: 260,
    title: (a) => a.supplier,
    cell: (a) => (
      <span className="lta-supplier">
        <b>{a.supplier}</b>
        {underMinimum(a) && <ShortTermChip />}
        {isLta(a) && !goalChecked(a) && <OffGoalChip />}
        {a.source === 'seed' && <span className="sample-chip">Sample</span>}
      </span>
    ),
    sort: (a) => a.supplier.toLowerCase(),
    csv: (a) => a.supplier,
  },
  parts: { width: 180, cell: (a) => <PartList parts={a.partNumbers} />, sort: (a) => a.partNumbers[0] ?? null, csv: (a) => a.partNumbers.join('; ') },
  program: { width: 140, title: (a) => a.program ?? '', cell: (a) => a.program || <span className="blank">—</span>, sort: (a) => a.program?.toLowerCase() || null, csv: (a) => a.program ?? '' },
  lta: { width: 96, cell: (a) => (isLta(a) ? <LtaBadge manual={!isLongTerm(a)} /> : <span className="blank">—</span>), sort: (a) => (isLta(a) ? (isLongTerm(a) ? 2 : 1) : 0), csv: (a) => (isLta(a) ? 'Yes' : 'No') },
  owner: {
    width: 140,
    title: (a, L) => personName(a.owner, L.empById),
    cell: (a) => <PersonName person={a.owner} />,
    sort: (a, { L }) => personName(a.owner, L.empById).toLowerCase(),
    csv: (a, { L }) => personName(a.owner, L.empById),
  },
  collaborators: { width: 132, cell: (a) => <PeopleStack people={a.collaborators} />, sort: (a) => a.collaborators.length, csv: (a, { L }) => a.collaborators.map((p) => personName(p, L.empById)).join('; ') },
  signed: { width: 126, cell: (a) => fmtDate(a.signedDate, true), sort: (a) => a.signedDate, csv: (a) => a.signedDate },
  expires: {
    width: 200,
    className: 'lta-expires',
    cell: (a, status) => (
      <>
        {a.expiresDate ? <span>{fmtDate(a.expiresDate, true)}</span> : <span className="muted">No end date</span>}
        {status !== 'active' && <LtaStatusPill a={a} size="sm" />}
      </>
    ),
    sort: (a) => a.expiresDate,
    csv: (a) => a.expiresDate ?? '',
  },
  term: { width: 110, cell: (a) => termLabel(a), sort: (a) => termMonths(a) ?? 1e6, csv: (a) => termLabel(a) },
  file: { width: 170, cell: (a) => <FileRef value={a.fileRef} />, sort: (a) => a.fileRef.toLowerCase() || null, csv: (a) => a.fileRef },
  notes: { width: 168, className: 'muted', title: (a) => a.notes, cell: (a) => a.notes || '—', csv: (a) => a.notes },
  ownerRole: { width: 160, cell: ownerRole, sort: ownerRole, csv: ownerRole },
  status: { width: 160, cell: (a) => <LtaStatusPill a={a} size="sm" />, sort: (a, { statusOf }) => STATUS_RANK[statusOf(a)], csv: (a, { statusOf }) => STATUS_TEXT[statusOf(a)] },
  inGoal: { width: 160, cell: (a) => (countsTowardGoal(a) ? 'Yes' : 'No'), sort: (a) => Number(countsTowardGoal(a)), csv: (a) => (countsTowardGoal(a) ? 'Yes' : 'No') },
};

export const ltaColumnWidth = (c: TrackerColumn) => (c.custom ? CUSTOM_WIDTH[c.custom.type] : (VIEWS[c.key]?.width ?? 150));
export const ltaColumnAlign = (c: TrackerColumn) => (c.custom ? customAlign(c.custom.type) : undefined);

export function ltaColumnSort(c: TrackerColumn, x: LtaContext): ((a: Agreement) => SortValue) | undefined {
  const { custom } = c;
  if (custom) return (a) => customSortValue(custom, a.custom?.[custom.id]);
  const sort = VIEWS[c.key]?.sort;
  return sort && ((a) => sort(a, x));
}

export function ltaCsvValue(c: TrackerColumn, a: Agreement, x: LtaContext): string | number {
  return c.custom ? customCsvValue(c.custom, a.custom?.[c.custom.id]) : (VIEWS[c.key]?.csv(a, x) ?? '');
}

export function LtaCell({ column, a, L, status }: { column: TrackerColumn; a: Agreement; L: Lookups; status: LtaStatus }) {
  const align = ltaColumnAlign(column);
  if (column.custom) {
    const text = formatCustom(column.custom, a.custom?.[column.custom.id] ?? null);
    return (
      <td className={align && `al-${align}`} title={text || undefined}>
        {text || <span className="blank">—</span>}
      </td>
    );
  }
  const view = VIEWS[column.key];
  if (!view) return <td />;
  return (
    <td className={column.fixed ? 'sticky-col bp-col' : view.className} title={view.title?.(a, L) || undefined}>
      {view.cell(a, status)}
    </td>
  );
}

export function PartList({ parts }: { parts: string[] }) {
  return (
    <span className="part-list" title={parts.join('\n')}>
      {parts.slice(0, 1).map((p) => (
        <span key={p} className="part-chip mono">
          {p}
        </span>
      ))}
      {parts.length > 1 && <span className="part-more">+{parts.length - 1}</span>}
    </span>
  );
}
