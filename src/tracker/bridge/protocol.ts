import type { Collection } from "../app/data/repository";
import { merge3, same } from "../app/domain/merge";
import type { AppData } from "../app/domain/types";

/**
 * How the tracker's screens and the server exchange changes. A change lists only the fields that
 * were edited, each with the value it had before, so the server can combine it with anything saved
 * in the meantime and check who may change what.
 */

type Rec = Record<string, unknown>;

/** Before and after. A missing side means the field was absent. */
export type FieldChange = { o?: unknown; n?: unknown };
export type TrackerOp = {
  c: Collection;
  id: string;
  create?: Rec;
  fields?: Record<string, FieldChange>;
  remove?: true;
};
/** The record as saved. `refused` says why the server left it as it was. */
export type TrackerResult = { c: Collection; id: string; v: unknown; refused?: string };
export type TrackerState = { token: string; data: AppData };

/** Board bucket for proposals nobody owns yet. It is not a person. */
export const UNASSIGNED_ID = "unassigned";
/** Records that exist once, such as the settings, use this id. */
export const ONLY = "_";

const KEYS: Record<Collection, "id" | "version" | null> = {
  employees: "id",
  categories: "id",
  tags: "id",
  proposals: "id",
  tasks: "id",
  agreements: "id",
  sources: "id",
  scoringVersions: "version",
  settings: null,
  meta: null,
};
export const COLLECTIONS = Object.keys(KEYS) as Collection[];

export function diffRecord(before: unknown, after: unknown): Omit<TrackerOp, "c" | "id"> | null {
  if (same(before, after)) return null;
  if (after == null) return { remove: true };
  if (before == null) return { create: after as Rec };
  const [was, now] = [before as Rec, after as Rec];
  const fields: Record<string, FieldChange> = {};
  for (const key of new Set([...Object.keys(was), ...Object.keys(now)]))
    if (!same(was[key], now[key])) fields[key] = { o: was[key], n: now[key] };
  return { fields };
}

/** Applies edited fields to the current record. Where both sides changed a value, the edit wins. */
export function applyFields<T extends object>(current: T, fields: Record<string, FieldChange>): T {
  const next: Rec = { ...(current as Rec) };
  for (const [key, { o, n }] of Object.entries(fields)) {
    const value = merge3<unknown>(o, n, next[key]);
    if (value === undefined) delete next[key];
    else next[key] = value;
  }
  return next as T;
}

export const recordKey = (c: Collection, id: string) => `${c}:${id}`;

export function flatten(data: AppData): Map<string, { c: Collection; id: string; v: unknown }> {
  const out = new Map<string, { c: Collection; id: string; v: unknown }>();
  for (const c of COLLECTIONS) {
    const key = KEYS[c];
    const list = key ? (data[c] as unknown as Rec[]) : [data[c]];
    for (const v of list) {
      const id = key ? String((v as Rec)[key]) : ONLY;
      out.set(recordKey(c, id), { c, id, v });
    }
  }
  return out;
}

export function unflatten(records: Iterable<{ c: Collection; v: unknown }>): AppData {
  const data: Rec = {};
  for (const c of COLLECTIONS) if (KEYS[c]) data[c] = [];
  for (const { c, v } of records) {
    if (v == null) continue;
    if (KEYS[c]) (data[c] as unknown[]).push(v);
    else data[c] = v;
  }
  return data as unknown as AppData;
}
