import type { Row } from '../../domain/analytics';
import type { TrackerColumn } from '../../domain/columns';
import { effectiveScore } from '../../domain/scoring';
import type { CriterionId, CustomColumnType } from '../../domain/types';
import type { Lookups } from '../../state/hooks';
import { customSortValue } from '../../ui/CustomColumns';

/** How each proposal column looks and sorts. Names, order and visibility come from domain/columns. */

type SortValue = string | number | null;

interface View {
  width: number;
  align?: 'right' | 'center';
  sort?: (r: Row, L: Lookups) => SortValue;
}

const score = (id: CriterionId): View => ({
  width: 112,
  align: 'center',
  sort: (r, L) => effectiveScore(L.config.criteria.find((c) => c.id === id)!, r.p.complexity),
});
const flag = (v: boolean | null) => (v == null ? null : Number(v));

const VIEWS: Record<string, View> = {
  bpNumber: { width: 168, sort: (r) => r.p.bpNumber },
  assignee: { width: 150, sort: (r, L) => L.empById.get(r.p.assigneeId)?.displayName ?? '' },
  kickoff: { width: 142, sort: (r) => r.p.kickoffDate },
  planningStart: { width: 150, sort: (r) => r.p.planningStartDate },
  due: { width: 128, sort: (r) => r.p.dueDate },
  completed: { width: 156, sort: (r) => r.p.completedDate },
  part: { width: 150, sort: (r) => r.p.partNumber },
  lineItems: score('lineItems'),
  commodity: score('commodity'),
  supplier: score('supplier'),
  obsolescence: score('obsolescence'),
  otherEng: score('otherEng'),
  rangeBoms: { width: 104, align: 'center', sort: (r) => r.p.complexity.rangeBoms },
  weighted: { width: 132, align: 'right', sort: (r) => r.complexity.final },
  tier: { width: 150, sort: (r) => r.complexity.tier },
  notes: { width: 300, sort: (r) => r.p.notes.length },
  tags: { width: 220 },
  refresh: { width: 96, align: 'center', sort: (r) => (r.p.isRefresh ? 1 : 0) },
  status: { width: 116, sort: (r) => r.p.status },
  otdRaw: { width: 124, sort: (r) => flag(r.onTimeRaw) },
  otdAdj: { width: 146, sort: (r) => flag(r.onTimeAdjusted) },
  exception: { width: 210, sort: (r) => r.p.deliveryException?.reason ?? null },
  firstPass: { width: 160, sort: (r) => r.p.firstPass.status },
  leadTime: { width: 132, align: 'right', sort: (r) => r.leadTime },
  original: { width: 170, sort: (r) => r.p.originalId ?? null },
};

/** Default widths of custom columns, shared with the LTAs page. */
export const CUSTOM_WIDTH: Record<CustomColumnType, number> = { text: 190, number: 124, date: 136, select: 170, checkbox: 116 };

export const customAlign = (type: CustomColumnType) => (type === 'number' ? 'right' : type === 'checkbox' ? 'center' : undefined);

export const columnWidth = (c: TrackerColumn) => (c.custom ? CUSTOM_WIDTH[c.custom.type] : (VIEWS[c.key]?.width ?? 150));

export const columnAlign = (c: TrackerColumn) => (c.custom ? customAlign(c.custom.type) : VIEWS[c.key]?.align);

/** Sort value of a column, or undefined when it can't be sorted. */
export function columnSort(c: TrackerColumn, L: Lookups): ((r: Row) => SortValue) | undefined {
  const { custom } = c;
  if (custom) return (r) => customSortValue(custom, r.p.custom?.[custom.id]);
  const sort = VIEWS[c.key]?.sort;
  return sort && ((r) => sort(r, L));
}

/** Compare two sort values; blanks stay last in either direction. */
export function compareSort(a: SortValue, b: SortValue, dir: 1 | -1): number {
  if (a == null || b == null) return a == null ? (b == null ? 0 : 1) : -1;
  return (a < b ? -1 : a > b ? 1 : 0) * dir;
}
