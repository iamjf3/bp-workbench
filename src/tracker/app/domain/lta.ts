import { addDays, diffDays, isValidISO } from './dates';
import type { Agreement, Employee, ISODate, LtaPerson, LtaRole } from './types';

/**
 * Long-term agreement (LTA) rules shared by the LTAs page, Analytics and the store.
 *
 * Status is always derived from the dates, never stored, so it can't go stale:
 *   expired   the end date has passed
 *   expiring  the end date is within the "expiring soon" window (Configuration)
 *   active    everything else, including agreements with no end date
 */

export type LtaStatus = 'active' | 'expiring' | 'expired';

export function ltaStatus(a: Pick<Agreement, 'expiresDate'>, today: ISODate, expiringDays: number): LtaStatus {
  if (!a.expiresDate) return 'active';
  if (a.expiresDate < today) return 'expired';
  return diffDays(today, a.expiresDate) <= expiringDays ? 'expiring' : 'active';
}

export const LTA_STATUS_LABEL: Record<LtaStatus, string> = { active: 'Active', expiring: 'Expiring soon', expired: 'Expired' };

/** Same person whether they were picked from the team or typed. */
export function personKey(p: LtaPerson): string {
  return p.employeeId ? `emp:${p.employeeId}` : `name:${p.name.trim().toLowerCase()}`;
}

/** Current display name: a teammate's latest name, otherwise the typed name. */
export function personName(p: LtaPerson, empById: Map<string, Employee>): string {
  return (p.employeeId && empById.get(p.employeeId)?.displayName) || p.name;
}

/** Roles for people on an LTA who aren't on the team. */
export const LTA_ROLES: { id: LtaRole; label: string; short: string; plural: string }[] = [
  { id: 'scpm', label: 'Supply Chain Project Manager', short: 'Supply Chain PM', plural: 'Supply Chain Project Managers' },
  { id: 'buyer', label: 'Buyer', short: 'Buyer', plural: 'Buyers' },
  { id: 'other', label: 'Other', short: 'Other', plural: 'Others' },
];

/** The person's role, or null for a teammate. */
export function roleOf(p: LtaPerson) {
  return p.employeeId ? null : LTA_ROLES.find((r) => r.id === p.role) ?? LTA_ROLES[0];
}

/** LTAs count toward the yearly goal unless someone unchecked it. */
export function countsTowardGoal(a: Pick<Agreement, 'countsTowardGoal'>): boolean {
  return a.countsTowardGoal !== false;
}

export function fromEmployee(e: Employee): LtaPerson {
  return { employeeId: e.id, name: e.displayName };
}

/** Everyone on an agreement, owner first. */
export function people(a: Agreement): LtaPerson[] {
  return [a.owner, ...a.collaborators];
}

export function involves(a: Agreement, key: string): boolean {
  return people(a).some((p) => personKey(p) === key);
}

export function signedBetween(list: Agreement[], start: ISODate, end: ISODate): Agreement[] {
  return list.filter((a) => a.signedDate >= start && a.signedDate <= end);
}

/** Split "A-1, A-2" or one per line into clean, unique part numbers. */
export function parsePartNumbers(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/[\n,;]+/)) {
    const v = raw.trim();
    if (v && !out.some((x) => x.toLowerCase() === v.toLowerCase())) out.push(v);
  }
  return out;
}

export function isLink(ref: string): boolean {
  return /^https?:\/\/\S+$/i.test(ref.trim());
}

/**
 * Goal progress for a calendar year: signed so far, and where an even pace would be by `asOf`.
 * Past years use the whole year; future years expect nothing yet. LTAs that don't count toward the
 * goal are left out and reported as `offGoal`.
 */
export function goalProgress(list: Agreement[], year: number, goal: number, today: ISODate) {
  const start = `${year}-01-01`;
  const end = `${year}-12-31`;
  const made = signedBetween(list, start, end);
  const signed = made.filter(countsTowardGoal).length;
  const asOf = today < start ? null : today > end ? end : today;
  const yearDays = diffDays(start, end) + 1;
  const elapsed = asOf ? diffDays(start, asOf) + 1 : 0;
  const pace = goal * (elapsed / yearDays);
  return { signed, offGoal: made.length - signed, goal, pace, remaining: Math.max(0, goal - signed), ahead: signed - pace, complete: asOf === end, pct: goal > 0 ? signed / goal : null };
}

