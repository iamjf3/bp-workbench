import type { Category, ColumnLayout, CriterionId, CustomColumn, CustomValue } from './types';

/**
 * Tracker columns. A tracker is a proposal type's tab or the Price Agreements page. Each has a list of
 * standard columns plus the team's custom ones; a saved ColumnLayout holds only what was changed
 * (names, order, visibility), so new columns and new proposal types work without any setup.
 *
 * Everything here is pure: the table header, the Columns menu and Configuration all use it.
 */

/** Tracker id of the Price Agreements page (once the LTAs page). Proposal trackers use their category id. */
export const LTA_TRACKER = '__ltas';

export interface ColumnSpec {
  key: string;
  label: string;
  /** Off until someone turns it on. */
  optional?: boolean;
  /** Always first and always visible (it identifies the row). */
  fixed?: boolean;
  /** Set for team-defined columns. */
  custom?: CustomColumn;
}

export interface TrackerColumn extends ColumnSpec {
  /** Name before it was changed. */
  standardLabel: string;
  visible: boolean;
}

export const EMPTY_LAYOUT: ColumnLayout = { order: [], hidden: [], shown: [], labels: {} };

/** Whether a search (lowercase) matches something typed in a custom column. */
export function searchCustom(values: Record<string, CustomValue> | undefined, columns: CustomColumn[], q: string): boolean {
  return !!values && columns.some((c) => c.type !== 'checkbox' && values[c.id] != null && String(values[c.id]).toLowerCase().includes(q));
}

export const customKey = (id: string) => `cc:${id}`;

const SCORE_LABELS: Record<CriterionId, string> = {
  lineItems: 'Line Item Score',
  commodity: 'Commodity Group Score',
  supplier: 'New Supplier Score',
  obsolescence: 'Obsolescence Score',
  otherEng: 'Other Eng. Support Score',
};

/** Standard columns for a proposal type, from its own settings. */
export function proposalColumns(cat: Pick<Category, 'usesPlanningStart' | 'rangeBomsApply' | 'criteria'>): ColumnSpec[] {
  return [
    { key: 'bpNumber', label: 'B&P Number', fixed: true },
    { key: 'assignee', label: 'Assigned To' },
    { key: 'kickoff', label: 'Kickoff Date' },
    ...(cat.usesPlanningStart ? [{ key: 'planningStart', label: 'Planning Start Date' }] : []),
    { key: 'due', label: 'Due Date' },
    { key: 'completed', label: 'Date Completed' },
    { key: 'part', label: 'Part Number' },
    ...cat.criteria.map((id) => ({ key: id, label: SCORE_LABELS[id] })),
    ...(cat.rangeBomsApply ? [{ key: 'rangeBoms', label: 'Range BOMs' }] : []),
    { key: 'weighted', label: 'Weighted Complexity' },
    { key: 'tier', label: 'Complexity Tier' },
    { key: 'notes', label: 'Notes' },
    { key: 'tags', label: 'Tags', optional: true },
    { key: 'refresh', label: 'Refresh', optional: true },
    { key: 'status', label: 'Status', optional: true },
    { key: 'otdRaw', label: 'On Time (Raw)', optional: true },
    { key: 'otdAdj', label: 'On Time (Adjusted)', optional: true },
    { key: 'exception', label: 'Delivery Exception', optional: true },
    { key: 'firstPass', label: 'First-Pass Accuracy', optional: true },
    { key: 'leadTime', label: 'Lead Time (days)', optional: true },
    { key: 'original', label: 'Original Proposal', optional: true },
  ];
}

export const LTA_COLUMNS: ColumnSpec[] = [
  { key: 'supplier', label: 'Supplier', fixed: true },
  { key: 'parts', label: 'Part numbers' },
  { key: 'program', label: 'Program' },
  { key: 'lta', label: 'LTA' },
  { key: 'owner', label: 'Owner' },
  { key: 'collaborators', label: 'Collaborators' },
  { key: 'signed', label: 'Received' },
  { key: 'expires', label: 'Expires' },
  { key: 'term', label: 'Term' },
  { key: 'file', label: 'Where saved' },
  { key: 'notes', label: 'Notes' },
  { key: 'ownerRole', label: 'Owner role', optional: true },
  { key: 'status', label: 'Status', optional: true },
  { key: 'inGoal', label: 'Counts toward goal', optional: true },
];

