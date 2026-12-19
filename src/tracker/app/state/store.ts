import { useSyncExternalStore } from 'react';
import { buildProposalRows, type AnalyticsContext, type Row } from '../domain/analytics';
import { fmtDate, todayISO } from '../domain/dates';
import { EMPTY_LAYOUT, LTA_TRACKER } from '../domain/columns';
import { DEFAULT_SETTINGS, REFRESH_TAG_ID, defaultScoringConfig } from '../domain/defaults';
import { goalTarget, LTA_GOAL_ID } from '../domain/goals';
import { merge3, revertChange, same } from '../domain/merge';
import { normalizeAgreement, normalizeData, normalizeProposal, normalizeSettings } from '../domain/normalize';
import { computeComplexity, emptyComplexity, mergeScored, snapshotFrom, validateScoringConfig } from '../domain/scoring';
import type {
  ActionTask,
  Agreement,
  AltSource,
  LtaPerson,
  Activity,
  ActivityType,
  AppData,
  Category,
  CategoryId,
  ChecklistItem,
  ColumnLayout,
  ComplexityConfig,
  DeliveryException,
  Employee,
  FirstPass,
  Goal,
  ISODate,
  Note,
  Proposal,
  ProposalRound,
  Settings,
  Tag,
  CustomColumn,
  CustomColumnType,
  CustomValue,
  UntrackedField,
  UpdateNote,
} from '../domain/types';
import { CRITERION_IDS } from '../domain/types';
import { parsePartNumbers, people, personKey, roleOf } from '../domain/lta';
import type { Collection, DataRepository, LiveStatus, RemoteOp } from '../data/repository';
import type { AgreementInput, SourceInput } from '../domain/sheetImport';

/**
 * Single source of truth. Every page reads from and writes to this store; there are no
 * per-page copies of proposal data. Writes are persisted through the DataRepository.
 */

export const uid = (prefix = 'id') =>
  `${prefix}-${(globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36)).slice(0, 13)}`;

const now = () => new Date().toISOString();

export type SaveState = 'idle' | 'saving' | 'saved' | 'error';

interface StoreState {
  data: AppData;
  ready: boolean;
  saveState: SaveState;
  storageLabel: string;
  canUndo: boolean;
  /** Connection to the shared backend; `local` when running browser-only. */
  live: LiveStatus;
  /** People connected to the shared workspace right now (including this browser). */
  online: number;
}

/** Collaborators never include the person already credited: whoever completed it, or the current owner. */
function dropOwner(p: Proposal): Proposal {
  const owner = (p.status === 'completed' && p.completedBy) || p.assigneeId;
  return p.collaboratorIds.includes(owner) ? { ...p, collaboratorIds: p.collaboratorIds.filter((x) => x !== owner) } : p;
}

/** The person using this browser. Stored per device so shared settings never overwrite it. */
const USER_KEY = 'bp-tracker:user';
export function getLocalUser(): string {
  try {
    return sessionStorage.getItem(USER_KEY) ?? '';
  } catch {
    return '';
  }
}
export function setLocalUser(name: string) {
  try {
    sessionStorage.setItem(USER_KEY, name.trim());
  } catch {
    /* storage unavailable */
  }
  userListeners.forEach((l) => l());
}
const userListeners = new Set<() => void>();
export function useLocalUser(): string {
  return useSyncExternalStore(
    (l) => {
      userListeners.add(l);
      return () => userListeners.delete(l);
    },
    getLocalUser,
  );
}

const UNTRACKED_LABEL: Record<UntrackedField, string> = { complexity: 'Complexity', rangeBoms: 'Range BOMs', firstPass: 'First-pass accuracy' };

function cleanOptions(list: string[]): string[] {
  return [...new Set(list.map((o) => o.trim()).filter(Boolean))];
}

function customSummary(col: CustomColumn, v: CustomValue): string {
  if (v == null) return `${col.name} cleared`;
  if (col.type === 'checkbox') return `${col.name} ${v ? 'checked' : 'unchecked'}`;
  if (col.type === 'date') return `${col.name} set to ${fmtDate(String(v), true)}`;
  return `${col.name} set to ${v}`;
}

type BoardItem = { kind: 'proposal'; item: Proposal } | { kind: 'task'; item: ActionTask };
/** A record before and after an action; null when it didn't exist. */
type Change<T> = { before: T | null; after: T | null };
type UndoEntry = { label: string; proposals: Map<string, Change<Proposal>>; tasks: Map<string, Change<ActionTask>> };

function diffById<T extends { id: string }>(prev: T[], next: T[]): Map<string, Change<T>> {
  const prevById = new Map(prev.map((x) => [x.id, x]));
  const changes = new Map<string, Change<T>>();
  const nextIds = new Set<string>();
  for (const x of next) {
    nextIds.add(x.id);
    const old = prevById.get(x.id);
    if (old !== x) changes.set(x.id, { before: old ?? null, after: x });
  }
  for (const [id, old] of prevById) if (!nextIds.has(id)) changes.set(id, { before: old, after: null });
  return changes;
}

/** Take changes back, keeping anything done to the same records since. Same array when nothing is left to undo. */
function revertById<T extends { id: string }>(current: T[], changes: Map<string, Change<T>>, merge?: (base: T | null, ours: T | null, theirs: T | null) => T | null): T[] {
  const byId = new Map(current.map((x) => [x.id, x]));
  let changed = false;
  for (const [id, { before, after }] of changes) {
    const now = byId.get(id) ?? null;
    const next = revertChange(before, after, now, merge);
    if (same(next, now)) continue;
    changed = true;
    if (next) byId.set(id, next);
    else byId.delete(id);
  }
  return changed ? [...byId.values()] : current;
}

const SCHEMA_VERSION = 4;

type Listener = () => void;

function emptyData(): AppData {
  return {
    employees: [], categories: [], tags: [], proposals: [], tasks: [], agreements: [], sources: [],
    scoringVersions: [defaultScoringConfig(now())],
    settings: { ...DEFAULT_SETTINGS },
    meta: { schemaVersion: SCHEMA_VERSION, seededAt: now(), seedAnchor: todayISO(), seed: 0 },
  };
}

export class Store {
  private state: StoreState = { data: emptyData(), ready: false, saveState: 'idle', storageLabel: '', canUndo: false, live: 'local', online: 0 };
  private listeners = new Set<Listener>();
  private repo: DataRepository | null = null;
  private pending = new Set<Collection>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  /**
   * Each undo entry records only the records that action changed, before and after, so undo takes
   * back that change alone and keeps later edits, including other people's.
   */
  private undoStack: UndoEntry[] = [];
  /** Proposal types removed while this browser was open, in case someone was still adding work to one. */
  private removedTypes = new Map<string, Category>();
  private rowsCache: { key: unknown[]; rows: Row[] } | null = null;
  private proposalRows: { key: unknown[]; map: WeakMap<Proposal, Row[]> } | null = null;

  getState = () => this.state;
  subscribe = (l: Listener) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  private emit() {
    for (const l of this.listeners) l();
  }

  get data() {
    return this.state.data;
  }

  get activeConfig(): ComplexityConfig {
    const v = this.state.data.scoringVersions;
    return v.reduce((a, b) => (b.version > a.version ? b : a), v[0]);
  }

  async init(repo: DataRepository) {
    this.repo = repo;
    this.undoStack = [];
    repo.listen?.({
      beforeRemote: () => void this.flush(),
      onOps: (ops) => this.applyRemote(ops),
      onReplace: (data) => this.replaceFromRemote(data),
      onStatus: (live) => {
        this.state = { ...this.state, live };
        this.emit();
      },
      onPresence: (online) => {
        this.state = { ...this.state, online };
        this.emit();
      },
    });
    let data = await repo.load();
    if (!data) throw new Error('The tracker data could not be loaded.');
    data = normalizeData(data);
    this.state = { ...this.state, data, ready: true, storageLabel: repo.label, live: repo.status?.() ?? 'local' };
    this.emit();
  }

