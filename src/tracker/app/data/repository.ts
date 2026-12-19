import { mergeRecord, same } from '../domain/merge';
import type { AppData } from '../domain/types';

/**
 * Data access interface. UI components never touch browser storage directly; the store talks
 * to a `DataRepository`. Phase One ships `IndexedDbRepository` (browser-local, single user).
 * A future centralized backend (e.g. an approved SQL Server / Dataverse API) implements the
 * same interface — see docs/ARCHITECTURE.md.
 */
export interface DataRepository {
  readonly kind: 'indexeddb' | 'memory' | 'remote';
  readonly label: string;
  load(): Promise<AppData | null>;
  save(data: AppData, changed: ReadonlySet<Collection>): Promise<void>;
  clear(): Promise<void>;
  /** Live repositories: receive other users' changes and connection status. */
  listen?(h: LiveHandlers): void;
  status?(): LiveStatus;
  /** Replace the whole dataset (reset demo, restore backup). Fails, changing nothing, when a shared workspace can't be reached. */
  replace?(data: AppData): Promise<void>;
}

/** A change not yet confirmed by the server, with the version it was based on. */
export interface UnsentOp extends RemoteOp {
  base: unknown | null;
}

/** The offline copy: also keeps unsent changes, so closing the browser doesn't lose them. */
export interface LocalRepository extends DataRepository {
  /** Replace this tab's unsent changes, dropping the lists named in `taken`. */
  saveUnsent(tab: string, ops: UnsentOp[], taken?: string[]): Promise<void>;
  /** Unsent changes left by tabs that are no longer open. */
  loadUnsent(isOpen: (tab: string) => boolean): Promise<{ tabs: string[]; ops: UnsentOp[] }>;
}

export type Collection = keyof AppData;
const COLLECTIONS: Collection[] = ['employees', 'categories', 'tags', 'proposals', 'tasks', 'agreements', 'sources', 'scoringVersions', 'settings', 'meta'];

/** `live` connected · `connecting` first attempt or reconnecting · `offline` server unreachable · `local` browser-only build. */
export type LiveStatus = 'live' | 'connecting' | 'offline' | 'local';

/** One record change. `v: null` deletes. Settings and meta use id `_`. */
export interface RemoteOp {
  c: Collection;
  id: string;
  v: unknown | null;
}

export interface LiveHandlers {
  /** Called before other people's changes are combined with this browser's: save anything still waiting. */
  beforeRemote(): void;
  onOps(ops: RemoteOp[]): void;
  onReplace(data: AppData): void;
  onStatus(s: LiveStatus): void;
  onPresence?(n: number): void;
}