/** Custom columns on a tracker, in their configured order. */
export function columnsFor(cols: CustomColumn[], tracker: string): CustomColumn[] {
  return cols.filter((c) => (c.categories.length ? c.categories.includes(tracker) : tracker !== LTA_TRACKER));
}

/** Every column a tracker can show, in the standard order: standard, then custom, then the optional extras. */
export function trackerSpecs(tracker: string, category: Category | undefined, custom: CustomColumn[]): ColumnSpec[] {
  const standard = tracker === LTA_TRACKER ? LTA_COLUMNS : category ? proposalColumns(category) : [];
  const own = columnsFor(custom, tracker).map((c): ColumnSpec => ({ key: customKey(c.id), label: c.name, custom: c }));
  return [...standard.filter((s) => !s.optional), ...own, ...standard.filter((s) => s.optional)];
}

/** Apply a saved layout. Columns it doesn't mention go right after the column they normally follow. */
export function resolveColumns(specs: ColumnSpec[], layout: ColumnLayout = EMPTY_LAYOUT): TrackerColumn[] {
  const byKey = new Map(specs.map((s) => [s.key, s]));
  const keys = [...new Set(layout.order)].filter((k) => byKey.has(k) && !byKey.get(k)!.fixed);
  if (!keys.length) keys.push(...specs.filter((s) => !s.fixed).map((s) => s.key));
  else {
    const placed = new Set(keys);
    specs.forEach((s, i) => {
      if (s.fixed || placed.has(s.key)) return;
      let before = i - 1;
      while (before >= 0 && !placed.has(specs[before].key)) before--;
      keys.splice(before < 0 ? 0 : keys.indexOf(specs[before].key) + 1, 0, s.key);
      placed.add(s.key);
    });
  }
  return [...specs.filter((s) => s.fixed), ...keys.map((k) => byKey.get(k)!)].map((s) => ({
    ...s,
    standardLabel: s.label,
    label: (!s.custom && layout.labels[s.key]) || s.label,
    visible: !!s.fixed || (s.optional ? layout.shown.includes(s.key) : !layout.hidden.includes(s.key)),
  }));
}

export function setColumnVisible(layout: ColumnLayout, col: ColumnSpec, visible: boolean): ColumnLayout {
  if (col.fixed) return layout;
  const without = (list: string[]) => list.filter((k) => k !== col.key);
  return col.optional
    ? { ...layout, shown: visible ? [...without(layout.shown), col.key] : without(layout.shown) }
    : { ...layout, hidden: visible ? without(layout.hidden) : [...without(layout.hidden), col.key] };
}

/** Rename a standard column. An empty name, or the standard one, restores the standard name. */
export function setColumnLabel(layout: ColumnLayout, col: Pick<TrackerColumn, 'key' | 'standardLabel'>, label: string): ColumnLayout {
  const labels = { ...layout.labels };
  const name = label.trim();
  if (name && name !== col.standardLabel) labels[col.key] = name;
  else delete labels[col.key];
  return { ...layout, labels };
}

/** Place a column right before or after another one. `columns` is the current resolved list. */
export function placeColumn(layout: ColumnLayout, columns: TrackerColumn[], key: string, targetKey: string, side: 'before' | 'after'): ColumnLayout {
  const fixed = new Set(columns.filter((c) => c.fixed).map((c) => c.key));
  if (key === targetKey || fixed.has(key)) return layout;
  const order = columns.map((c) => c.key).filter((k) => k !== key && !fixed.has(k));
  const at = fixed.has(targetKey) ? 0 : order.indexOf(targetKey) + (side === 'after' ? 1 : 0);
  order.splice(Math.max(0, at), 0, key);
  return { ...layout, order };
}

/** Move one step among the columns that are showing (or among all of them with `visibleOnly` off). */
export function moveColumn(layout: ColumnLayout, columns: TrackerColumn[], key: string, dir: -1 | 1, visibleOnly = true): ColumnLayout {
  const list = columns.filter((c) => !c.fixed && (!visibleOnly || c.visible));
  const i = list.findIndex((c) => c.key === key);
  const target = list[i + dir];
  return i < 0 || !target ? layout : placeColumn(layout, columns, key, target.key, dir < 0 ? 'before' : 'after');
}

export function isStandardLayout(layout: ColumnLayout | undefined): boolean {
  return !layout || (!layout.order.length && !layout.hidden.length && !layout.shown.length && !Object.keys(layout.labels).length);
}