/** "3 to go", "Goal met" or "Goal met, 2 over". */
export function goalLeft(signed: number, goal: number): string {
  if (signed < goal) return `${goal - signed} to go`;
  return signed > goal ? `Goal met, ${signed - goal} over` : 'Goal met';
}

/** LTAs counted toward the goal in a year, per owner (by `personKey`). Adds up to the goal count. */
export function goalByOwner(list: Agreement[], year: number): Map<string, number> {
  const m = new Map<string, number>();
  for (const a of signedBetween(list, `${year}-01-01`, `${year}-12-31`)) if (countsTowardGoal(a)) m.set(personKey(a.owner), (m.get(personKey(a.owner)) ?? 0) + 1);
  return m;
}

/** LTAs counted in a year, or with `samePoint` only up to today's month and day in that year. */
export function signedByNow(list: Agreement[], year: number, today: ISODate, samePoint = false): number {
  return signedBetween(list, `${year}-01-01`, samePoint ? `${year}${today.slice(4)}` : `${year}-12-31`).filter(countsTowardGoal).length;
}

/**
 * Scale for the goal bar: runs about a third past the goal (15 shows up to 20) so the goal has a
 * line of its own, and further when more than that were signed.
 */
export function goalScale(goal: number, signed: number): { max: number; ticks: number[] } {
  const reach = Math.max(1, (goal * 4) / 3, signed);
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500].find((s) => reach / s <= 5) ?? Math.ceil(reach / 5);
  const n = Math.ceil(reach / step);
  return { max: n * step, ticks: Array.from({ length: n + 1 }, (_, i) => i * step) };
}

/** Running total of agreements that count toward the goal, by the end of each month (null for months still to come). */
export function cumulativeByMonth(list: Agreement[], year: number, today: ISODate): (number | null)[] {
  const out: (number | null)[] = [];
  let total = 0;
  for (let m = 1; m <= 12; m++) {
    const key = `${year}-${String(m).padStart(2, '0')}`;
    if (key > today.slice(0, 7)) {
      out.push(null);
      continue;
    }
    total += list.filter((a) => countsTowardGoal(a) && a.signedDate.startsWith(key)).length;
    out.push(total);
  }
  return out;
}

export interface PersonTally {
  key: string;
  person: LtaPerson;
  owned: number;
  collaborated: number;
  /** Owned LTAs that count toward the goal. Adds up to the goal count across everyone. */
  towardGoal: number;
}

/** LTAs per person: as owner and as collaborator. Teammates first (team order), then everyone else by count. */
export function tallyPeople(list: Agreement[], employees: Employee[]): PersonTally[] {
  const m = new Map<string, PersonTally>();
  const bump = (p: LtaPerson, field: 'owned' | 'collaborated') => {
    const k = personKey(p);
    const t = m.get(k) ?? { key: k, person: p, owned: 0, collaborated: 0, towardGoal: 0 };
    t[field]++;
    m.set(k, t);
    return t;
  };
  for (const a of list) {
    const owner = bump(a.owner, 'owned');
    if (countsTowardGoal(a)) owner.towardGoal++;
    for (const c of a.collaborators) bump(c, 'collaborated');
  }
  const order = new Map(employees.map((e) => [`emp:${e.id}`, e.order]));
  return [...m.values()].sort((a, b) => {
    const oa = order.get(a.key);
    const ob = order.get(b.key);
    if (oa != null && ob != null) return oa - ob;
    if (oa != null) return -1;
    if (ob != null) return 1;
    return b.owned + b.collaborated - (a.owned + a.collaborated) || a.person.name.localeCompare(b.person.name);
  });
}

export const TERM_PRESETS = [1, 2, 3, 5];

/** End date for a term of whole years from the signed date (the day before the anniversary). */
export function termEnd(signed: ISODate, years: number): ISODate | null {
  if (!isValidISO(signed)) return null;
  const y = Number(signed.slice(0, 4)) + years;
  let anniversary = `${y}${signed.slice(4)}`;
  if (!isValidISO(anniversary)) anniversary = `${y}-03-01`; // Feb 29 → Mar 1 in non-leap years
  return addDays(anniversary, -1);
}
