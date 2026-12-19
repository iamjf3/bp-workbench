import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { ltaGoalOf } from '../domain/goals';
import { isLta } from '../domain/lta';
import type { Agreement, Category, CategoryId, ComplexityConfig, Employee, Goal, Tag } from '../domain/types';
import { useActiveConfig, useData } from './store';

function buildLookups(employees: Employee[], categories: Category[], tags: Tag[], config: ComplexityConfig) {
  const empSorted = [...employees].sort((a, b) => a.order - b.order);
  const catSorted = [...categories].sort((a, b) => a.order - b.order);
  const tagSorted = [...tags].sort((a, b) => a.order - b.order);
  const shared = new Set(empSorted.filter((e, i) => empSorted.some((x, j) => i !== j && x.displayName.toLowerCase() === e.displayName.toLowerCase())).map((e) => e.id));
  return {
    employees: empSorted,
    activeEmployees: empSorted.filter((e) => e.active),
    empById: new Map<string, Employee>(empSorted.map((e) => [e.id, e])),
    /** Name for exports: the full one when two people share a display name, so the file can be imported again. */
    exportName: (id: string | null) => {
      const e = empSorted.find((x) => x.id === id);
      return e ? (shared.has(e.id) ? e.fullName : e.displayName) : '';
    },
    /** Every proposal type, archived ones included (for filters, charts and history). */
    categories: catSorted,
    /** Types offered for new proposals. */
    activeCategories: catSorted.filter((c) => !c.archived),
    catById: new Map<CategoryId, Category>(catSorted.map((c) => [c.id, c])),
    tags: tagSorted,
    activeTags: tagSorted.filter((t) => !t.archived),
    tagById: new Map<string, Tag>(tagSorted.map((t) => [t.id, t])),
    config,
    tierColor: (code: string) => config.tiers.find((t) => t.code === code)?.color ?? '#999',
  };
}

export type Lookups = ReturnType<typeof buildLookups>;

let last: { key: unknown[]; value: Lookups } | null = null;

/**
 * Shared lookups so every page resolves employees, categories, tags and colors identically. One
 * copy is kept for the whole app and rebuilt only when one of its inputs changes.
 */
export function useLookups(): Lookups {
  const employees = useData((d) => d.employees);
  const categories = useData((d) => d.categories);
  const tags = useData((d) => d.tags);
  const config = useActiveConfig();
  const key = [employees, categories, tags, config];
  if (!last || last.key.some((k, i) => k !== key[i])) last = { key, value: buildLookups(employees, categories, tags, config) };
  return last.value;
}

/** Follows a CSS media query, for layouts that differ too much to only restyle. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const m = window.matchMedia(query);
      m.addEventListener('change', onChange);
      return () => m.removeEventListener('change', onChange);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
}

/** The LTA goal. Use `goalTarget(goal, year)` for a year's number. */
export function useLtaGoal(): Goal {
  return useData((d) => ltaGoalOf(d.settings));
}

/** Price Agreements that are LTAs (12 months or more, or marked by hand). LTA analytics use only these. */
export function useLtas(): Agreement[] {
  const all = useData((d) => d.agreements);
  return useMemo(() => all.filter(isLta), [all]);
}
