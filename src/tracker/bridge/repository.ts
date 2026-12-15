import type {
  Collection,
  DataRepository,
  LiveHandlers,
  LiveStatus,
  RemoteOp,
} from "../app/data/repository";
import { mergeRecord, same } from "../app/domain/merge";
import type { AppData } from "../app/domain/types";
import {
  diffRecord,
  flatten,
  recordKey,
  type TrackerOp,
  type TrackerResult,
  type TrackerState,
} from "./protocol";

/**
 * The tracker's data, kept on the workbench server.
 *
 * Edits show at once and are sent as the fields that changed. The server decides what is saved, so
 * its answer is combined with anything typed since. A change it refuses goes back to what it was,
 * with the reason. While the tracker is open it asks every few seconds whether anything changed.
 */

const POLL_MS = 4000;
const BATCH = 50;
const BATCH_BYTES = 900_000;

type Stored = { c: Collection; id: string; v: unknown };
export type RepositoryEvents = {
  /** The server kept the previous version of a record. */
  onRefused(message: string): void;
  /** Something in the workbench changed, here or elsewhere. */
  onChanged(): void;
  onSignedOut(): void;
};
export type Request = (path: string, init?: RequestInit) => Promise<Response>;

export class WorkbenchRepository implements DataRepository {
  readonly kind = "remote" as const;
  readonly label = "Proposal Workbench";
  private token = "";
  /** Every record as the server last had it, and as this browser shows it. */
  private saved = new Map<string, Stored>();
  private shown = new Map<string, Stored>();
  private unsent = new Set<string>();
  private handlers: LiveHandlers | null = null;
  private live: LiveStatus = "connecting";
  private queue: Promise<unknown> = Promise.resolve();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private events: RepositoryEvents,
    private request: Request = (path, init) => fetch(path, init),
  ) {}

  listen(handlers: LiveHandlers) {
    this.handlers = handlers;
  }
  status() {
    return this.live;
  }
  get hasUnsent() {
    return this.unsent.size > 0;
  }

  async load(): Promise<AppData> {
    const state = await this.fetchState();
    if (!state.data) throw new Error("The tracker could not be loaded.");
    this.token = state.token;
    this.saved = flatten(state.data);
    this.shown = new Map(this.saved);
    this.setStatus("live");
    return state.data;
  }

  /** Checks for changes while the tracker is on screen. Returns a function that stops it. */
  watch(): () => void {
    const check = () => document.visibilityState === "visible" && void this.refresh();
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(check, POLL_MS);
    document.addEventListener("visibilitychange", check);
    void this.refresh();
    return () => {
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
      document.removeEventListener("visibilitychange", check);
    };
  }

  async save(data: AppData, changed: ReadonlySet<Collection>): Promise<void> {
    const now = flatten(data);
    for (const [key, record] of now) {
      if (!changed.has(record.c) || this.shown.get(key)?.v === record.v) continue;
      this.shown.set(key, record);
      this.unsent.add(key);
    }
    for (const [key, record] of [...this.shown]) {
      if (!changed.has(record.c) || now.has(key)) continue;
      this.shown.delete(key);
      this.unsent.add(key);
    }
    await this.refresh();
  }

  /** Sends what is waiting, then takes in what others saved. One exchange at a time. */
  refresh(): Promise<void> {
    const run = this.queue.then(() => this.exchange());
    this.queue = run;
    return run;
  }

  async clear(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async exchange(): Promise<void> {
    try {
      await this.send();
      const state = await this.fetchState(this.token);
      if (state.data) this.receive(state.data, state.token);
      this.setStatus("live");
    } catch {
      // Unsent changes stay here and go out with the next check.
      this.setStatus("offline");
    }
  }

  private async send(): Promise<void> {
    while (this.unsent.size) {
      const batch = new Map<string, { op: TrackerOp; sent: unknown }>();
      let bytes = 0;
      for (const key of this.unsent) {
        const now = this.shown.get(key);
        const was = this.saved.get(key);
        const { c, id } = (now ?? was) as Stored;
        const change = diffRecord(was?.v, now?.v);
        if (!change) {
          this.unsent.delete(key);
          continue;
        }
        const op: TrackerOp = { c, id, ...change };
        const size = JSON.stringify(op).length;
        if (batch.size && (batch.size === BATCH || bytes + size > BATCH_BYTES)) break;
        bytes += size;
        batch.set(key, { op, sent: now?.v ?? null });
      }
      if (!batch.size) return;
      const ops = [...batch.values()].map(({ op }) => op);
      const response = await this.call("/api/tracker", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ops }),
        // Lets the last edits out when the page is closing; browsers allow this for small bodies.
        keepalive: bytes < 50_000,
      });
      const { results } = (await response.json()) as { results: TrackerResult[] };
      const delivered: RemoteOp[] = [];
      const reasons = new Set<string>();
      for (const { c, id, v, refused } of results) {
        const key = recordKey(c, id);
        const sent = batch.get(key)?.sent ?? null;
        const mine = this.shown.get(key)?.v ?? null;
        this.keep(this.saved, key, c, id, v);
        if (refused) reasons.add(refused);
        const next = refused ? v : mergeRecord(sent, mine, v);
        if (same(next, v)) this.unsent.delete(key);
        if (!same(next, mine)) {
          this.keep(this.shown, key, c, id, next);
          delivered.push({ c, id, v: next ?? null });
        }
        batch.delete(key);
      }
      // Never repeat a change the server didn't answer for.
      for (const key of batch.keys()) this.unsent.delete(key);
      if (delivered.length) this.handlers?.onOps(delivered);
      for (const reason of reasons) this.events.onRefused(reason);
    }
  }

  /** Combines a download with edits not sent yet. Unchanged records keep their identity. */
  private receive(data: AppData, token: string) {
    this.handlers?.beforeRemote();
    const fresh = flatten(data);
    const delivered: RemoteOp[] = [];
    for (const key of new Set([...this.saved.keys(), ...this.shown.keys(), ...fresh.keys()])) {
      const { c, id } = (fresh.get(key) ?? this.shown.get(key) ?? this.saved.get(key)) as Stored;
      const was = this.saved.get(key)?.v ?? null;
      const mine = this.shown.get(key)?.v ?? null;
      const theirs = fresh.get(key)?.v ?? null;
      const next = this.unsent.has(key) ? mergeRecord(was, mine, theirs) : theirs;
      if (same(next, mine)) continue;
      this.keep(this.shown, key, c, id, next);
      delivered.push({ c, id, v: next });
    }
    this.saved = fresh;
    this.token = token;
    if (delivered.length) this.handlers?.onOps(delivered);
    this.events.onChanged();
  }

  private keep(map: Map<string, Stored>, key: string, c: Collection, id: string, v: unknown) {
    if (v == null) map.delete(key);
    else map.set(key, { c, id, v });
  }

  private async fetchState(since?: string): Promise<Partial<TrackerState> & { token: string }> {
    const query = since ? `?since=${encodeURIComponent(since)}` : "";
    return (await this.call(`/api/tracker${query}`)).json();
  }

  private async call(path: string, init: RequestInit = {}): Promise<Response> {
    const response = await this.request(path, {
      credentials: "same-origin",
      cache: "no-store",
      ...init,
    });
    if (response.status === 401) this.events.onSignedOut();
    if (!response.ok) throw new Error(`The tracker request failed (${response.status}).`);
    return response;
  }

  private setStatus(status: LiveStatus) {
    if (status === this.live) return;
    this.live = status;
    this.handlers?.onStatus(status);
  }
}
