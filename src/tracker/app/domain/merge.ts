/**
 * Three-way merge of records, so two people changing different parts of the same thing both keep
 * their work. Live sync, undo and forms that stay open while others edit all use it.
 */

type Rec = Record<string, unknown>;

const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const keysOf = (v: Rec) => Object.keys(v).filter((k) => v[k] !== undefined);

/** Deep equality for plain data. A missing field equals an undefined one. */
export function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (!isRec(a) || !isRec(b)) return false;
  const keys = keysOf(a);
  return keys.length === keysOf(b).length && keys.every((k) => b[k] !== undefined && same(a[k], b[k]));
}

/** Put the items only `other` has after the item they follow there. */
function weave<T>(main: T[], other: T[], keyOf: (x: T) => unknown): T[] {
  const out = [...main];
  const keys = out.map(keyOf);
  other.forEach((x, i) => {
    if (keys.includes(keyOf(x))) return;
    const at = i === 0 ? 0 : keys.indexOf(keyOf(other[i - 1])) + 1;
    out.splice(at, 0, x);
    keys.splice(at, 0, keyOf(x));
  });
  return out;
}

function mergeLists<T>(base: T[], ours: T[], theirs: T[], keyOf: (x: T) => unknown): T[] {
  const index = (list: T[]) => new Map(list.map((x) => [keyOf(x), x]));
  const [b, o, t] = [index(base), index(ours), index(theirs)];
  const keep = (list: T[], other: Map<unknown, T>) =>
    list.flatMap((x) => {
      const k = keyOf(x);
      if (other.has(k)) return [merge3(b.get(k), o.get(k)!, t.get(k)!)];
      // Only on this side: it was added here, or the other side removed it. A change outlives a removal.
      return b.has(k) && same(b.get(k), x) ? [] : [x];
    });
  const order = (list: T[]) => list.map(keyOf).filter((k) => b.has(k) && o.has(k) && t.has(k));
  const mine = keep(ours, t);
  const other = keep(theirs, o);
  return same(order(ours), order(base)) ? weave(other, mine, keyOf) : weave(mine, other, keyOf);
}

const hasId = (x: unknown) => isRec(x) && typeof x.id === 'string';
const unique = (list: unknown[]) => new Set(list).size === list.length;

/**
 * Combine the changes made on both sides since `base`. Where both changed the same value, `ours`
 * wins. Lists are merged item by item: by id for records, by value for plain values.
 */
export function merge3<T>(base: T | undefined, ours: T, theirs: T): T {
  if (same(ours, theirs) || same(base, theirs)) return ours;
  if (same(base, ours)) return theirs;
  if (Array.isArray(ours) && Array.isArray(theirs)) {
    const was: unknown[] = Array.isArray(base) ? base : [];
    const all = [...was, ...ours, ...theirs];
    if (all.every(hasId)) return mergeLists(was, ours, theirs, (x) => (x as Rec).id) as T;
    if (all.every((x) => typeof x !== 'object') && [was, ours, theirs].every(unique)) return mergeLists(was, ours, theirs, (x) => x) as T;
    return ours;
  }
  if (isRec(ours) && isRec(theirs)) {
    const was: Rec = isRec(base) ? base : {};
    const out: Rec = {};
    for (const k of new Set([...keysOf(theirs), ...keysOf(ours)])) {
      const v = merge3(was[k], (ours as Rec)[k], (theirs as Rec)[k]);
      if (v !== undefined) out[k] = v;
    }
    return out as T;
  }
  return ours;
}

/** merge3 for a whole record, where null means deleted. A change outlives a deletion, so work is never lost to one. */
export function mergeRecord<T>(base: T | null, ours: T | null, theirs: T | null): T | null {
  if (same(ours, theirs) || same(base, theirs)) return ours;
  if (same(base, ours)) return theirs;
  if (ours == null || theirs == null) return ours ?? theirs;
  return merge3(base ?? undefined, ours, theirs);
}

/**
 * Take back one change (`before` → `after`) from a record that may have changed since. Only values
 * still as that change left them go back, and a record someone else has deleted stays deleted.
 */
export function revertChange<T>(before: T | null, after: T | null, current: T | null, merge = mergeRecord<T>): T | null {
  if (current == null && after != null) return null;
  return merge(after, current, before);
}