  /** Records changed by another user, already combined with this browser's unsent edits. */
  private applyRemote(ops: RemoteOp[]) {
    const d = this.state.data;
    const patch: Partial<AppData> = {};
    const byCol = new Map<Collection, RemoteOp[]>();
    for (const op of ops) byCol.set(op.c, [...(byCol.get(op.c) ?? []), op]);
    if (!byCol.size) return;
    for (const [c, list] of byCol) {
      if (c === 'settings' || c === 'meta') {
        const last = list[list.length - 1];
        if (last.v) (patch as Record<string, unknown>)[c] = c === 'settings' ? normalizeSettings(last.v as Settings) : last.v;
        continue;
      }
      const key = c === 'scoringVersions' ? 'version' : 'id';
      const arr = [...(d[c] as unknown as Record<string, unknown>[])];
      for (const op of list) {
        const i = arr.findIndex((x) => String(x[key]) === op.id);
        const v = op.v && c === 'proposals' ? normalizeProposal(op.v as Proposal) : op.v;
        if (v == null) {
          if (i >= 0) arr.splice(i, 1);
        } else if (i >= 0) arr[i] = v as Record<string, unknown>;
        else arr.push(v as Record<string, unknown>);
      }
      (patch as Record<string, unknown>)[c] = arr;
    }
    this.state = { ...this.state, data: { ...d, ...patch } };
    this.emit();
    this.keepUsedTypes(d.categories);
  }

  private replaceFromRemote(data: AppData) {
    const { categories } = this.state.data;
    this.state = { ...this.state, data: normalizeData(data) };
    this.emit();
    this.keepUsedTypes(categories);
  }

  /** Put back a type that one person removed while another was adding a proposal or goal to it. */
  private keepUsedTypes(before: Category[]) {
    const { categories, proposals, settings } = this.state.data;
    const have = new Set(categories.map((c) => c.id));
    for (const c of before) if (!have.has(c.id)) this.removedTypes.set(c.id, c);
    if (!this.removedTypes.size) return;
    const used = new Set([...proposals.map((p) => p.category), ...settings.goals.flatMap((g) => g.categoryIds)]);
    const back = [...this.removedTypes.values()].filter((c) => used.has(c.id) && !have.has(c.id));
    if (back.length) this.commit({ categories: [...categories, ...back] });
  }

  /* ───────────── internal commit / persistence ───────────── */

  private commit(patch: Partial<AppData>, opts: { undo?: string } = {}) {
    if (opts.undo && (patch.proposals || patch.tasks)) {
      const entry: UndoEntry = {
        label: opts.undo,
        proposals: patch.proposals ? diffById(this.state.data.proposals, patch.proposals) : new Map(),
        tasks: patch.tasks ? diffById(this.state.data.tasks, patch.tasks) : new Map(),
      };
      if (entry.proposals.size || entry.tasks.size) {
        this.undoStack.push(entry);
        if (this.undoStack.length > 40) this.undoStack.shift();
      }
    }
    const data = { ...this.state.data, ...patch };
    for (const k of Object.keys(patch) as Collection[]) this.pending.add(k);
    this.state = { ...this.state, data, saveState: 'saving', canUndo: this.undoStack.length > 0 };
    this.emit();
    this.schedule();
  }

  /** Make everything `run` changes one undo step. */
  private oneStep(label: string, run: () => void) {
    const { proposals, tasks } = this.state.data;
    const stack = [...this.undoStack];
    run();
    const now = this.state.data;
    this.undoStack = [...stack, { label, proposals: diffById(proposals, now.proposals), tasks: diffById(tasks, now.tasks) }].slice(-40);
  }

