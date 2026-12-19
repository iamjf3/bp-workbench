import { useSyncExternalStore } from 'react';
import type { CategoryId, RefreshMode, TierCode } from '../domain/types';
import type { PeriodKind } from '../domain/analytics';

/**
 * UI/session state: route, open drawers, toasts and the filters that should survive page
 * switches (board filters, analytics period). Not part of the proposal data model.
 */

export interface BoardFilters {
  search: string;
  employeeIds: string[];
  categoryIds: CategoryId[];
  tagIds: string[];
  tiers: (TierCode | 'none' | 'na')[];
  refresh: BoardKind;
  due: 'any' | 'overdue' | 'week' | 'next14' | 'none';
  sort: BoardSort;
  showCompleted: 'collapsed' | 'expanded';
}

/** Board type filter: everything, original proposals, refreshes, or miscellaneous action items. */
export type BoardKind = RefreshMode | 'misc';
export type BoardSort = 'manual' | 'due-asc' | 'due-desc' | 'start-asc' | 'start-desc' | 'complexity-desc' | 'complexity-asc';

/** LTA progress against the team's yearly goal or each person's own goal. */
export type LtaGoalView = 'yearly' | 'individual';

export interface AnalyticsState {
  kind: PeriodKind;
  year: number;
  month: number;
  customStart: string;
  customEnd: string;
  employeeIds: string[];
  categoryIds: CategoryId[];
  tiers: TierCode[];
  refresh: RefreshMode;
  individualId: string | null;
}

export interface Toast {
  id: number;
  message: string;
  tone?: 'default' | 'success' | 'error';
  action?: { label: string; run: () => void };
}

export interface RecordsView {
  title: string;
  ids: string[];
  subtitle?: string;
}

export interface Route {
  path: string[];
  query: URLSearchParams;
}

interface UIState {
  route: Route;
  drawerId: string | null;
  records: RecordsView | null;
  newProposal: { assigneeId?: string; category?: CategoryId; kind?: 'proposal' | 'misc' } | null;
  refreshFrom: string | null;
  toasts: Toast[];
  board: BoardFilters;
  analytics: AnalyticsState | null;
  /** Which LTA goal each Analytics view shows. Kept apart from `analytics` so switching doesn't redraw every chart. */
  ltaGoalView: { team: LtaGoalView; individual: LtaGoalView };
  searchOpen: boolean;
  identityOpen: boolean;
  /** Records waiting for the person to confirm their deletion (see ui/DeleteDialog). */
  deleting: DeleteRequest | null;
}

/** Proposals and action items can be deleted together; price agreements and alternate sources on their own. */
export type DeleteRequest = { kind: 'items' | 'agreements' | 'sources'; ids: string[] };

export const EMPTY_BOARD_FILTERS: BoardFilters = {
  search: '',
  employeeIds: [],
  categoryIds: [],
  tagIds: [],
  tiers: [],
  refresh: 'all',
  due: 'any',
  sort: 'manual',
  showCompleted: 'collapsed',
};

function parseHash(): Route {
  const raw = (typeof location !== 'undefined' ? location.hash : '').replace(/^#\/?/, '');
  const [p, q = ''] = raw.split('?');
  const path = p.split('/').filter(Boolean);
  return { path: path.length ? path : ['overview'], query: new URLSearchParams(q) };
}

let state: UIState = {
  route: parseHash(),
  drawerId: null,
  records: null,
  newProposal: null,
  refreshFrom: null,
  toasts: [],
  board: { ...EMPTY_BOARD_FILTERS },
  analytics: null,
  ltaGoalView: { team: 'yearly', individual: 'individual' },
  searchOpen: false,
  identityOpen: false,
  deleting: null,
};
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function setUI(patch: Partial<UIState> | ((s: UIState) => Partial<UIState>)) {
  const p = typeof patch === 'function' ? patch(state) : patch;
  state = { ...state, ...p };
  emit();
}

export function getUI() {
  return state;
}

export function useUI<T>(sel: (s: UIState) => T): T {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => sel(state),
  );
}

if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', () => setUI({ route: parseHash() }));
}

export function navigate(path: string, query?: Record<string, string | undefined>) {
  const q = new URLSearchParams();
  if (query) for (const [k, v] of Object.entries(query)) if (v != null && v !== '') q.set(k, v);
  const qs = q.toString();
  const hash = `#/${path.replace(/^\//, '')}${qs ? `?${qs}` : ''}`;
  if (location.hash === hash) setUI({ route: parseHash() });
  else location.hash = hash;
}

let toastSeq = 0;
export function toast(message: string, opts: Omit<Toast, 'id' | 'message'> = {}) {
  const id = ++toastSeq;
  setUI((s) => ({ toasts: [...s.toasts.slice(-3), { id, message, ...opts }] }));
  setTimeout(() => dismissToast(id), opts.action ? 7000 : 3800);
}
export function dismissToast(id: number) {
  setUI((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
}

export const openProposal = (id: string) => setUI({ drawerId: id });
export const closeProposal = () => setUI({ drawerId: null });
export const openRecords = (r: RecordsView) => setUI({ records: r });
