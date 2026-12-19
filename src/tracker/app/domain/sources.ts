import { isValidISO } from './dates';
import type { AltSource } from './types';

/**
 * Alternate Sources: every supplier known to be able to supply a part, so a part bought from one
 * supplier so far still shows its other approved sources.
 */

const clean = (v: string) => v.trim().replace(/\s+/g, ' ').toLowerCase();

/** Same part and supplier, whatever the spacing or capitals. */
export const sourceKey = (s: Pick<AltSource, 'partNumber' | 'supplier'>) => `${clean(s.partNumber)}|${clean(s.supplier)}`;

/** What stops a source from being saved. `others` are the sources already listed. */
export function sourceIssues(v: Pick<AltSource, 'partNumber' | 'supplier' | 'addedDate'> & { id?: string }, others: AltSource[]): string[] {
  const out: string[] = [];
  if (!v.partNumber.trim()) out.push('Add the part number.');
  if (!v.supplier.trim()) out.push('Add the supplier.');
  if (!isValidISO(v.addedDate)) out.push('Add the date.');
  if (v.partNumber.trim() && v.supplier.trim() && others.some((o) => o.id !== v.id && sourceKey(o) === sourceKey(v)))
    out.push(`${v.supplier.trim()} is already listed for ${v.partNumber.trim()}.`);
  return out;
}

export interface PartSources {
  partNumber: string;
  sources: AltSource[];
}

/** Sources grouped by part (parts in order, then suppliers in order), so a part's sources list together. */
export function byPart(list: AltSource[], dir: 1 | -1 = 1): PartSources[] {
  const m = new Map<string, PartSources>();
  for (const s of list) {
    const k = clean(s.partNumber);
    const g = m.get(k) ?? { partNumber: s.partNumber.trim(), sources: [] };
    g.sources.push(s);
    m.set(k, g);
  }
  const groups = [...m.values()].sort((a, b) => dir * a.partNumber.localeCompare(b.partNumber, undefined, { numeric: true }));
  for (const g of groups) g.sources.sort((a, b) => a.supplier.localeCompare(b.supplier));
  return groups;
}