  private schedule() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), 250);
  }

  async flush() {
    if (!this.repo || !this.pending.size) return;
    const changed = new Set(this.pending);
    this.pending.clear();
    try {
      await this.repo.save(this.state.data, changed);
      this.state = { ...this.state, saveState: 'saved' };
    } catch {
      this.state = { ...this.state, saveState: 'error' };
    }
    this.emit();
  }

  /** Take back the latest action, or a given earlier one. Null when there is nothing left to take back. */
  undo(entry = this.undoStack.at(-1)): string | null {
    const i = entry ? this.undoStack.lastIndexOf(entry) : -1;
    if (!entry || i < 0) return null;
    this.undoStack.splice(i, 1);
    const { proposals, tasks } = this.state.data;
    const patch: Partial<AppData> = {};
    const p = revertById(proposals, entry.proposals, (base, ours, theirs) => mergeScored(base, ours, theirs, () => ({ versions: this.state.data.scoringVersions, categories: this.state.data.categories })));
    const t = revertById(tasks, entry.tasks);
    if (p !== proposals) patch.proposals = p;
    if (t !== tasks) patch.tasks = t;
    if (p !== proposals || t !== tasks) this.commit(patch);
    this.state = { ...this.state, canUndo: this.undoStack.length > 0 };
    this.emit();
    return entry.label;
  }

  /** Undo for the action just made, for its message: later actions are not affected. */
  undoLatest(): () => void {
    const entry = this.undoStack.at(-1);
    return () => void (entry && this.undo(entry));
  }

  /**
   * Rows (proposal + derived analytics fields), memoized on the inputs that affect them. Rows of
   * proposals that didn't change are reused, so an edit only re-renders what it touched, and goals,
   * column layouts and other settings never rebuild rows.
   */
  rows(today: ISODate): Row[] {
    const d = this.state.data;
    const { leadTimeUnit, holidays, exceptionsAdjustOnTime } = d.settings;
    const same = (a: unknown[], b: unknown[]) => a.every((k, i) => k === b[i]);
    const key = [d.proposals, d.scoringVersions, d.categories, leadTimeUnit, holidays, exceptionsAdjustOnTime, today];
    if (this.rowsCache && same(this.rowsCache.key, key)) return this.rowsCache.rows;
    // Only the calculation settings of a proposal type matter here, not its name, color or columns.
    const rules = JSON.stringify(d.categories.map((c) => [c.id, c.rangeBomsApply, c.leadTimeBaseline, c.criteria]));
    const ctxKey = [d.scoringVersions, rules, leadTimeUnit, JSON.stringify(holidays), exceptionsAdjustOnTime, today];
    if (!this.proposalRows || !same(this.proposalRows.key, ctxKey)) this.proposalRows = { key: ctxKey, map: new WeakMap() };
    const { map } = this.proposalRows;
    const ctx: AnalyticsContext = { config: this.activeConfig, categories: d.categories, settings: d.settings, today };
    const cats = new Map(d.categories.map((c) => [c.id, c]));
    const rows = d.proposals.flatMap((p) => {
      let own = map.get(p);
      if (!own) map.set(p, (own = buildProposalRows(p, ctx, cats.get(p.category))));
      return own;
    });
    const last = this.rowsCache?.rows;
    const unchanged = last && last.length === rows.length && rows.every((r, i) => r === last[i]);
    this.rowsCache = { key, rows: unchanged ? last : rows };
    return this.rowsCache.rows;
  }

  /* ───────────── helpers ───────────── */

  actor() {
    return getLocalUser() || this.state.data.settings.simulatedUser || 'Demo User';
  }
  private act(type: ActivityType, summary: string): Activity {
    return { id: uid('act'), at: now(), actor: this.actor(), type, summary };
  }
  private empName(id: string | null) {
    return this.state.data.employees.find((e) => e.id === id)?.displayName ?? 'Unassigned';
  }
  private tagName(id: string) {
    return this.state.data.tags.find((t) => t.id === id)?.name ?? id;
  }
  private category(id: string): Category | undefined {
    return this.state.data.categories.find((c) => c.id === id);
  }
  /** Next free position at the bottom of a bucket (proposals and action items share it). */
  private nextOrder(assigneeId: string, proposals = this.state.data.proposals, tasks = this.state.data.tasks) {
    const orders = [...proposals, ...tasks].filter((p) => p.assigneeId === assigneeId && p.status === 'active').map((p) => p.order);
    return orders.length ? Math.max(...orders) + 1 : 0;
  }
  getTask(id: string) {
    return this.state.data.tasks.find((t) => t.id === id);
  }
  private mapTasks(fn: (t: ActionTask) => ActionTask) {
    return this.state.data.tasks.map(fn);
  }
  private mapProposals(fn: (p: Proposal) => Proposal) {
    return this.state.data.proposals.map(fn);
  }
  get(id: string) {
    return this.state.data.proposals.find((p) => p.id === id);
  }

  /** Describe the differences between two versions of a proposal as activity entries. */
  private diffActivity(prev: Proposal, next: Proposal): Activity[] {
    const out: Activity[] = [];
    if (prev.assigneeId !== next.assigneeId) out.push(this.act('assigned', `Reassigned from ${this.empName(prev.assigneeId)} to ${this.empName(next.assigneeId)}`));
    if (prev.dueDate !== next.dueDate) out.push(this.act('dueDate', `Due date changed from ${fmtDate(prev.dueDate, true)} to ${fmtDate(next.dueDate, true)}`));
    if (prev.kickoffDate !== next.kickoffDate) out.push(this.act('dates', `Kickoff date changed to ${fmtDate(next.kickoffDate, true)}`));
    if (prev.planningStartDate !== next.planningStartDate) out.push(this.act('dates', `Planning start date changed to ${fmtDate(next.planningStartDate, true)}`));
    if (prev.completedDate !== next.completedDate && prev.status === next.status && next.status === 'completed')
      out.push(this.act('dates', `Completion date changed to ${fmtDate(next.completedDate, true)}`));
    if (prev.category !== next.category) out.push(this.act('category', `Category changed to ${this.category(next.category)?.name ?? next.category}`));
    const added = next.tagIds.filter((t) => !prev.tagIds.includes(t) && t !== REFRESH_TAG_ID);
    const removed = prev.tagIds.filter((t) => !next.tagIds.includes(t) && t !== REFRESH_TAG_ID);
    if (added.length || removed.length) {
      const parts = [];
      if (added.length) parts.push(`added ${added.map((t) => this.tagName(t)).join(', ')}`);
      if (removed.length) parts.push(`removed ${removed.map((t) => this.tagName(t)).join(', ')}`);
      out.push(this.act('tags', `Tags ${parts.join('; ')}`));
    }
    if (prev.isRefresh !== next.isRefresh) out.push(this.act('refresh', next.isRefresh ? 'Designated as a refresh' : 'Refresh designation removed'));
    if (JSON.stringify(prev.complexity) !== JSON.stringify(next.complexity)) {
      const cat = this.category(next.category);
      const r = computeComplexity(next.complexity, this.activeConfig, cat);
      out.push(this.act('complexity', r.complete ? `Complexity updated → ${r.rounded} (${r.tier?.code})` : 'Complexity inputs updated (assessment incomplete)'));
    }
    if (prev.firstPass.status !== next.firstPass.status || prev.firstPass.reason !== next.firstPass.reason)
      out.push(this.act('firstPass', next.firstPass.status === 'accurate' ? 'Marked first-pass accurate' : `Corrections required${next.firstPass.reason ? `: ${next.firstPass.reason}` : ''}`));
    if ((prev.deliveryException?.reason ?? null) !== (next.deliveryException?.reason ?? null))
      out.push(this.act('exception', next.deliveryException ? `Delivery exception recorded: ${next.deliveryException.reason}` : 'Delivery exception removed'));
    if (prev.bpNumber !== next.bpNumber) out.push(this.act('edited', `B&P number changed from ${prev.bpNumber} to ${next.bpNumber}`));
    if (prev.partNumber !== next.partNumber) out.push(this.act('partNumber', partNumberSummary(prev.partNumber, next.partNumber)));
    for (const f of ['complexity', 'rangeBoms', 'firstPass'] as const) {
      const was = !!prev.untracked?.includes(f);
      const is = !!next.untracked?.includes(f);
      if (was !== is) out.push(this.act('edited', `${UNTRACKED_LABEL[f]} ${is ? 'marked N/A (not tracked)' : 'now tracked'}`));
    }
    for (const col of this.state.data.settings.customColumns) {
      const a = prev.custom?.[col.id] ?? null;
      const b = next.custom?.[col.id] ?? null;
      if (a !== b) out.push(this.act('custom', customSummary(col, b)));
    }
    out.push(...this.collabActivity(prev.collaboratorIds ?? [], next.collaboratorIds ?? []));
    return out;
  }

  private collabActivity(prev: string[], next: string[]): Activity[] {
    const added = next.filter((x) => !prev.includes(x));
    const removed = prev.filter((x) => !next.includes(x));
    const out: Activity[] = [];
    if (added.length) out.push(this.act('collaborators', `Added collaborator${added.length > 1 ? 's' : ''} ${added.map((x) => this.empName(x)).join(', ')}`));
    if (removed.length) out.push(this.act('collaborators', `Removed collaborator${removed.length > 1 ? 's' : ''} ${removed.map((x) => this.empName(x)).join(', ')}`));
    return out;
  }

  /** Keep the Refresh tag and the dedicated refresh designation in sync. */
  private syncRefresh(prev: Proposal | null, next: Proposal): Proposal {
    const hasTag = next.tagIds.includes(REFRESH_TAG_ID);
    const tagChanged = prev ? prev.tagIds.includes(REFRESH_TAG_ID) !== hasTag : false;
    const flagChanged = prev ? prev.isRefresh !== next.isRefresh : false;
    if (tagChanged && !flagChanged) return { ...next, isRefresh: hasTag };
    if (next.isRefresh && !hasTag) return { ...next, tagIds: [...next.tagIds, REFRESH_TAG_ID] };
    if (!next.isRefresh && hasTag) return { ...next, tagIds: next.tagIds.filter((t) => t !== REFRESH_TAG_ID) };
    return next;
  }

  /* ───────────── proposal actions ───────────── */

  createProposal(input: Partial<Proposal> & Pick<Proposal, 'bpNumber' | 'category' | 'assigneeId'>, firstNote?: string): string {
    const id = uid('p');
    const ts = now();
    let p: Proposal = {
      id,
      bpNumber: input.bpNumber.trim(),
      category: input.category,
      assigneeId: input.assigneeId,
      order: this.nextOrder(input.assigneeId),
      status: 'active',
      kickoffDate: input.kickoffDate ?? todayISO(),
      planningStartDate: input.planningStartDate ?? null,
      dueDate: input.dueDate ?? null,
      completedDate: null,
      completedBy: null,
      collaboratorIds: (input.collaboratorIds ?? []).filter((x) => x !== input.assigneeId),
      partNumber: input.partNumber?.trim() ?? '',
      tagIds: input.tagIds ?? [],
      isRefresh: input.isRefresh ?? false,
      originalId: input.originalId ?? null,
      complexity: input.complexity ?? emptyComplexity(),
      complexitySnapshot: null,
      firstPass: { status: this.state.data.settings.defaultFirstPass },
      deliveryException: null,
      rounds: [],
      checklist: input.checklist ?? [],
      notes: firstNote?.trim() ? [{ id: uid('n'), at: ts, author: this.actor(), text: firstNote.trim(), pinned: false }] : [],
      activity: [this.act('created', input.isRefresh ? `Refresh created for ${input.bpNumber}` : `Proposal created and assigned to ${this.empName(input.assigneeId)}`)],
      createdAt: ts,
      updatedAt: ts,
      source: 'user',
    };
    p = this.syncRefresh(null, p);
    this.commit({ proposals: [...this.state.data.proposals, p] }, { undo: `Create ${p.bpNumber}` });
    return id;
  }

  updateProposal(id: string, patch: Partial<Proposal>, opts: { undo?: string } = {}) {
    const prev = this.get(id);
    if (!prev) return;
    let next: Proposal = { ...prev, ...patch };
    // Entering data a record never tracked makes it tracked from now on.
    if (prev.untracked?.length && patch.untracked === undefined) {
      const drop = new Set<UntrackedField>();
      if (patch.complexity && JSON.stringify(patch.complexity.scores) !== JSON.stringify(prev.complexity.scores)) drop.add('complexity');
      if (patch.complexity && patch.complexity.rangeBoms !== prev.complexity.rangeBoms) drop.add('rangeBoms');
      if (patch.firstPass) drop.add('firstPass');
      if (drop.size) next.untracked = prev.untracked.filter((f) => !drop.has(f));
    }
    if (patch.assigneeId && patch.assigneeId !== prev.assigneeId && next.status === 'active' && patch.order == null) {
      next.order = this.nextOrder(patch.assigneeId);
    }
    next = this.syncRefresh(prev, dropOwner(next));
    const acts = this.diffActivity(prev, next);
    next = { ...next, activity: [...prev.activity, ...acts], updatedAt: now() };
    this.commit({ proposals: this.mapProposals((p) => (p.id === id ? next : p)) }, { undo: opts.undo ?? `Edit ${prev.bpNumber}` });
  }

  bulkUpdate(ids: string[], patch: (p: Proposal) => Partial<Proposal>, label: string) {
    const set = new Set(ids);
    const proposals = this.mapProposals((p) => {
      if (!set.has(p.id)) return p;
      let next = this.syncRefresh(p, dropOwner({ ...p, ...patch(p) }));
      if (next.assigneeId !== p.assigneeId && next.status === 'active') next.order = 1000 + p.order;
      next = { ...next, activity: [...p.activity, ...this.diffActivity(p, next)], updatedAt: now() };
      return next;
    });
    this.commit(this.renumberBoth(proposals, this.state.data.tasks), { undo: label });
  }

  /** Compact bucket positions to 0..n−1 across proposals and action items. */
  private renumberBoth(proposals: Proposal[], tasks: ActionTask[]): { proposals: Proposal[]; tasks: ActionTask[] } {
    const buckets = new Map<string, { id: string; order: number }[]>();
    for (const x of [...proposals, ...tasks]) if (x.status === 'active') buckets.set(x.assigneeId, [...(buckets.get(x.assigneeId) ?? []), x]);
    const orders = new Map<string, number>();
    for (const list of buckets.values()) list.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id)).forEach((x, i) => orders.set(x.id, i));
    const fix = <T extends { id: string; order: number }>(x: T): T => (orders.has(x.id) && orders.get(x.id) !== x.order ? { ...x, order: orders.get(x.id)! } : x);
    return { proposals: proposals.map(fix), tasks: tasks.map(fix) };
  }

  /** Active items in a bucket, in board order. */
  boardItems(assigneeId: string): BoardItem[] {
    const d = this.state.data;
    return [
      ...d.proposals.filter((p) => p.assigneeId === assigneeId && p.status === 'active').map((item) => ({ kind: 'proposal' as const, item })),
      ...d.tasks.filter((t) => t.assigneeId === assigneeId && t.status === 'active').map((item) => ({ kind: 'task' as const, item })),
    ].sort((a, b) => a.item.order - b.item.order || a.item.id.localeCompare(b.item.id));
  }

  /** Drag-and-drop for proposals and action items: move to `assigneeId` at `index` in that bucket. */
  moveItem(id: string, assigneeId: string, index: number) {
    const prevP = this.get(id);
    const prevT = prevP ? undefined : this.getTask(id);
    if (!prevP && !prevT) return;
    const target = this.boardItems(assigneeId).filter((x) => x.item.id !== id);
    const clamped = Math.max(0, Math.min(index, target.length));
    const reassigned = (prevP ?? prevT)!.assigneeId !== assigneeId;
    const label = prevP ? prevP.bpNumber : prevT!.title;
    const ids = target.map((x) => x.item.id);
    ids.splice(clamped, 0, id);
    const orderMap = new Map(ids.map((x, i) => [x, i]));
    let proposals = this.mapProposals((p) => {
      if (p.id === id) {
        const moved = dropOwner({ ...p, assigneeId });
        const acts = reassigned ? this.diffActivity(p, moved) : [];
        return { ...moved, order: orderMap.get(id)!, activity: [...p.activity, ...acts], updatedAt: reassigned ? now() : p.updatedAt };
      }
      return orderMap.has(p.id) && orderMap.get(p.id) !== p.order ? { ...p, order: orderMap.get(p.id)! } : p;
    });
    let tasks = this.mapTasks((t) => {
      if (t.id === id) {
        const acts = reassigned ? [this.act('assigned', `Reassigned from ${this.empName(t.assigneeId)} to ${this.empName(assigneeId)}`)] : [];
        return { ...t, assigneeId, collaboratorIds: t.collaboratorIds.filter((x) => x !== assigneeId), order: orderMap.get(id)!, activity: [...t.activity, ...acts], updatedAt: reassigned ? now() : t.updatedAt };
      }
      return orderMap.has(t.id) && orderMap.get(t.id) !== t.order ? { ...t, order: orderMap.get(t.id)! } : t;
    });
    if (reassigned) ({ proposals, tasks } = this.renumberBoth(proposals, tasks));
    this.commit({ proposals, tasks }, { undo: reassigned ? `Move ${label} to ${this.empName(assigneeId)}` : `Reorder ${label}` });
  }

  /** @deprecated kept for callers that only move proposals */
  moveProposal(id: string, assigneeId: string, index: number) {
    this.moveItem(id, assigneeId, index);
  }

  completeProposal(id: string, completedDate?: ISODate) {
    const prev = this.get(id);
    if (!prev || prev.status === 'completed') return;
    const next = this.completed(prev, completedDate);
    this.commit(this.renumberBoth(this.mapProposals((p) => (p.id === id ? next : p)), this.state.data.tasks), { undo: `Complete ${prev.bpNumber}` });
  }

  /** Complete several proposals as one action. Returns how many were active. */
  completeProposals(ids: string[]): number {
    const pick = new Set(ids);
    let n = 0;
    const proposals = this.mapProposals((p) => {
      if (!pick.has(p.id) || p.status === 'completed') return p;
      n++;
      return this.completed(p);
    });
    if (n) this.commit(this.renumberBoth(proposals, this.state.data.tasks), { undo: `Complete ${n} proposals` });
    return n;
  }

  private completed(prev: Proposal, completedDate?: ISODate): Proposal {
    const date = completedDate ?? prev.completedDate ?? todayISO();
    const result = computeComplexity(prev.complexity, this.activeConfig, this.category(prev.category));
    return {
      ...prev,
      status: 'completed',
      completedDate: date,
      completedBy: prev.assigneeId,
      complexitySnapshot: snapshotFrom(result, now()),
      activity: [...prev.activity, this.act('completed', `Marked complete (${fmtDate(date, true)})${result.complete ? ` — complexity finalized under scoring v${this.activeConfig.version}` : ''}`)],
      updatedAt: now(),
    };
  }

  reopenProposal(id: string) {
    const prev = this.get(id);
    if (!prev || prev.status !== 'completed') return;
    const next: Proposal = {
      ...prev,
      collaboratorIds: prev.collaboratorIds.filter((x) => x !== prev.assigneeId),
      status: 'active',
      completedDate: null,
      completedBy: null,
      complexitySnapshot: null,
      // A delivery exception documents a specific completion, so it does not carry over.
      deliveryException: null,
      order: this.nextOrder(prev.assigneeId),
      activity: [
        ...prev.activity,
        this.act('reopened', `Reopened (previously completed ${fmtDate(prev.completedDate, true)})`),
        ...(prev.deliveryException ? [this.act('exception', `Delivery exception cleared on reopen (was: ${prev.deliveryException.reason})`)] : []),
      ],
      updatedAt: now(),
    };
    this.commit({ proposals: this.mapProposals((p) => (p.id === id ? next : p)) }, { undo: `Reopen ${prev.bpNumber}` });
  }

  /**
   * A refresh reuses the same record and card: the finished round is archived (its dates,
   * outcome and complexity snapshot stay in analytics) and the proposal becomes active again with
   * the new request and due dates. The part number can change with the refresh.
   */
  addRefresh(id: string, opts: { requestedDate: ISODate; dueDate: ISODate | null; assigneeId?: string; partNumber?: string; note?: string }): boolean {
    const prev = this.get(id);
    if (!prev || prev.status !== 'completed') return false;
    const round: ProposalRound = {
      isRefresh: prev.isRefresh,
      kickoffDate: prev.kickoffDate,
      planningStartDate: prev.planningStartDate,
      dueDate: prev.dueDate,
      completedDate: prev.completedDate,
      completedBy: prev.completedBy,
      collaboratorIds: [...prev.collaboratorIds],
      partNumber: prev.partNumber,
      complexity: prev.complexity,
      complexitySnapshot: prev.complexitySnapshot,
      firstPass: prev.firstPass,
      deliveryException: prev.deliveryException,
      untracked: prev.untracked ?? [],
      archivedAt: now(),
    };
    const assigneeId = opts.assigneeId ?? prev.assigneeId;
    const partNumber = opts.partNumber != null ? opts.partNumber.trim() : prev.partNumber;
    const n = prev.rounds.length + 1;
    const acts: Activity[] = [this.act('refresh', `Refresh ${n > 1 ? `#${n} ` : ''}added: requested ${fmtDate(opts.requestedDate, true)}, due ${fmtDate(opts.dueDate, true)}`)];
    if (partNumber !== prev.partNumber) acts.push(this.act('partNumber', partNumberSummary(prev.partNumber, partNumber)));
    if (assigneeId !== prev.assigneeId) acts.push(this.act('assigned', `Reassigned from ${this.empName(prev.assigneeId)} to ${this.empName(assigneeId)}`));
    const ts = now();
    let next: Proposal = {
      ...prev,
      assigneeId,
      collaboratorIds: prev.collaboratorIds.filter((x) => x !== assigneeId),
      status: 'active',
      isRefresh: true,
      kickoffDate: opts.requestedDate,
      planningStartDate: this.category(prev.category)?.usesPlanningStart ? opts.requestedDate : null,
      dueDate: opts.dueDate,
      completedDate: null,
      completedBy: null,
      complexitySnapshot: null,
      firstPass: { status: this.state.data.settings.defaultFirstPass },
      deliveryException: null,
      // The new round is tracked in full, whatever the older round lacked.
      untracked: [],
      partNumber,
      order: this.nextOrder(assigneeId),
      rounds: [...prev.rounds, round],
      tagIds: prev.tagIds.filter((t) => t !== 'tag-material-submitted'),
      notes: opts.note?.trim() ? [...prev.notes, { id: uid('n'), at: ts, author: this.actor(), text: opts.note.trim(), pinned: false }] : prev.notes,
      activity: [...prev.activity, ...acts],
      updatedAt: ts,
    };
    next = this.syncRefresh(prev, next);
    this.commit({ proposals: this.mapProposals((p) => (p.id === id ? next : p)) }, { undo: `Refresh ${prev.bpNumber}` });
    return true;
  }

  /** Change scores, counts or Range BOMs. A completed proposal's frozen result is recalculated in the same step. */
  scoreProposal(id: string, complexity: Proposal['complexity']) {
    const prev = this.get(id);
    if (!prev || same(prev.complexity, complexity)) return;
    const label = `Score ${prev.bpNumber}`;
    if (prev.status !== 'completed') return this.updateProposal(id, { complexity }, { undo: label });
    this.oneStep(label, () => {
      this.updateProposal(id, { complexity });
      this.recalculateComplexity(id);
    });
  }

  recalculateComplexity(id: string) {
    const prev = this.get(id);
    if (!prev || prev.status !== 'completed') return;
    const r = computeComplexity(prev.complexity, this.activeConfig, this.category(prev.category));
    const snap = snapshotFrom(r, now());
    const was = prev.complexitySnapshot;
    this.commit(
      {
        proposals: this.mapProposals((p) =>
          p.id === id
            ? {
                ...prev,
                complexitySnapshot: snap,
                activity: [...prev.activity, this.act('recalculated', `Complexity recalculated under scoring v${this.activeConfig.version}: ${was ? `${was.rounded} (${was.tier}, v${was.configVersion})` : 'unassessed'} → ${snap ? `${snap.rounded} (${snap.tier})` : 'incomplete'}`)],
                updatedAt: now(),
              }
            : p,
        ),
      },
      { undo: `Recalculate ${prev.bpNumber}` },
    );
  }

  setException(id: string, exc: Omit<DeliveryException, 'recordedAt' | 'recordedBy'> | null) {
    this.updateProposal(id, { deliveryException: exc ? { ...exc, recordedAt: now(), recordedBy: this.actor() } : null });
  }

  setFirstPass(id: string, fp: FirstPass) {
    this.updateProposal(id, { firstPass: fp });
  }

  /** Mark a field as never tracked (N/A) or tracked again. */
  setTracked(id: string, field: UntrackedField, tracked: boolean) {
    const p = this.get(id);
    if (!p) return;
    const cur = p.untracked ?? [];
    if (tracked === !cur.includes(field)) return;
    this.updateProposal(id, { untracked: tracked ? cur.filter((f) => f !== field) : [...cur, field] }, { undo: `${tracked ? 'Track' : 'Mark N/A'} on ${p.bpNumber}` });
  }

  /**
   * Delete proposals and action items in one change, with one Undo. The tracker, the board and the
   * workbench all show the same records, so they disappear from every view at once.
   */
  deleteItems(ids: string[]): number {
    const set = new Set(ids);
    const { proposals, tasks } = this.state.data;
    const names = [...proposals.filter((p) => set.has(p.id)).map((p) => p.bpNumber), ...tasks.filter((t) => set.has(t.id)).map((t) => t.title)];
    const gone = names.length;
    if (!gone) return 0;
    const label = gone === 1 ? `Delete ${names[0]}` : `Delete ${gone} items`;
    this.commit(this.renumberBoth(proposals.filter((p) => !set.has(p.id)), tasks.filter((t) => !set.has(t.id))), { undo: label });
    return gone;
  }

  /* ───────────── notes ───────────── */

  /** Patch a proposal or an action item by id (notes and checklists work the same on both). */
  private patchItem(id: string, fn: (x: Proposal | ActionTask) => Partial<Proposal & ActionTask>, undo?: string) {
    if (this.get(id)) this.commit({ proposals: this.mapProposals((x) => (x.id === id ? ({ ...x, ...fn(x) } as Proposal) : x)) }, { undo });
    else if (this.getTask(id)) this.commit({ tasks: this.mapTasks((x) => (x.id === id ? ({ ...x, ...fn(x) } as ActionTask) : x)) }, { undo });
  }

  addNote(id: string, text: string) {
    if (!text.trim()) return;
    const note: Note = { id: uid('n'), at: now(), author: this.actor(), text: text.trim(), pinned: false };
    this.patchItem(id, (x) => ({ notes: [...x.notes, note], updatedAt: now() }), 'Add note');
  }

  editNote(id: string, noteId: string, text: string) {
    this.patchItem(id, (x) => ({ notes: x.notes.map((n) => (n.id === noteId ? { ...n, text: text.trim(), editedAt: now() } : n)), updatedAt: now() }), 'Edit note');
  }

  togglePin(id: string, noteId: string) {
    this.patchItem(id, (x) => ({ notes: x.notes.map((n) => (n.id === noteId ? { ...n, pinned: !n.pinned } : n)) }));
  }

  deleteNote(id: string, noteId: string) {
    this.patchItem(id, (x) => ({ notes: x.notes.filter((n) => n.id !== noteId) }), 'Delete note');
  }

  /* ───────────── checklists (proposals and action items) ───────────── */

  addChecklistItem(id: string, text: string) {
    if (!text.trim()) return;
    const item: ChecklistItem = { id: uid('ck'), text: text.trim(), done: false };
    this.patchItem(id, (x) => ({ checklist: [...x.checklist, item], updatedAt: now() }), 'Add checklist item');
  }

  toggleChecklistItem(id: string, itemId: string) {
    this.patchItem(
      id,
      (x) => {
        const it = x.checklist.find((c) => c.id === itemId);
        return {
          checklist: x.checklist.map((c) => (c.id === itemId ? { ...c, done: !c.done } : c)),
          activity: it ? [...x.activity, this.act('checklist', `${it.done ? 'Unchecked' : 'Checked off'} “${it.text}”`)] : x.activity,
          updatedAt: now(),
        };
      },
      'Checklist item',
    );
  }

  editChecklistItem(id: string, itemId: string, text: string) {
    if (!text.trim()) return;
    this.patchItem(id, (x) => ({ checklist: x.checklist.map((c) => (c.id === itemId ? { ...c, text: text.trim() } : c)), updatedAt: now() }), 'Edit checklist item');
  }

  removeChecklistItem(id: string, itemId: string) {
    this.patchItem(id, (x) => ({ checklist: x.checklist.filter((c) => c.id !== itemId), updatedAt: now() }), 'Remove checklist item');
  }

  /* ───────────── miscellaneous action items ───────────── */

  createTask(input: Pick<ActionTask, 'title' | 'assigneeId'> & Partial<ActionTask>, firstNote?: string): string {
    const id = uid('task');
    const ts = now();
    const t: ActionTask = {
      id,
      title: input.title.trim(),
      details: input.details?.trim() ?? '',
      assigneeId: input.assigneeId,
      collaboratorIds: (input.collaboratorIds ?? []).filter((x) => x !== input.assigneeId),
      order: this.nextOrder(input.assigneeId),
      status: 'active',
      startDate: input.startDate ?? todayISO(),
      dueDate: input.dueDate ?? null,
      completedDate: null,
      completedBy: null,
      tagIds: input.tagIds ?? [],
      checklist: input.checklist ?? [],
      notes: firstNote?.trim() ? [{ id: uid('n'), at: ts, author: this.actor(), text: firstNote.trim(), pinned: false }] : [],
      activity: [this.act('created', `Action item created for ${this.empName(input.assigneeId)}`)],
      createdAt: ts,
      updatedAt: ts,
    };
    this.commit({ tasks: [...this.state.data.tasks, t] }, { undo: `Create ${t.title}` });
    return id;
  }

  updateTask(id: string, patch: Partial<ActionTask>, opts: { undo?: string } = {}) {
    const prev = this.getTask(id);
    if (!prev) return;
    let next: ActionTask = { ...prev, ...patch };
    if (patch.assigneeId && patch.assigneeId !== prev.assigneeId && next.status === 'active' && patch.order == null) next.order = this.nextOrder(patch.assigneeId);
    if (next.collaboratorIds.includes(next.assigneeId)) next.collaboratorIds = next.collaboratorIds.filter((x) => x !== next.assigneeId);
    const acts: Activity[] = [];
    if (prev.title !== next.title) acts.push(this.act('edited', `Title changed to “${next.title}”`));
    if (prev.details !== next.details) acts.push(this.act('edited', 'Details updated'));
    if (prev.assigneeId !== next.assigneeId) acts.push(this.act('assigned', `Reassigned from ${this.empName(prev.assigneeId)} to ${this.empName(next.assigneeId)}`));
    if (prev.dueDate !== next.dueDate) acts.push(this.act('dueDate', next.dueDate ? `Due date set to ${fmtDate(next.dueDate, true)}` : 'Due date removed'));
    if (prev.startDate !== next.startDate) acts.push(this.act('dates', `Start date changed to ${fmtDate(next.startDate, true)}`));
    const added = next.tagIds.filter((t) => !prev.tagIds.includes(t));
    const removed = prev.tagIds.filter((t) => !next.tagIds.includes(t));
    if (added.length || removed.length) {
      const parts = [];
      if (added.length) parts.push(`added ${added.map((t) => this.tagName(t)).join(', ')}`);
      if (removed.length) parts.push(`removed ${removed.map((t) => this.tagName(t)).join(', ')}`);
      acts.push(this.act('tags', `Tags ${parts.join('; ')}`));
    }
    acts.push(...this.collabActivity(prev.collaboratorIds, next.collaboratorIds));
    next = { ...next, activity: [...prev.activity, ...acts], updatedAt: now() };
    let tasks = this.mapTasks((t) => (t.id === id ? next : t));
    let proposals = this.state.data.proposals;
    if (prev.assigneeId !== next.assigneeId) ({ proposals, tasks } = this.renumberBoth(proposals, tasks));
    this.commit({ tasks, proposals }, { undo: opts.undo ?? `Edit ${prev.title}` });
  }

  completeTask(id: string) {
    const prev = this.getTask(id);
    if (!prev || prev.status === 'completed') return;
    const date = todayISO();
    const next: ActionTask = { ...prev, status: 'completed', completedDate: date, completedBy: prev.assigneeId, activity: [...prev.activity, this.act('completed', `Marked complete (${fmtDate(date, true)})`)], updatedAt: now() };
    const both = this.renumberBoth(this.state.data.proposals, this.mapTasks((t) => (t.id === id ? next : t)));
    this.commit(both, { undo: `Complete ${prev.title}` });
  }

  reopenTask(id: string) {
    const prev = this.getTask(id);
    if (!prev || prev.status !== 'completed') return;
    const next: ActionTask = { ...prev, status: 'active', completedDate: null, completedBy: null, order: this.nextOrder(prev.assigneeId), activity: [...prev.activity, this.act('reopened', 'Reopened')], updatedAt: now() };
    this.commit({ tasks: this.mapTasks((t) => (t.id === id ? next : t)) }, { undo: `Reopen ${prev.title}` });
  }

  /* ───────────── employees ───────────── */

  addEmployee(e: Omit<Employee, 'id' | 'order' | 'active'>) {
    const employees = this.state.data.employees;
    const emp: Employee = { ...e, id: uid('emp'), order: employees.length ? Math.max(...employees.map((x) => x.order)) + 1 : 0, active: true };
    this.commit({ employees: [...employees, emp] });
    return emp.id;
  }
  /** Add people found in an imported sheet (for example former team members, added archived). */
  importEmployees(list: Employee[]) {
    if (!list.length) return;
    const employees = this.state.data.employees;
    let order = employees.length ? Math.max(...employees.map((x) => x.order)) + 1 : 0;
    const fresh = list.filter((e) => !employees.some((x) => x.id === e.id)).map((e) => ({ ...e, order: order++ }));
    this.commit({ employees: [...employees, ...fresh] });
  }

  updateEmployee(id: string, patch: Partial<Employee>) {
    this.commit({ employees: this.state.data.employees.map((e) => (e.id === id ? { ...e, ...patch } : e)) });
  }
  reorderEmployees(ids: string[]) {
    const pos = new Map(ids.map((id, i) => [id, i]));
    this.commit({ employees: this.state.data.employees.map((e) => (pos.has(e.id) ? { ...e, order: pos.get(e.id)! } : e)) });
  }

  /* ───────────── tags ───────────── */

  addTag(name: string, color: string) {
    const tags = this.state.data.tags;
    const t: Tag = { id: uid('tag'), name: name.trim(), color, order: tags.length, archived: false };
    this.commit({ tags: [...tags, t] });
    return t.id;
  }
  updateTag(id: string, patch: Partial<Tag>) {
    this.commit({ tags: this.state.data.tags.map((t) => (t.id === id ? { ...t, ...patch } : t)) });
  }
  reorderTags(ids: string[]) {
    const pos = new Map(ids.map((id, i) => [id, i]));
    this.commit({ tags: this.state.data.tags.map((t) => (pos.has(t.id) ? { ...t, order: pos.get(t.id)! } : t)) });
  }

  /* ───────────── categories / settings / scoring ───────────── */

  updateCategory(id: string, patch: Partial<Category>) {
    this.commit({ categories: this.state.data.categories.map((c) => (c.id === id ? { ...c, ...patch } : c)) });
  }

  /** Add a proposal type. `copyFrom` starts it with another type's rules, columns and custom columns. */
  addCategory(input: { name: string; color: string; copyFrom?: string }): string {
    const { categories, settings } = this.state.data;
    const base = this.category(input.copyFrom ?? '');
    const cat: Category = {
      id: uid('cat'),
      name: input.name.trim(),
      color: input.color,
      order: categories.length ? Math.max(...categories.map((c) => c.order)) + 1 : 0,
      rangeBomsApply: base?.rangeBomsApply ?? false,
      usesPlanningStart: base?.usesPlanningStart ?? false,
      leadTimeBaseline: base?.leadTimeBaseline ?? 'kickoff',
      criteria: [...(base?.criteria ?? CRITERION_IDS)],
      ...(base?.columns && { columns: structuredClone(base.columns) }),
    };
    const customColumns = settings.customColumns.map((c) => (base && c.categories.includes(base.id) ? { ...c, categories: [...c.categories, cat.id] } : c));
    const shared = customColumns.some((c, i) => c !== settings.customColumns[i]);
    this.commit({ categories: [...categories, cat], ...(shared && { settings: { ...settings, customColumns } }) });
    return cat.id;
  }

  /** Remove a proposal type that no proposal or goal uses. Returns it for Undo, or null if it is in use. */
  removeCategory(id: string): Category | null {
    const { categories, proposals, settings } = this.state.data;
    const gone = this.category(id);
    const others = categories.filter((c) => c.id !== id);
    const used = proposals.some((p) => p.category === id) || settings.goals.some((g) => g.categoryIds.includes(id));
    if (!gone || used || !others.some((c) => !c.archived)) return null;
    this.removedTypes.set(id, gone);
    this.commit({ categories: others });
    return gone;
  }

  restoreCategory(cat: Category) {
    if (!this.category(cat.id)) this.commit({ categories: [...this.state.data.categories, cat] });
  }

  /** Archived types keep their records but are not offered for new ones. At least one type stays in use. */
  archiveCategory(id: string, archived: boolean): boolean {
    if (archived && !this.state.data.categories.some((c) => c.id !== id && !c.archived)) return false;
    this.updateCategory(id, { archived });
    return true;
  }

  reorderCategories(ids: string[]) {
    const pos = new Map(ids.map((id, i) => [id, i]));
    this.commit({ categories: this.state.data.categories.map((c) => (pos.has(c.id) && pos.get(c.id) !== c.order ? { ...c, order: pos.get(c.id)! } : c)) });
  }

  updateSettings(patch: Partial<Settings>) {
    this.commit({ settings: { ...this.state.data.settings, ...patch } });
  }

  /* ───────────── tracker columns ───────────── */

  columnLayout(tracker: string): ColumnLayout {
    return (tracker === LTA_TRACKER ? this.state.data.settings.ltaColumns : this.category(tracker)?.columns) ?? EMPTY_LAYOUT;
  }

  setColumnLayout(tracker: string, layout: ColumnLayout) {
    if (tracker === LTA_TRACKER) this.updateSettings({ ltaColumns: layout });
    else this.updateCategory(tracker, { columns: layout });
  }

  /** Take back one layout change, keeping anything changed since. */
  revertColumnLayout(tracker: string, before: ColumnLayout, after: ColumnLayout) {
    this.setColumnLayout(tracker, revertChange(before, after, this.columnLayout(tracker)) ?? before);
  }

  /* ───────────── goals ───────────── */

  get goals(): Goal[] {
    return this.state.data.settings.goals;
  }

  private setGoals(goals: Goal[]) {
    const lta = goals.find((g) => g.id === LTA_GOAL_ID);
    this.updateSettings({ goals, ...(lta && { ltaGoal: goalTarget(lta, Number(todayISO().slice(0, 4))) }) });
  }

  /**
   * Add a goal (no id), or change one. `opened` is the goal as it was when the change was started:
   * what other people changed since is kept. Returns its id, or null when the goal no longer exists.
   */
  saveGoal(goal: Omit<Goal, 'id'> & { id?: string }, opened?: Goal): string | null {
    const id = goal.id ?? uid('goal');
    const rec: Goal = { ...goal, id, name: goal.name.trim() };
    if (!goal.id) this.setGoals([...this.goals, rec]);
    else {
      const now = this.goals.find((g) => g.id === id);
      if (!now) return null;
      const next = opened ? merge3(opened, rec, now) : rec;
      this.setGoals(this.goals.map((g) => (g.id === id ? next : g)));
    }
    return id;
  }

  /** Take back one change to a goal, keeping anything changed since. */
  revertGoal(before: Goal, after: Goal) {
    this.setGoals(this.goals.map((g) => (g.id === before.id ? revertChange(before, after, g) ?? g : g)));
  }

  /** The LTA goal is built in, so it can be changed but not removed. */
  removeGoal(id: string): { goal: Goal; index: number } | null {
    const index = this.goals.findIndex((g) => g.id === id);
    if (index < 0 || id === LTA_GOAL_ID) return null;
    const goal = this.goals[index];
    this.setGoals(this.goals.filter((g) => g.id !== id));
    return { goal, index };
  }

  restoreGoal(goal: Goal, index: number) {
    if (this.goals.some((g) => g.id === goal.id)) return;
    const list = [...this.goals];
    list.splice(Math.min(index, list.length), 0, goal);
    this.setGoals(list);
  }

  moveGoal(id: string, dir: -1 | 1) {
    const list = [...this.goals];
    const i = list.findIndex((g) => g.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    this.setGoals(list);
  }

  /* ───────────── About page: update notes ───────────── */

  get updateNotes(): UpdateNote[] {
    return this.state.data.settings.updateNotes;
  }

  /** Add a note, or replace the one with the same id. */
  saveUpdateNote(input: Omit<UpdateNote, 'id' | 'author'> & { id?: string }): string {
    const prev = this.updateNotes.find((n) => n.id === input.id);
    const note: UpdateNote = {
      id: prev?.id ?? uid('note'),
      version: input.version.trim(),
      date: input.date,
      title: input.title.trim(),
      body: input.body.trim(),
      author: prev ? prev.author : this.actor(),
    };
    this.updateSettings({ updateNotes: prev ? this.updateNotes.map((n) => (n.id === prev.id ? note : n)) : [note, ...this.updateNotes] });
    return note.id;
  }

  removeUpdateNote(id: string): UpdateNote | null {
    const note = this.updateNotes.find((n) => n.id === id);
    if (!note) return null;
    this.updateSettings({ updateNotes: this.updateNotes.filter((n) => n.id !== id) });
    return note;
  }

  restoreUpdateNote(note: UpdateNote) {
    if (!this.updateNotes.some((n) => n.id === note.id)) this.updateSettings({ updateNotes: [note, ...this.updateNotes] });
  }

  /* ───────────── long-term agreements ───────────── */

  get agreements(): Agreement[] {
    return this.state.data.agreements;
  }

  /** Add (no id) or change (id) an LTA. What others changed since it was `opened` is kept. Returns its id, or null when it no longer exists. */
  saveAgreement(input: AgreementInput & { id?: undefined }): string;
  saveAgreement(input: AgreementInput & { id?: string }, opened?: Agreement | null): string | null;
  saveAgreement(input: AgreementInput & { id?: string }, opened?: Agreement | null): string | null {
    const list = this.state.data.agreements;
    const prev = input.id ? list.find((a) => a.id === input.id) : undefined;
    if (input.id && !prev) return null;
    const ownerKey = personKey(input.owner);
    const seen = new Set([ownerKey]);
    const clean = (p: LtaPerson): LtaPerson => ({ employeeId: p.employeeId, name: p.name.trim(), ...(!p.employeeId && p.role && { role: p.role }) });
    const collaborators = input.collaborators.map(clean).filter((p) => p.name && !seen.has(personKey(p)) && seen.add(personKey(p)));
    const at = now();
    const custom = Object.fromEntries(Object.entries(input.custom ?? prev?.custom ?? {}).filter(([, v]) => v != null && v !== ''));
    const rec: Agreement = normalizeAgreement({
      id: prev?.id ?? uid('lta'),
      supplier: input.supplier.trim(),
      partNumbers: parsePartNumbers(input.partNumbers.join('\n')),
      owner: clean(input.owner),
      collaborators,
      signedDate: input.signedDate,
      countsTowardGoal: input.countsTowardGoal ?? true,
      expiresDate: input.expiresDate || null,
      ...(input.lta && { lta: true }),
      ...(input.program?.trim() && { program: input.program.trim() }),
      fileRef: input.fileRef.trim(),
      notes: input.notes.trim(),
      ...(Object.keys(custom).length > 0 && { custom }),
      createdAt: prev?.createdAt ?? at,
      updatedAt: at,
      createdBy: prev?.createdBy ?? this.actor(),
      source: prev?.source ?? 'user',
    });
    // A person has one role: choosing a new one here updates their other LTAs too.
    const roles = new Map(people(rec).filter((p) => !p.employeeId).map((p) => [personKey(p), roleOf(p)!.id]));
    const outdated = (p: LtaPerson) => !p.employeeId && roles.has(personKey(p)) && roles.get(personKey(p)) !== roleOf(p)!.id;
    const withRole = (p: LtaPerson) => (outdated(p) ? { ...p, role: roles.get(personKey(p)) } : p);
    const others = list.map((a) => (a.id !== rec.id && people(a).some(outdated) ? { ...a, owner: withRole(a.owner), collaborators: a.collaborators.map(withRole) } : a));
    const saved = prev && opened ? { ...merge3(opened, rec, prev), updatedAt: at } : rec;
    this.commit({ agreements: prev ? others.map((a) => (a.id === rec.id ? saved : a)) : [...others, rec] });
    return rec.id;
  }

  /** Remove LTAs for everyone. Returns them for Undo. */
  removeAgreements(ids: string[]): Agreement[] {
    const set = new Set(ids);
    const gone = this.state.data.agreements.filter((a) => set.has(a.id));
    if (gone.length) this.commit({ agreements: this.state.data.agreements.filter((a) => !set.has(a.id)) });
    return gone;
  }

  /** Remove every sample LTA (the team's own entries stay). Returns them for Undo. */
  removeSampleAgreements(): Agreement[] {
    const gone = this.state.data.agreements.filter((a) => a.source === 'seed');
    if (gone.length) this.commit({ agreements: this.state.data.agreements.filter((a) => a.source !== 'seed') });
    return gone;
  }

  restoreAgreements(list: Agreement[]) {
    const have = new Set(this.state.data.agreements.map((a) => a.id));
    const back = list.filter((a) => !have.has(a.id));
    if (back.length) this.commit({ agreements: [...this.state.data.agreements, ...back] });
  }

  /** Add reviewed spreadsheet rows, each the same way as one entered by hand. Returns their ids. */
  importAgreements(list: AgreementInput[]): string[] {
    return list.map((a) => this.saveAgreement({ ...a, id: undefined }));
  }

  /* ───────────── alternate sources ───────────── */

  get sources(): AltSource[] {
    return this.state.data.sources;
  }

  /** Add (no id) or change (id) an alternate source. Who added it is filled in. Null when it no longer exists. */
  saveSource(input: SourceInput & { id?: string }, opened?: AltSource | null): string | null {
    const list = this.state.data.sources;
    const prev = input.id ? list.find((s) => s.id === input.id) : undefined;
    if (input.id && !prev) return null;
    const at = now();
    const rec: AltSource = {
      id: prev?.id ?? uid('src'),
      partNumber: input.partNumber.trim().replace(/\s+/g, ' '),
      supplier: input.supplier.trim().replace(/\s+/g, ' '),
      addedDate: input.addedDate,
      addedBy: prev?.addedBy ?? this.actor(),
      notes: input.notes.trim(),
      createdAt: prev?.createdAt ?? at,
      updatedAt: at,
      source: prev?.source ?? 'user',
    };
    const saved = prev && opened ? { ...merge3(opened, rec, prev), updatedAt: at } : rec;
    this.commit({ sources: prev ? list.map((s) => (s.id === rec.id ? saved : s)) : [...list, rec] });
    return rec.id;
  }

  /** Add reviewed spreadsheet rows. Returns their ids. */
  importSources(list: SourceInput[]): string[] {
    return list.map((s) => this.saveSource(s)!);
  }

  /** Remove alternate sources for everyone. Returns them for Undo. */
  removeSources(ids: string[]): AltSource[] {
    const set = new Set(ids);
    const gone = this.state.data.sources.filter((s) => set.has(s.id));
    if (gone.length) this.commit({ sources: this.state.data.sources.filter((s) => !set.has(s.id)) });
    return gone;
  }

  restoreSources(list: AltSource[]) {
    const have = new Set(this.state.data.sources.map((s) => s.id));
    const back = list.filter((s) => !have.has(s.id));
    if (back.length) this.commit({ sources: [...this.state.data.sources, ...back] });
  }

  /* ───────────── custom columns ───────────── */

  get customColumns(): CustomColumn[] {
    return this.state.data.settings.customColumns;
  }

  addCustomColumn(input: { id?: string; name: string; type: CustomColumnType; options?: string[]; categories?: CategoryId[] }): string {
    const id = input.id ?? uid('col');
    const col: CustomColumn = {
      id,
      name: input.name.trim(),
      type: input.type,
      options: input.type === 'select' ? cleanOptions(input.options ?? []) : [],
      categories: input.categories ?? [],
      createdAt: now(),
    };
    this.updateSettings({ customColumns: [...this.customColumns, col] });
    return id;
  }

  /** Change a custom column. False, changing nothing, when it is gone or its type would change although records have values. */
  updateCustomColumn(id: string, patch: Partial<Omit<CustomColumn, 'id' | 'createdAt'>>): boolean {
    const was = this.customColumns.find((c) => c.id === id);
    const { proposals, agreements } = this.state.data;
    if (!was || (patch.type && patch.type !== was.type && [...proposals, ...agreements].some((x) => x.custom?.[id] != null))) return false;
    this.updateSettings({
      customColumns: this.customColumns.map((c) => {
        if (c.id !== id) return c;
        const next = { ...c, ...patch, name: (patch.name ?? c.name).trim() || c.name };
        if (patch.options) next.options = cleanOptions(patch.options);
        if (next.type !== 'select') next.options = [];
        return next;
      }),
    });
    return true;
  }

  /** Removes the column definition. Values stay on the proposals, so restoring brings them back. */
  removeCustomColumn(id: string): { column: CustomColumn; index: number } | null {
    const index = this.customColumns.findIndex((c) => c.id === id);
    if (index < 0) return null;
    const column = this.customColumns[index];
    this.updateSettings({ customColumns: this.customColumns.filter((c) => c.id !== id) });
    return { column, index };
  }

  restoreCustomColumn(column: CustomColumn, index: number) {
    if (this.customColumns.some((c) => c.id === column.id)) return;
    const list = [...this.customColumns];
    list.splice(Math.min(index, list.length), 0, column);
    this.updateSettings({ customColumns: list });
  }

  setCustomValue(proposalId: string, columnId: string, value: CustomValue) {
    const p = this.get(proposalId);
    const col = this.customColumns.find((c) => c.id === columnId);
    if (!p || !col) return;
    const v = value === '' ? null : value;
    if ((p.custom?.[columnId] ?? null) === v) return;
    const custom = { ...(p.custom ?? {}) };
    if (v == null) delete custom[columnId];
    else custom[columnId] = v;
    this.updateProposal(proposalId, { custom }, { undo: `Edit ${col.name} on ${p.bpNumber}` });
  }

  /** Activate a new scoring configuration version. Invalid configurations are refused. */
  activateScoring(draft: ComplexityConfig, note: string): { ok: boolean; issues: string[]; version?: number } {
    const issues = validateScoringConfig(draft).map((i) => i.message);
    if (issues.length) return { ok: false, issues };
    const version = this.activeConfig.version + 1;
    const cfg: ComplexityConfig = { ...structuredClone(draft), version, createdAt: now(), note: note.trim() || `Version ${version}` };
    this.commit({ scoringVersions: [...this.state.data.scoringVersions, cfg] });
    return { ok: true, issues: [], version };
  }

  /** Explicit, controlled recalculation of completed proposals under the active configuration. */
  recalculateAllCompleted(): number {
    const cfg = this.activeConfig;
    let count = 0;
    const proposals = this.mapProposals((p) => {
      if (p.status !== 'completed' || p.complexitySnapshot?.configVersion === cfg.version) return p;
      const snap = snapshotFrom(computeComplexity(p.complexity, cfg, this.category(p.category)), now());
      // Completed without a full assessment and still incomplete: nothing to recalculate.
      if (!snap && !p.complexitySnapshot) return p;
      count++;
      return { ...p, complexitySnapshot: snap, activity: [...p.activity, this.act('recalculated', `Complexity recalculated under scoring v${cfg.version}`)] };
    });
    if (count) this.commit({ proposals }, { undo: 'Recalculate completed proposals' });
    return count;
  }

  /* ───────────── data management ───────────── */

  importProposals(list: Proposal[]) {
    if (!list.length) return;
    const proposals = [...this.state.data.proposals];
    for (const p of list) {
      proposals.push(this.syncRefresh(null, normalizeProposal({ ...p, order: this.nextOrder(p.assigneeId, proposals) })));
    }
    this.commit({ proposals }, { undo: `Import ${list.length} proposals` });
  }

  /** Replace everything with a backup. Fails, changing nothing, when a shared workspace can't be reached. */
  async replaceAll(data: AppData) {
    // Backups made before update notes existed keep the notes already here.
    if (!data.settings?.updateNotes) data = { ...data, settings: { ...data.settings, updateNotes: this.updateNotes } };
    // Backups made before LTAs existed keep the LTAs already here (and don't bring samples back).
    if (!data.agreements) data = { ...data, agreements: this.state.data.agreements, meta: { ...data.meta, ltaSamples: true } };
    // Backups made before alternate sources existed keep the ones already here.
    if (!data.sources) data = { ...data, sources: this.state.data.sources };
    await this.swap({ ...normalizeData(data), meta: { ...data.meta, schemaVersion: SCHEMA_VERSION } });
  }

  private async swap(data: AppData) {
    if (this.repo?.replace) {
      await this.repo.replace(data);
      // A shared workspace has already handed it over, along with anything that arrived since.
      if (this.repo.kind !== 'remote') this.replaceFromRemote(data);
      this.clearUndo();
      return;
    }
    this.undoStack = [];
    this.commit({ ...data });
    await this.flush();
  }

  private clearUndo() {
    this.undoStack = [];
    this.state = { ...this.state, canUndo: false };
    this.emit();
  }
}

function partNumberSummary(prev: string, next: string): string {
  if (!prev) return `Part number set to ${next}`;
  if (!next) return `Part number ${prev} removed`;
  return `Part number changed from ${prev} to ${next}`;
}

export const store = new Store();

export function useStore<T>(selector: (s: StoreState) => T): T {
  return useSyncExternalStore(store.subscribe, () => selector(store.getState()));
}

export function useData<T>(selector: (d: AppData) => T): T {
  return useSyncExternalStore(store.subscribe, () => selector(store.getState().data));
}

/** Derived rows for analytics. Stable reference until underlying data changes. */
export function useRows(): Row[] {
  const today = useToday();
  return useSyncExternalStore(store.subscribe, () => store.rows(today));
}

/** Each proposal's current round only (board, tracker, search). */
const currentCache = new WeakMap<Row[], Row[]>();
export function useCurrentRows(): Row[] {
  const rows = useRows();
  let c = currentCache.get(rows);
  if (!c) {
    c = rows.filter((r) => !r.historical);
    currentCache.set(rows, c);
  }
  return c;
}

export function useActiveConfig(): ComplexityConfig {
  return useSyncExternalStore(store.subscribe, () => store.activeConfig);
}

/** Today's date; ticks over at midnight so overdue flags and YTD periods stay current. */
let currentDay = todayISO();
const dayListeners = new Set<() => void>();
if (typeof window !== 'undefined') {
  setInterval(() => {
    const d = todayISO();
    if (d !== currentDay) {
      currentDay = d;
      dayListeners.forEach((l) => l());
    }
  }, 60_000);
}
export function useToday(): ISODate {
  return useSyncExternalStore(
    (l) => {
      dayListeners.add(l);
      return () => dayListeners.delete(l);
    },
    () => currentDay,
  );
}

export function useEmployeeMap() {
  const employees = useData((d) => d.employees);
  return useMemoMap(employees);
}

const mapCache = new WeakMap<Employee[], Map<string, Employee>>();
function useMemoMap(list: Employee[]) {
  let m = mapCache.get(list);
  if (!m) {
    m = new Map(list.map((e) => [e.id, e]));
    mapCache.set(list, m);
  }
  return m;
}
